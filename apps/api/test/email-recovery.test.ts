import net from 'node:net';
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env';
import { flushEmailTasks } from '../src/modules/auth/email.service';
import { mailMode, outbox, sendMail } from '../src/lib/mailer';
import { agent, loginAs, makeApp, PASSWORD, prisma, resetDb, seedTenants } from './helpers';

/** W19.1: email ownership verification, password recovery and the SMTP client. Delivery is SIMULATED
 * (console transport) except in the SMTP wire test, which talks to an in-process fake server. */
const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;
let n = 0;

beforeEach(async () => {
  await resetDb();
  outbox.length = 0;
  t = await seedTenants();
});

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const tokenFrom = async (to: string, kind: 'verify-email' | 'reset-password') => {
  let found = '';
  await vi.waitFor(
    () => {
      const m = [...outbox].reverse().find((x) => x.to === to && x.text.includes(`/${kind}/`));
      if (!m) throw new Error('no mail yet');
      found = m.text.match(new RegExp(`/${kind}/([A-Za-z0-9_-]{43})`))![1]!;
    },
    { timeout: 4000 },
  );
  return found;
};
const mailsTo = (to: string) => outbox.filter((m) => m.to === to);
const settle = () => new Promise((r) => setTimeout(r, 300));

async function student(email = `st${++n}@example.com`) {
  const s = agent(app);
  const res = await s
    .post('/api/auth/student/register')
    .send({ name: 'Sam Student', email, password: PASSWORD });
  expect(res.status, res.text).toBe(201);
  return { s, email, id: res.body.user.id as string };
}

describe('background email work', () => {
  it('is awaited by the flush that cleanup relies on, including the registration email', async () => {
    // Holding the token table makes the queued verification email's write wait
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked = () => {};
    const isLocked = new Promise<void>((resolve) => (locked = resolve));
    const blocker = prisma.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('LOCK TABLE "user_tokens" IN EXCLUSIVE MODE');
        locked();
        await released;
      },
      { timeout: 20_000 },
    );
    await isLocked;

    let flushed = false;
    let flush: Promise<void> | undefined;
    try {
      const { id } = await student(); // registration itself never waits for email
      flush = flushEmailTasks().then(() => void (flushed = true));
      await settle();
      expect(flushed).toBe(false);
      release();
      await blocker;
      await flush;
      expect(await prisma.userToken.count({ where: { userId: id } })).toBe(1);
    } finally {
      release();
      await blocker;
      await flush;
    }
  });
});

