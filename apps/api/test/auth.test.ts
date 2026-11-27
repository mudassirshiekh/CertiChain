import { id as keccakUtf8 } from 'ethers';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/lib/security';
import {
  agent,
  createInstitution,
  createUser,
  loginAs,
  makeApp,
  ORIGIN,
  PASSWORD,
  prisma,
  resetDb,
  sessionCookie,
} from './helpers';

const app = makeApp();

const registration = (overrides: Record<string, unknown> = {}) => ({
  institution: { name: 'Northfield Institute of Technology', contactEmail: 'registrar@nit.edu' },
  admin: { name: 'Nora Admin', email: 'Nora@NIT.edu', password: 'a-strong-password' },
  ...overrides,
});

beforeEach(resetDb);

describe('POST /api/auth/register', () => {
  it('creates a PENDING institution with its first admin and signs them in', async () => {
    const a = agent(app);
    const res = await a.post('/api/auth/register').send(registration());

    expect(res.status).toBe(201);
    expect(res.body.institution).toMatchObject({
      name: 'Northfield Institute of Technology',
      slug: 'northfield-institute-of-technology',
      status: 'PENDING',
      onchainIssuerId: keccakUtf8(res.body.institution.id),
    });
    expect(res.body.user).toMatchObject({ email: 'nora@nit.edu', role: 'INSTITUTION_ADMIN' });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|scrypt/);

    const cookie = sessionCookie(res)!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    const me = await a.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.institution.status).toBe('PENDING');

    const audit = await prisma.auditLog.findFirst({ where: { action: 'INSTITUTION_REGISTERED' } });
    expect(audit?.institutionId).toBe(res.body.institution.id);
  });

  it('stores only a hash of the session token', async () => {
    const res = await agent(app).post('/api/auth/register').send(registration());
    const token = sessionCookie(res)!.split(';')[0]!.split('=')[1]!;
    const session = await prisma.session.findFirstOrThrow();
    expect(session.tokenHash).toBe(sha256Hex(token));
    expect(session.tokenHash).not.toBe(token);
  });

  it('validates input and reports field errors', async () => {
    const res = await agent(app)
      .post('/api/auth/register')
      .send(
        registration({
          institution: { name: 'X', contactEmail: 'not-an-email', website: 'ftp://x.y' },
          admin: { name: 'N', email: 'nora@nit.edu', password: 'short' },
        }),
      );
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'institution.name',
        'institution.contactEmail',
        'institution.website',
        'admin.name',
        'admin.password',
      ]),
    );
    expect(await prisma.institution.count()).toBe(0);
  });

  it('rejects an email that is already registered (case-insensitive)', async () => {
    await agent(app).post('/api/auth/register').send(registration());
    const res = await agent(app)
      .post('/api/auth/register')
      .send(
        registration({
          admin: { name: 'Other', email: 'NORA@nit.EDU', password: 'a-strong-password' },
        }),
      );
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_IN_USE');
    expect(await prisma.institution.count()).toBe(1);
  });

  it('generates a unique slug when the name is taken', async () => {
    await agent(app).post('/api/auth/register').send(registration());
    const res = await agent(app)
      .post('/api/auth/register')
      .send(
        registration({
          admin: { name: 'Other Admin', email: 'other@nit.edu', password: 'a-strong-password' },
        }),
      );
    expect(res.status).toBe(201);
    expect(res.body.institution.slug).toMatch(/^northfield-institute-of-technology-[0-9a-f]{6}$/);
  });
});

