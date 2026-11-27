import { beforeEach, describe, expect, it } from 'vitest';
import { agent, createUser, loginAs, makeApp, prisma, resetDb, seedTenants } from './helpers';

const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
  // Generate activity in both institutions
  await (
    await loginAs(app, t.adminA.email)
  )
    .patch(`/api/users/${t.issuerA.id}`)
    .send({ status: 'DISABLED' });
  await (
    await loginAs(app, t.adminB.email)
  )
    .patch(`/api/users/${t.issuerB.id}`)
    .send({ status: 'DISABLED' });
});

describe('GET /api/audit-logs', () => {
  it('institution admins only ever see their own institution, whatever they ask for', async () => {
    const a = await loginAs(app, t.adminA.email);
    const own = await a.get('/api/audit-logs');
    expect(own.status).toBe(200);
    expect(own.body.total).toBeGreaterThan(0);
    expect(
      own.body.data.every((l: { institutionId: string }) => l.institutionId === t.instA.id),
    ).toBe(true);

    const sneaky = await a.get(`/api/audit-logs?institutionId=${t.instB.id}`);
    expect(
      sneaky.body.data.every((l: { institutionId: string }) => l.institutionId === t.instA.id),
    ).toBe(true);
  });

  it('platform admins see everything and can filter', async () => {
    const p = await loginAs(app, t.platformAdmin.email);
    const all = await p.get('/api/audit-logs?pageSize=100');
    const institutions = new Set(
      all.body.data.map((l: { institutionId: string }) => l.institutionId),
    );
    expect(institutions.has(t.instA.id) && institutions.has(t.instB.id)).toBe(true);

    const filtered = await p.get(`/api/audit-logs?institutionId=${t.instB.id}&action=USER_UPDATED`);
    expect(filtered.body.total).toBe(1);
    expect(filtered.body.data[0]).toMatchObject({
      action: 'USER_UPDATED',
      entityId: t.issuerB.id,
      actor: { id: t.adminB.id, name: 'Bob Admin' },
    });

    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect((await p.get(`/api/audit-logs?from=${future}`)).body.total).toBe(0);
    expect((await p.get('/api/audit-logs?from=2030-01-02&to=2030-01-01')).status).toBe(400);
    expect((await p.get('/api/audit-logs?action=MADE_UP')).status).toBe(400);
  });

  it('issuers cannot read the audit log', async () => {
    const issuer = await createUser({ role: 'ISSUER', institutionId: t.instA.id });
    expect((await (await loginAs(app, issuer.email)).get('/api/audit-logs')).status).toBe(403);
  });
});

describe('audit log integrity', () => {
  it('is append-only at the database level', async () => {
    const log = await prisma.auditLog.findFirstOrThrow();
    await expect(
      prisma.auditLog.update({ where: { id: log.id }, data: { action: 'X' } }),
    ).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.deleteMany()).rejects.toThrow(/append-only/);
  });

  it('never records passwords or tokens', async () => {
    await agent(app)
      .post('/api/auth/register')
      .send({
        institution: { name: 'Secret Test College', contactEmail: 'c@stc.edu' },
        admin: { name: 'Sam Secret', email: 'sam@stc.edu', password: 'super-secret-password-1' },
      });
    await agent(app)
      .post('/api/auth/login')
      .send({ email: 'sam@stc.edu', password: 'wrong-secret-password' });
    const dump = JSON.stringify(await prisma.auditLog.findMany());
    expect(dump).not.toContain('super-secret-password-1');
    expect(dump).not.toContain('wrong-secret-password');
    expect(dump).not.toMatch(/scrypt\$/);
  });
});