describe('email verification', () => {
  it('starts unverified, sends a single-use hashed link, and verifies exactly once', async () => {
    expect(mailMode()).toBe('console');
    const { s, email, id } = await student();
    expect((await s.get('/api/auth/me')).body.user).toMatchObject({ emailVerified: false });
    const token = await tokenFrom(email, 'verify-email');
    const row = await prisma.userToken.findFirstOrThrow({ where: { userId: id } });
    expect(row.tokenHash).toBe(sha(token));
    expect(JSON.stringify(row)).not.toContain(token); // the raw token is never stored
    expect((await agent(app).post('/api/auth/verify-email').send({ token })).status).toBe(200);
    expect((await s.get('/api/auth/me')).body.user).toMatchObject({ emailVerified: true });
    // Replay: the same link is dead
    const again = await agent(app).post('/api/auth/verify-email').send({ token });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('INVALID_TOKEN');
    expect(
      await prisma.auditLog.count({ where: { action: 'AUTH_EMAIL_VERIFIED', actorUserId: id } }),
    ).toBe(1);
  });

  it('refuses unknown, malformed, expired, concurrent and wrong-address tokens', async () => {
    const { email, id } = await student();
    const token = await tokenFrom(email, 'verify-email');
    const post = (tk: string) => agent(app).post('/api/auth/verify-email').send({ token: tk });
    expect((await post('x')).status).toBe(400);
    expect((await post('A'.repeat(43))).status).toBe(400);
    // The account's address changed after the mail was sent: the link no longer proves anything
    await prisma.user.update({ where: { id }, data: { email: 'moved@example.com' } });
    expect((await post(token)).status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).emailVerifiedAt).toBeNull();
    // Expired
    const { s: s2, email: e2, id: id2 } = await student();
    const t2 = await tokenFrom(e2, 'verify-email');
    await prisma.userToken.updateMany({
      where: { userId: id2 },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await post(t2)).status).toBe(400);
    expect((await s2.get('/api/auth/me')).body.user.emailVerified).toBe(false);
    // Two simultaneous attempts: only one wins
    const { email: e3 } = await student();
    const t3 = await tokenFrom(e3, 'verify-email');
    const results = await Promise.all([post(t3), post(t3), post(t3)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  it('resends with a cooldown, and a new link voids the old one', async () => {
    const { s, email, id } = await student();
    const first = await tokenFrom(email, 'verify-email');
    const blocked = await s.post('/api/auth/resend-verification').send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body.retryAfter).toBeGreaterThan(0);
    await prisma.userToken.updateMany({
      where: { userId: id },
      data: { createdAt: new Date(Date.now() - 3600_000) },
    });
    const ok = await s.post('/api/auth/resend-verification').send({});
    expect(ok.status, ok.text).toBe(202);
    expect(ok.body.outcome).toBe('sent');
    expect(mailsTo(email)).toHaveLength(2);
    expect((await agent(app).post('/api/auth/verify-email').send({ token: first })).status).toBe(
      400,
    );
    const second = await tokenFrom(email, 'verify-email');
    expect(second).not.toBe(first);
    expect((await agent(app).post('/api/auth/verify-email').send({ token: second })).status).toBe(
      200,
    );
    expect((await s.post('/api/auth/resend-verification').send({})).body.outcome).toBe(
      'already_verified',
    );
    expect((await agent(app).post('/api/auth/resend-verification').send({})).status).toBe(401);
  });

  it('never marks an existing account verified by itself, and covers institution accounts', async () => {
    // Accounts that predate verification (seeded users) are unverified until proven
    const a = await loginAs(app, t.adminA.email);
    expect((await a.get('/api/auth/me')).body.user).toMatchObject({ emailVerified: false });
    expect((await a.post('/api/auth/resend-verification').send({})).body.outcome).toBe('sent');
    const token = await tokenFrom(t.adminA.email, 'verify-email');
    expect((await agent(app).post('/api/auth/verify-email').send({ token })).status).toBe(200);
    expect((await a.get('/api/auth/me')).body.user.emailVerified).toBe(true);
  });
});

describe('forgot and reset password', () => {
  it('answers identically for known and unknown addresses and only mails real accounts', async () => {
    const { email } = await student();
    outbox.length = 0;
    const known = await agent(app).post('/api/auth/forgot-password').send({ email });
    const unknown = await agent(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'nobody@example.com' });
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body);
    await tokenFrom(email, 'reset-password');
    await settle();
    expect(mailsTo('nobody@example.com')).toHaveLength(0);
    expect(
      (await agent(app).post('/api/auth/forgot-password').send({ email: 'not-an-email' })).status,
    ).toBe(400);
    // A second request inside the cooldown sends nothing more
    await agent(app).post('/api/auth/forgot-password').send({ email });
    await settle();
    expect(mailsTo(email).filter((m) => m.text.includes('/reset-password/'))).toHaveLength(1);
  });

  it('resets once, ends every session, clears lockout, verifies the mailbox and voids other links', async () => {
    const { s, email, id } = await student();
    await prisma.user.update({
      where: { id },
      data: { failedLoginAttempts: 5, lockedUntil: new Date(Date.now() + 600_000) },
    });
    await agent(app).post('/api/auth/forgot-password').send({ email });
    const token = await tokenFrom(email, 'reset-password');
    expect(
      (await prisma.userToken.findFirstOrThrow({ where: { tokenHash: sha(token) } })).purpose,
    ).toBe('RESET_PASSWORD');
    const weak = await agent(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'short' });
    expect(weak.status).toBe(400);
    const newPassword = 'a-brand-new-passphrase-9';
    const ok = await agent(app)
      .post('/api/auth/reset-password')
      .send({ token, password: newPassword });
    expect(ok.status, ok.text).toBe(200);
    expect((await s.get('/api/auth/me')).status).toBe(401); // the old session is gone
    expect(
      (await agent(app).post('/api/auth/login').send({ email, password: PASSWORD })).status,
    ).toBe(401);
    expect(
      (await agent(app).post('/api/auth/login').send({ email, password: newPassword })).status,
    ).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { id } });
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.failedLoginAttempts).toBe(0);
    // Replay of the same link
    const replay = await agent(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'another-passphrase-77' });
    expect(replay.status).toBe(400);
    expect(
      (await agent(app).post('/api/auth/login').send({ email, password: newPassword })).status,
    ).toBe(200);
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_PASSWORD_RESET' } })).toBe(1);
    expect(
      JSON.stringify(
        await prisma.auditLog.findMany({
          where: { action: { startsWith: 'AUTH_PASSWORD_RESET' } },
        }),
      ),
    ).not.toContain(token);
  });

  it('rejects expired, unknown and superseded links, and only the newest of two requests works', async () => {
    const { email, id } = await student();
    await agent(app).post('/api/auth/forgot-password').send({ email });
    const first = await tokenFrom(email, 'reset-password');
    await prisma.userToken.updateMany({
      where: { userId: id, purpose: 'RESET_PASSWORD' },
      data: { createdAt: new Date(Date.now() - 3600_000) },
    });
    await agent(app).post('/api/auth/forgot-password').send({ email });
    await vi.waitFor(() =>
      expect(mailsTo(email).filter((m) => m.text.includes('/reset-password/'))).toHaveLength(2),
    );
    const second = await tokenFrom(email, 'reset-password');
    const reset = (token: string) =>
      agent(app).post('/api/auth/reset-password').send({ token, password: 'fresh-passphrase-123' });
    expect(second).not.toBe(first);
    expect((await reset(first)).status).toBe(400);
    expect((await reset('A'.repeat(43))).status).toBe(400);
    await prisma.userToken.updateMany({
      where: { tokenHash: sha(second) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await reset(second)).status).toBe(400);
    expect(
      (await agent(app).post('/api/auth/login').send({ email, password: PASSWORD })).status,
    ).toBe(200); // unchanged
  });

  it('gives wallet-only accounts a notice, never a link, so email alone cannot create a password', async () => {
    const { email, id } = await student();
    await prisma.user.update({ where: { id }, data: { passwordHash: null } });
    outbox.length = 0;
    await agent(app).post('/api/auth/forgot-password').send({ email });
    await vi.waitFor(() => expect(mailsTo(email)).toHaveLength(1));
    expect(mailsTo(email)[0]!.text).toMatch(/wallet/i);
    expect(mailsTo(email)[0]!.text).not.toContain('/reset-password/');
    expect(await prisma.userToken.count({ where: { userId: id, purpose: 'RESET_PASSWORD' } })).toBe(
      0,
    );
    // A token minted anyway (for example by a bug) cannot set a password on a passwordless account
    const forged = 'B'.repeat(43);
    await prisma.userToken.create({
      data: {
        userId: id,
        purpose: 'RESET_PASSWORD',
        tokenHash: sha(forged),
        email,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    expect(
      (
        await agent(app)
          .post('/api/auth/reset-password')
          .send({ token: forged, password: 'wallet-takeover-pass-1' })
      ).status,
    ).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).passwordHash).toBeNull();
  });

  it('does not mail disabled accounts or members of suspended institutions', async () => {
    await prisma.user.update({ where: { id: t.issuerA.id }, data: { status: 'DISABLED' } });
    await prisma.institution.update({ where: { id: t.instB.id }, data: { status: 'SUSPENDED' } });
    outbox.length = 0;
    await agent(app).post('/api/auth/forgot-password').send({ email: t.issuerA.email });
    await agent(app).post('/api/auth/forgot-password').send({ email: t.adminB.email });
    await settle();
    expect(outbox).toHaveLength(0);
  });
});