describe('POST /api/auth/login', () => {
  it('signs in with valid credentials and records the login', async () => {
    const inst = await createInstitution();
    const user = await createUser({ role: 'ISSUER', institutionId: inst.id, email: 'ian@x.edu' });

    const a = agent(app);
    const res = await a.post('/api/auth/login').send({ email: ' IAN@x.edu ', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: user.id, role: 'ISSUER' });
    expect(res.body.institution.id).toBe(inst.id);

    expect((await a.get('/api/auth/me')).status).toBe(200);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).lastLoginAt,
    ).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_LOGIN_SUCCEEDED' } })).toBe(1);
  });

  it('returns the same generic error for unknown emails and wrong passwords', async () => {
    const inst = await createInstitution();
    await createUser({ role: 'ISSUER', institutionId: inst.id, email: 'ian@x.edu' });

    const wrong = await agent(app)
      .post('/api/auth/login')
      .send({ email: 'ian@x.edu', password: 'nope-nope-nope' });
    const unknown = await agent(app)
      .post('/api/auth/login')
      .send({ email: 'ghost@x.edu', password: 'nope-nope-nope' });

    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(res.body.error).toEqual({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password',
      });
    }
    const failures = await prisma.auditLog.findMany({ where: { action: 'AUTH_LOGIN_FAILED' } });
    expect(failures).toHaveLength(2);
    expect(JSON.stringify(failures)).not.toContain('ghost@x.edu'); // unknown emails are not logged
  });

  it('locks the account after repeated failures, then unlocks after the lockout', async () => {
    const inst = await createInstitution();
    const user = await createUser({ role: 'ISSUER', institutionId: inst.id, email: 'ian@x.edu' });

    for (let i = 0; i < 5; i++) {
      await agent(app)
        .post('/api/auth/login')
        .send({ email: 'ian@x.edu', password: 'wrong-password' });
    }
    const locked = await agent(app)
      .post('/api/auth/login')
      .send({ email: 'ian@x.edu', password: PASSWORD });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_ACCOUNT_LOCKED' } })).toBe(1);

    await prisma.user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    const ok = await agent(app)
      .post('/api/auth/login')
      .send({ email: 'ian@x.edu', password: PASSWORD });
    expect(ok.status).toBe(200);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.failedLoginAttempts).toBe(0);
    expect(after.lockedUntil).toBeNull();
  });

  it('blocks disabled users and users of suspended or rejected institutions', async () => {
    const active = await createInstitution();
    const suspended = await createInstitution({ status: 'SUSPENDED' });
    const rejected = await createInstitution({ status: 'REJECTED' });
    await createUser({
      role: 'ISSUER',
      institutionId: active.id,
      email: 'off@x.edu',
      status: 'DISABLED',
    });
    await createUser({ role: 'ISSUER', institutionId: suspended.id, email: 's@x.edu' });
    await createUser({ role: 'ISSUER', institutionId: rejected.id, email: 'r@x.edu' });

    const cases = [
      ['off@x.edu', 'ACCOUNT_DISABLED'],
      ['s@x.edu', 'INSTITUTION_SUSPENDED'],
      ['r@x.edu', 'INSTITUTION_REJECTED'],
    ] as const;
    for (const [email, code] of cases) {
      const res = await agent(app).post('/api/auth/login').send({ email, password: PASSWORD });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe(code);
      expect(sessionCookie(res)).toBeUndefined();
    }
    expect(await prisma.session.count()).toBe(0);
  });

  it('lets users of a PENDING institution sign in', async () => {
    const inst = await createInstitution({ status: 'PENDING' });
    await createUser({ role: 'INSTITUTION_ADMIN', institutionId: inst.id, email: 'p@x.edu' });
    const a = await loginAs(app, 'p@x.edu');
    expect((await a.get('/api/auth/me')).body.institution.status).toBe('PENDING');
  });

  it('replaces any existing session on login (session fixation defence)', async () => {
    const inst = await createInstitution();
    await createUser({ role: 'ISSUER', institutionId: inst.id, email: 'ian@x.edu' });
    const a = await loginAs(app, 'ian@x.edu');
    await a.post('/api/auth/login').send({ email: 'ian@x.edu', password: PASSWORD });
    expect(await prisma.session.count()).toBe(1);
  });

  it('is rate limited per IP', async () => {
    const limited = makeApp({ rateLimit: { authMax: 3 } });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await agent(limited)
        .post('/api/auth/login')
        .send({ email: 'x@y.co', password: 'whatever' });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
  });
});

