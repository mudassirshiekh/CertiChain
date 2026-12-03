import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createInstitution,
  createUser,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
  approvalBody,
  verifyAdminEmail,
} from './helpers';

const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

describe('own institution', () => {
  it('admins and issuers can read their own institution only', async () => {
    for (const email of [t.adminA.email, t.issuerA.email]) {
      const res = await (await loginAs(app, email)).get('/api/institution');
      expect(res.status).toBe(200);
      expect(res.body.id).toBe(t.instA.id);
      expect(res.body).not.toHaveProperty('logo');
    }
    expect((await (await loginAs(app, t.platformAdmin.email)).get('/api/institution')).status).toBe(
      403,
    );
    expect((await request(app).get('/api/institution')).status).toBe(401);
  });

  it('admins can update details before review; changes are audited', async () => {
    // Once reviewed, these fields are locked (see onboarding-safeguards.test.ts)
    await prisma.institution.update({ where: { id: t.instA.id }, data: { status: 'PENDING' } });
    const a = await loginAs(app, t.adminA.email);
    const res = await a
      .patch('/api/institution')
      .send({ name: 'Alpha University of Science', website: 'https://alpha.edu' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name: 'Alpha University of Science',
      website: 'https://alpha.edu',
    });
    expect(res.body.slug).toBe(t.instA.slug); // slug is immutable

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'INSTITUTION_UPDATED' },
    });
    expect(log.metadata).toEqual({ changedFields: ['name', 'website'] });

    const cleared = await a.patch('/api/institution').send({ website: null });
    expect(cleared.body.website).toBeNull();
  });

  it('validates updates and forbids issuers', async () => {
    const a = await loginAs(app, t.adminA.email);
    expect((await a.patch('/api/institution').send({})).status).toBe(400);
    expect(
      (await a.patch('/api/institution').send({ website: 'javascript:alert(1)' })).status,
    ).toBe(400);
    expect((await a.patch('/api/institution').send({ contactEmail: 'bad' })).status).toBe(400);
    expect(
      (
        await (
          await loginAs(app, t.issuerA.email)
        )
          .patch('/api/institution')
          .send({ name: 'Hacked' })
      ).status,
    ).toBe(403);
  });
});

describe('platform admin: institutions', () => {
  it('only platform admins can access admin routes', async () => {
    for (const email of [t.adminA.email, t.issuerA.email]) {
      const a = await loginAs(app, email);
      expect((await a.get('/api/admin/institutions')).status).toBe(403);
      expect(
        (
          await a
            .patch(`/api/admin/institutions/${t.instA.id}/status`)
            .send({ status: 'SUSPENDED', reason: 'x' })
        ).status,
      ).toBe(403);
    }
  });

  it('lists institutions with counts, filters and search', async () => {
    await createInstitution({ name: 'Gamma Academy', status: 'PENDING' });
    const p = await loginAs(app, t.platformAdmin.email);

    const all = await p.get('/api/admin/institutions');
    expect(all.body.total).toBe(3);
    const alpha = all.body.data.find((i: { id: string }) => i.id === t.instA.id);
    expect(alpha._count).toEqual({ users: 2, certificates: 0 });

    const pending = await p.get('/api/admin/institutions?status=PENDING');
    expect(pending.body.data.map((i: { name: string }) => i.name)).toEqual(['Gamma Academy']);
    expect((await p.get('/api/admin/institutions?search=beta')).body.total).toBe(1);
    expect((await p.get('/api/admin/institutions?status=NOPE')).status).toBe(400);
  });

  it('gets one institution, with 404 / 400 for unknown or invalid ids', async () => {
    const p = await loginAs(app, t.platformAdmin.email);
    expect((await p.get(`/api/admin/institutions/${t.instB.id}`)).body.name).toBe('Beta College');
    expect(
      (await p.get('/api/admin/institutions/00000000-0000-4000-8000-000000000999')).status,
    ).toBe(404);
    expect((await p.get('/api/admin/institutions/xyz')).status).toBe(400);
  });

  it('approves a pending institution', async () => {
    const pending = await createInstitution({ status: 'PENDING' });
    await createUser({ role: 'INSTITUTION_ADMIN', institutionId: pending.id });
    await verifyAdminEmail(pending.id);
    const p = await loginAs(app, t.platformAdmin.email);
    const res = await p
      .patch(`/api/admin/institutions/${pending.id}/status`)
      .send(await approvalBody(pending.id));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('APPROVED');
    expect(res.body.approvedAt).not.toBeNull();

    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: 'INSTITUTION_STATUS_CHANGED' },
    });
    expect(log).toMatchObject({ actorUserId: t.platformAdmin.id, institutionId: pending.id });
    expect(log.metadata).toMatchObject({ from: 'PENDING', to: 'APPROVED' });
  });

  it('suspending signs everyone out and blocks login; re-approval restores access', async () => {
    const issuer = await loginAs(app, t.issuerA.email);
    const p = await loginAs(app, t.platformAdmin.email);

    const suspended = await p
      .patch(`/api/admin/institutions/${t.instA.id}/status`)
      .send({ status: 'SUSPENDED', reason: 'Fraud investigation' });
    expect(suspended.status).toBe(200);
    expect(suspended.body.statusReason).toBe('Fraud investigation');
    expect((await issuer.get('/api/auth/me')).status).toBe(401);

    const blocked = await request(app)
      .post('/api/auth/login')
      .send({ email: t.issuerA.email, password: 'correct-horse-battery' });
    expect(blocked.body.error.code).toBe('INSTITUTION_SUSPENDED');

    await verifyAdminEmail(t.instA.id);
    const restored = await p
      .patch(`/api/admin/institutions/${t.instA.id}/status`)
      .send(await approvalBody(t.instA.id));
    expect(restored.body.statusReason).toBeNull();
    await loginAs(app, t.issuerA.email);
  });

  it('enforces valid transitions and requires a reason to suspend/reject', async () => {
    const p = await loginAs(app, t.platformAdmin.email);
    const again = await p
      .patch(`/api/admin/institutions/${t.instA.id}/status`)
      .send({ status: 'APPROVED' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    expect(
      (
        await p
          .patch(`/api/admin/institutions/${t.instA.id}/status`)
          .send({ status: 'REJECTED', reason: 'Not eligible' })
      ).status,
    ).toBe(409);
    expect(
      (await p.patch(`/api/admin/institutions/${t.instA.id}/status`).send({ status: 'SUSPENDED' }))
        .status,
    ).toBe(400);
    expect(
      (await p.patch(`/api/admin/institutions/${t.instA.id}/status`).send({ status: 'PENDING' }))
        .status,
    ).toBe(400);

    const pending = await createInstitution({ status: 'PENDING' });
    await createUser({ role: 'INSTITUTION_ADMIN', institutionId: pending.id });
    const rejected = await p
      .patch(`/api/admin/institutions/${pending.id}/status`)
      .send({ status: 'REJECTED', reason: 'Could not verify institution' });
    expect(rejected.body.status).toBe('REJECTED');
  });
});