describe('claims need a confirmed email', () => {
  it('blocks an unverified student from claiming, then allows it after verification', async () => {
    const { s, email } = await student();
    const a = await loginAs(app, t.adminA.email);
    const cert = await a.post('/api/certificates').send({
      recipient: { fullName: 'Sam Student', email },
      title: 'Claimable',
      issueDate: new Date().toISOString().slice(0, 10),
    });
    const recipientId = (
      await prisma.certificate.findUniqueOrThrow({ where: { id: cert.body.id } })
    ).recipientId;
    const inv = (await a.post(`/api/recipients/${recipientId}/claim-invitations`).send({}))
      .body as { token: string };
    const blocked = await s.post('/api/student/claims').send({ token: inv.token });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    expect(
      (await prisma.recipient.findUniqueOrThrow({ where: { id: recipientId } })).userId,
    ).toBeNull();
    const vt = await tokenFrom(email, 'verify-email');
    await agent(app).post('/api/auth/verify-email').send({ token: vt });
    expect((await s.post('/api/student/claims').send({ token: inv.token })).status).toBe(201);
  });
});

describe('SMTP client (against an in-process fake server)', () => {
  function fakeServer(opts: { starttls?: boolean } = {}) {
    const seen: string[] = [];
    const server = net.createServer((sock) => {
      sock.on('error', () => undefined); // the client hangs up abruptly in the refusal test
      sock.write('220 fake ESMTP\r\n');
      let buf = '';
      let data = false;
      sock.on('data', (d) => {
        buf += d.toString();
        let i: number;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          seen.push(line);
          if (data) {
            if (line === '.') {
              data = false;
              sock.write('250 queued\r\n');
            }
            continue;
          }
          if (line.startsWith('EHLO'))
            sock.write(opts.starttls ? '250-fake\r\n250 STARTTLS\r\n' : '250 fake\r\n');
          else if (line.startsWith('AUTH')) sock.write('235 ok\r\n');
          else if (line.startsWith('MAIL') || line.startsWith('RCPT')) sock.write('250 ok\r\n');
          else if (line === 'DATA') {
            data = true;
            sock.write('354 go\r\n');
          } else if (line === 'QUIT') sock.end('221 bye\r\n');
          else sock.write('500 what\r\n');
        }
      });
    });
    return new Promise<{ port: number; seen: string[]; close: () => void }>((resolve) =>
      server.listen(0, '127.0.0.1', () =>
        resolve({
          port: (server.address() as net.AddressInfo).port,
          seen,
          close: () => server.close(),
        }),
      ),
    );
  }
  const configure = (port: number, requireTls: 'true' | 'false') =>
    Object.assign(env, {
      MAIL_TRANSPORT: 'smtp',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: port,
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: requireTls,
      SMTP_USER: 'mailer',
      SMTP_PASSWORD: 'hunter2-not-a-real-secret',
      MAIL_FROM: 'CertiChain <no-reply@example.test>',
    });

  it('delivers over the SMTP protocol with auth, dot-stuffing and no header injection', async () => {
    const before = { ...env };
    const srv = await fakeServer();
    try {
      configure(srv.port, 'false');
      expect(mailMode()).toBe('smtp');
      const result = await sendMail({
        to: 'a@example.com',
        subject: 'Hi\r\nBcc: evil@example.com',
        text: 'line1\n.dot line\nlast',
      });
      expect(result).toBe('sent');
      const wire = srv.seen.join('\n');
      expect(wire).toContain('AUTH PLAIN');
      expect(wire).toContain('MAIL FROM:<no-reply@example.test>');
      expect(wire).toContain('RCPT TO:<a@example.com>');
      expect(wire).toContain('..dot line');
      expect(wire).not.toMatch(/^Bcc:/m);
    } finally {
      Object.assign(env, before);
      srv.close();
    }
  });

  it('refuses to send credentials or mail over an unencrypted link when TLS is required', async () => {
    const before = { ...env };
    const srv = await fakeServer();
    try {
      configure(srv.port, 'true');
      await expect(sendMail({ to: 'a@example.com', subject: 's', text: 't' })).rejects.toThrow(
        /no encryption/,
      );
      expect(
        srv.seen.some((l) => l.startsWith('AUTH') || l.startsWith('MAIL') || l.startsWith('DATA')),
      ).toBe(false);
    } finally {
      Object.assign(env, before);
      srv.close();
    }
  });

  it('never pretends: console delivery is reported as simulated and is off in production; smtp without settings is disabled', async () => {
    expect(await sendMail({ to: 'x@example.com', subject: 's', text: 't' })).toBe('simulated');
    const before = { ...env };
    try {
      Object.assign(env, { NODE_ENV: 'production' });
      expect(mailMode()).toBe('disabled');
      expect(await sendMail({ to: 'x@example.com', subject: 's', text: 't' })).toBe('disabled');
      Object.assign(env, {
        NODE_ENV: before.NODE_ENV,
        MAIL_TRANSPORT: 'smtp',
        SMTP_HOST: undefined,
      });
      expect(mailMode()).toBe('disabled');
    } finally {
      Object.assign(env, before);
    }
  });
});