describe('sessions', () => {
  async function signedIn() {
    const inst = await createInstitution();
    const user = await createUser({ role: 'ISSUER', institutionId: inst.id, email: 'ian@x.edu' });
    return { user, a: await loginAs(app, 'ian@x.edu') };
  }

  it('GET /api/auth/me requires a valid session', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    const forged = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `cc_session=${'A'.repeat(43)}`);
    expect(forged.status).toBe(401);
    expect(sessionCookie(forged)).toMatch(/cc_session=;/); // invalid cookie is cleared
  });

  it('logout destroys the session server-side', async () => {
    const { a } = await signedIn();
    const res = await a.post('/api/auth/logout');
    expect(res.status).toBe(204);
    expect(await prisma.session.count()).toBe(0);
    expect((await a.get('/api/auth/me')).status).toBe(401);
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_LOGOUT' } })).toBe(1);
  });

  it('rejects and deletes expired sessions', async () => {
    const { a } = await signedIn();
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await a.get('/api/auth/me')).status).toBe(401);
    expect(await prisma.session.count()).toBe(0);
  });

  it('rejects idle sessions', async () => {
    const { a } = await signedIn();
    await prisma.session.updateMany({
      data: { lastUsedAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    expect((await a.get('/api/auth/me')).status).toBe(401);
  });

  it('ends sessions as soon as the user is disabled', async () => {
    const { a, user } = await signedIn();
    await prisma.user.update({ where: { id: user.id }, data: { status: 'DISABLED' } });
    expect((await a.get('/api/auth/me')).status).toBe(401);
  });
});

describe('POST /api/auth/change-password', () => {
  it('changes the password and signs out other sessions', async () => {
    const inst = await createInstitution();
    await createUser({ role: 'ISSUER', institutionId: inst.id, email: 'ian@x.edu' });
    const current = await loginAs(app, 'ian@x.edu');
    const other = await loginAs(app, 'ian@x.edu');

    const wrong = await current
      .post('/api/auth/change-password')
      .send({ currentPassword: 'not-my-password', newPassword: 'brand-new-password' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details[0].path).toBe('currentPassword');

    const same = await current
      .post('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: PASSWORD });
    expect(same.status).toBe(400);

    const ok = await current
      .post('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'brand-new-password' });
    expect(ok.status).toBe(204);

    expect((await current.get('/api/auth/me')).status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
    expect(
      (await agent(app).post('/api/auth/login').send({ email: 'ian@x.edu', password: PASSWORD }))
        .status,
    ).toBe(401);
    await loginAs(app, 'ian@x.edu', 'brand-new-password');
    expect(await prisma.auditLog.count({ where: { action: 'AUTH_PASSWORD_CHANGED' } })).toBe(1);
  });

  it('requires authentication', async () => {
    const res = await agent(app)
      .post('/api/auth/change-password')
      .send({ currentPassword: 'x', newPassword: 'brand-new-password' });
    expect(res.status).toBe(401);
  });
});

describe('CSRF origin check', () => {
  it('rejects state-changing requests from other origins', async () => {
    const inst = await createInstitution();
    await createUser({ role: 'ISSUER', institutionId: inst.id, email: 'ian@x.edu' });
    const a = await loginAs(app, 'ian@x.edu');

    const evil = await a.post('/api/auth/logout').set('Origin', 'https://evil.example');
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('BAD_ORIGIN');

    const viaReferer = await a
      .post('/api/auth/logout')
      .set('Origin', '')
      .set('Referer', 'https://evil.example/page');
    expect(viaReferer.status).toBe(403);
    expect(await prisma.session.count()).toBe(1);
  });

  it('rejects cookie-carrying requests that have no origin at all', async () => {
    const inst = await createInstitution();
    await createUser({ role: 'ISSUER', institutionId: inst.id, email: 'ian@x.edu' });
    const login = await agent(app)
      .post('/api/auth/login')
      .send({ email: 'ian@x.edu', password: PASSWORD });
    const cookie = sessionCookie(login)!.split(';')[0]!;

    const res = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(403);
  });

  it('allows cookie-less requests without an origin (non-browser clients)', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'x@y.co', password: 'whatever' });
    expect(res.status).toBe(401);
  });

  it('allows the configured origin', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: 'x@y.co', password: 'whatever' });
    expect(res.status).toBe(401);
  });
});
