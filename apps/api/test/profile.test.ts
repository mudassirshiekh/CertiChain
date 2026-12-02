import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { processNextBlockchainJob } from '../src/worker/anchoring';
import { generatePendingDocuments } from '../src/worker/documents';
import type { agent } from './helpers';
import {
  chainClient,
  issueCertificate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/** Public institution profile: opt-in, privacy allowlist, accurate statistics, scoped search. */
const app = makeApp();
const chain = chainClient();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

const drain = async () => {
  await generatePendingDocuments();
  while (await processNextBlockchainJob(chain)) {
    /* run every queued job */
  }
};
const pub = (path: string) => request(app).get(`/api/public/institutions${path}`);
const publish = async (a: ReturnType<typeof agent>, extra: Record<string, unknown> = {}) =>
  a
    .patch('/api/institution')
    .send({ publicProfileEnabled: true, acknowledgePublic: true, ...extra });
// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('publication is an explicit opt-in', () => {
  it('nothing is public by default and unknown or malformed addresses are plain 404/400', async () => {
    expect((await pub(`/${t.instA.slug}`)).status).toBe(404);
    expect((await pub(`/${t.instA.slug}/logo`)).status).toBe(404);
    expect((await pub(`/${t.instA.slug}/certificates?code=CC-AAAA-BBBB-CCCC-DDDD`)).status).toBe(
      404,
    );
    expect((await pub('/does-not-exist')).status).toBe(404);
    expect((await pub('/Bad_Slug')).status).toBe(400);
  });

  it('only an institution admin can publish, and only after confirming what becomes public', async () => {
    const issuer = await loginAs(app, t.issuerA.email);
    expect((await publish(issuer)).status).toBe(403);
    const admin = await loginAs(app, t.adminA.email);
    const noAck = await admin.patch('/api/institution').send({ publicProfileEnabled: true });
    expect(noAck.status).toBe(400);
    expect(noAck.body.error.code).toBe('ACK_REQUIRED');
    expect((await pub(`/${t.instA.slug}`)).status).toBe(404);
    expect((await publish(admin, { description: '  About us  ' })).status).toBe(200);
    const res = await pub(`/${t.instA.slug}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: t.instA.name, description: 'About us' });
    // and it can be withdrawn again
    await admin.patch('/api/institution').send({ publicProfileEnabled: false });
    expect((await pub(`/${t.instA.slug}`)).status).toBe(404);
  });

  it('production approval still applies: a pending institution cannot publish; rejected is never shown', async () => {
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'PENDING' } });
    const admin = await loginAs(app, t.adminA.email);
    const res = await publish(admin);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PROFILE_NOT_APPROVED');
    await prisma.institution.update({
      where: { id: t.instA.id },
      data: { publicProfileEnabled: true, status: 'REJECTED' },
    });
    expect((await pub(`/${t.instA.slug}`)).status).toBe(404);
  });

  it("one institution's admin cannot publish or edit another's", async () => {
    const adminB = await loginAs(app, t.adminB.email);
    await publish(adminB, { description: 'Bravo only' });
    expect((await pub(`/${t.instA.slug}`)).status).toBe(404);
    const a = await prisma.institution.findUniqueOrThrow({ where: { id: t.instA.id } });
    expect(a.publicProfileEnabled).toBe(false);
    expect(a.description).toBeNull();
  });
});

describe('privacy', () => {
  it('exposes only the allowlisted fields: no contact email, staff, recipients or certificate lists', async () => {
    const a = await loginAs(app, t.adminA.email);
    const cert = await issueCertificate(a, {
      recipient: { fullName: 'Secret Recipient', email: 'secret.recipient@example.com' },
      title: 'Confidential Title',
    });
    await drain();
    await publish(a);
    const res = await pub(`/${t.instA.slug}`);
    expect(Object.keys(res.body).sort()).toEqual(
      [
        'slug',
        'name',
        'hasLogo',
        'description',
        'website',
        'standing',
        'demo',
        'records',
        'registry',
        'wallets',
        'evidence',
      ].sort(),
    );
    const text = JSON.stringify(res.body);
    for (const secret of [
      t.instA.contactEmail,
      t.adminA.email,
      t.issuerA.email,
      'Secret Recipient',
      'secret.recipient',
      'Confidential Title',
      cert.code,
      t.adminA.name,
      t.issuerA.name,
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('statistics and standing', () => {
  it('counts match the database and distinguish issued, anchored, active and revoked', async () => {
    const a = await loginAs(app, t.adminA.email);
    await issueCertificate(a, { title: 'One' });
    const two = await issueCertificate(a, { title: 'Two' });
    await issueCertificate(a, { title: 'Three' });
    await drain();
    expect(
      (await a.post(`/api/certificates/${two.id}/revoke`).send({ reason: 'Issued in error' }))
        .status,
    ).toBeLessThan(300);
    await drain();
    // another institution's records never count
    const b = await loginAs(app, t.adminB.email);
    await issueCertificate(b, { title: 'Other' });
    await drain();
    await publish(a);
    const { records } = (await pub(`/${t.instA.slug}`)).body;
    expect(records).toEqual({ issued: 3, anchored: 3, active: 2, revoked: 1 });
    const db = await prisma.certificate.count({
      where: { institutionId: t.instA.id, status: { in: ['ISSUED', 'REVOKED'] } },
    });
    expect(records.issued).toBe(db);
  });

  it('standing is explicit: verified, unverified demo, suspended, pending', async () => {
    const a = await loginAs(app, t.adminA.email);
    await publish(a);
    const standing = async () => (await pub(`/${t.instA.slug}`)).body;
    expect((await standing()).standing).toBe('VERIFIED');
    await prisma.institution.update({ where: { id: t.instA.id }, data: { isDemo: true } });
    expect(await standing()).toMatchObject({ standing: 'DEMO', demo: true });
    await prisma.institution.update({
      where: { id: t.instA.id },
      data: { isDemo: false, status: 'SUSPENDED' },
    });
    expect((await standing()).standing).toBe('SUSPENDED');
    await prisma.institution.update({
      where: { id: t.instA.id },
      data: { status: 'PENDING' },
    });
    expect((await standing()).standing).toBe('PENDING');
  });

  it('shows registry identity and never claims a wallet is authorised on-chain unless the registry says so', async () => {
    const a = await loginAs(app, t.adminA.email);
    await publish(a);
    const wallet = '0x' + 'ab'.repeat(20);
    await prisma.walletPermission.create({
      data: {
        institutionId: t.instA.id,
        userId: t.issuerA.id,
        address: wallet,
        permissions: 1,
        status: 'ACTIVE',
        requestedById: t.adminA.id,
        confirmedAt: new Date(),
      },
    });
    await prisma.walletPermission.create({
      data: {
        institutionId: t.instA.id,
        userId: t.issuerA.id,
        address: '0x' + 'cd'.repeat(20),
        permissions: 1,
        status: 'PENDING_GRANT',
        requestedById: t.adminA.id,
      },
    });
    const body = (await pub(`/${t.instA.slug}`)).body;
    expect(body.registry).toMatchObject({
      chainId: expect.any(Number),
      address: expect.stringMatching(/^0x[0-9a-f]{40}$/),
      issuerId: t.instA.onchainIssuerId,
    });
    // only the confirmed grant is listed; a made-up database row is not on-chain evidence
    expect(body.wallets).toHaveLength(1);
    expect(body.wallets[0]).toMatchObject({ address: wallet, permissions: ['ISSUE'] });
    expect(body.wallets[0].onChain).not.toBe(true);
  });
});

describe('scoped certificate search', () => {
  it('matches only IDs that belong to this institution and reveals nothing else', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    const ca = await issueCertificate(a);
    const cb = await issueCertificate(b);
    await drain();
    await publish(a);
    await publish(b);
    const own = await pub(`/${t.instA.slug}/certificates?code=${ca.code}`);
    expect(own.body).toEqual({ match: true, code: ca.code });
    const other = await pub(`/${t.instA.slug}/certificates?code=${cb.code}`);
    expect(other.body).toEqual({ match: false, code: cb.code });
    expect((await pub(`/${t.instA.slug}/certificates?code=nope`)).status).toBe(400);
  });
});

describe('logo', () => {
  it('admins upload a sniffed PNG/JPEG; others and fake images are refused; public only when published', async () => {
    const admin = await loginAs(app, t.adminA.email);
    const issuer = await loginAs(app, t.issuerA.email);
    const put = (a: ReturnType<typeof agent>, body: Buffer, type = 'image/png') =>
      a.put('/api/institution/logo').set('Content-Type', type).send(body);
    expect((await put(issuer, PNG)).status).toBe(403);
    expect((await put(admin, Buffer.from('<svg onload=alert(1)>'), 'image/png')).status).toBe(400);
    expect((await put(admin, Buffer.alloc(300 * 1024, 1))).status).toBeGreaterThanOrEqual(400);
    expect((await put(admin, PNG)).status).toBe(200);
    expect((await pub(`/${t.instA.slug}/logo`)).status).toBe(404); // not published yet
    await publish(admin);
    const res = await pub(`/${t.instA.slug}/logo`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('image/png');
    expect((await pub(`/${t.instA.slug}`)).body.hasLogo).toBe(true);
    expect((await admin.delete('/api/institution/logo')).status).toBe(200);
    expect((await pub(`/${t.instA.slug}/logo`)).status).toBe(404);
  });
});

describe('links from verification and the student wallet, and slug safety', () => {
  it('verification exposes the profile address only after publication', async () => {
    const a = await loginAs(app, t.adminA.email);
    const c = await issueCertificate(a);
    await drain();
    const verify = async () =>
      (await request(app).get(`/api/public/verify/certificates/${c.code}`)).body.certificate;
    expect((await verify()).institutionSlug).toBeNull();
    await publish(a);
    expect((await verify()).institutionSlug).toBe(t.instA.slug);
  });

  it('every slug is URL-safe', async () => {
    const all = await prisma.institution.findMany({ select: { slug: true } });
    for (const { slug } of all) expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE institutions SET slug = 'Bad Slug!' WHERE id = '${t.instA.id}'`,
      ),
    ).rejects.toThrow();
  });
});
