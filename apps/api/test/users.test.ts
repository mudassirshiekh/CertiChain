import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/lib/security';
import { updateUser } from '../src/modules/users/users.service';
import {
  agent,
  createInstitution,
  createUser,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

const tokenFrom = (inviteUrl: string) => inviteUrl.split('/invite/')[1]!;

describe('GET /api/users', () => {
  it('lists only users of the caller’s institution', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a.get('/api/users');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    const ids = res.body.data.map((u: { id: string }) => u.id).sort();
    expect(ids).toEqual([t.adminA.id, t.issuerA.id].sort());
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|failedLoginAttempts/);
  });

  it('supports search, role filter and pagination', async () => {
    const a = await loginAs(app, t.adminA.email);
    expect((await a.get('/api/users?search=ian')).body.data).toHaveLength(1);
    expect((await a.get('/api/users?role=ISSUER')).body.data[0].id).toBe(t.issuerA.id);
    const page = await a.get('/api/users?page=2&pageSize=1');
    expect(page.body).toMatchObject({ page: 2, pageSize: 1, total: 2 });
    expect(page.body.data).toHaveLength(1);
    expect((await a.get('/api/users?pageSize=500')).status).toBe(400);
  });

  it('is restricted to institution admins', async () => {
    expect((await request(app).get('/api/users')).status).toBe(401);
    expect((await (await loginAs(app, t.issuerA.email)).get('/api/users')).status).toBe(403);
    expect((await (await loginAs(app, t.platformAdmin.email)).get('/api/users')).status).toBe(403);
  });
});

describe('PATCH /api/users/:id', () => {
  it('changes role and audits the change', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a.patch(`/api/users/${t.issuerA.id}`).send({ role: 'INSTITUTION_ADMIN' });
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('INSTITUTION_ADMIN');

    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'USER_UPDATED' } });
    expect(log).toMatchObject({
      actorUserId: t.adminA.id,
      institutionId: t.instA.id,
      entityId: t.issuerA.id,
    });
    expect(log.metadata).toEqual({
      changes: { role: { from: 'ISSUER', to: 'INSTITUTION_ADMIN' } },
    });
  });

  it('disabling a user ends their sessions immediately', async () => {
    const issuer = await loginAs(app, t.issuerA.email);
    const a = await loginAs(app, t.adminA.email);
    expect((await a.patch(`/api/users/${t.issuerA.id}`).send({ status: 'DISABLED' })).status).toBe(
      200,
    );
    expect((await issuer.get('/api/auth/me')).status).toBe(401);
    expect(await prisma.session.count({ where: { userId: t.issuerA.id } })).toBe(0);
  });

  it('cannot touch users of another institution (404, nothing changes)', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a.patch(`/api/users/${t.issuerB.id}`).send({ status: 'DISABLED' });
    expect(res.status).toBe(404);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: t.issuerB.id } })).status).toBe(
      'ACTIVE',
    );
  });

  it('cannot modify yourself', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a.patch(`/api/users/${t.adminA.id}`).send({ role: 'ISSUER' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CANNOT_MODIFY_SELF');
  });

  it('never leaves an institution without an active admin, even under concurrency', async () => {
    const admin2 = await createUser({ role: 'INSTITUTION_ADMIN', institutionId: t.instA.id });
    const a1 = await loginAs(app, t.adminA.email);
    const a2 = await loginAs(app, admin2.email);

    const [r1, r2] = await Promise.all([
      a1.patch(`/api/users/${admin2.id}`).send({ role: 'ISSUER' }),
      a2.patch(`/api/users/${t.adminA.id}`).send({ role: 'ISSUER' }),
    ]);
    // Exactly one demotion wins. The other is refused either by the last-admin guard (409, when it
    // was authenticated before the winner committed) or because its sender is no longer an admin
    // (403, when authenticated after). Both serializations keep the invariant below.
    const statuses = [r1.status, r2.status].sort();
    expect(statuses[0]).toBe(200);
    expect([403, 409]).toContain(statuses[1]);
    const loser = r1.status === 200 ? r2 : r1;
    expect(['LAST_ADMIN', 'FORBIDDEN']).toContain(loser.body.error?.code);
    expect(
      await prisma.user.count({
        where: { institutionId: t.instA.id, role: 'INSTITUTION_ADMIN', status: 'ACTIVE' },
      }),
    ).toBe(1);
  });

  it('the last-admin guard holds for a request authenticated just before the other demotion', async () => {
    // Deterministically reproduces the race window: admin2's request passed authentication while
    // still an admin, then adminA demoted admin2 before admin2's update ran.
    const admin2 = await createUser({ role: 'INSTITUTION_ADMIN', institutionId: t.instA.id });
    const a1 = await loginAs(app, t.adminA.email);
    expect((await a1.patch(`/api/users/${admin2.id}`).send({ role: 'ISSUER' })).status).toBe(200);

    const staleRequest = {
      auth: {
        sessionId: randomUUID(),
        authenticatedAt: new Date(),
        authMethod: 'PASSWORD',
        walletAddress: null,
        user: { ...admin2, role: 'INSTITUTION_ADMIN' },
        institution: { id: t.instA.id, name: t.instA.name, slug: t.instA.slug, status: 'APPROVED' },
      },
      ip: '127.0.0.1',
      get: () => undefined,
    } as unknown as Request;
    await expect(updateUser(t.adminA.id, { role: 'ISSUER' }, staleRequest)).rejects.toMatchObject({
      status: 409,
      code: 'LAST_ADMIN',
    });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: t.adminA.id } })).toMatchObject({
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
    });
  });

  it('validates input', async () => {
    const a = await loginAs(app, t.adminA.email);
    expect((await a.patch(`/api/users/${t.issuerA.id}`).send({})).status).toBe(400);
    expect(
      (await a.patch(`/api/users/${t.issuerA.id}`).send({ role: 'PLATFORM_ADMIN' })).status,
    ).toBe(400);
    expect((await a.patch('/api/users/not-a-uuid').send({ status: 'DISABLED' })).status).toBe(400);
  });

  it('issuers cannot manage users', async () => {
    const i = await loginAs(app, t.issuerA.email);
    expect((await i.patch(`/api/users/${t.adminA.id}`).send({ status: 'DISABLED' })).status).toBe(
      403,
    );
  });
});

describe('invitations', () => {
  it('full flow: invite → view → accept → signed in with the invited role', async () => {
    const a = await loginAs(app, t.adminA.email);
    const created = await a
      .post('/api/invitations')
      .send({ email: 'New.Person@Alpha.edu', role: 'ISSUER' });
    expect(created.status).toBe(201);
    expect(created.body.invitation).toMatchObject({
      email: 'new.person@alpha.edu',
      role: 'ISSUER',
      status: 'PENDING',
    });
    expect(created.body.inviteUrl).toMatch(/^http:\/\/localhost:5173\/invite\/[A-Za-z0-9_-]{43}$/);

    const token = tokenFrom(created.body.inviteUrl);
    const stored = await prisma.invitation.findFirstOrThrow();
    expect(stored.tokenHash).toBe(sha256Hex(token)); // raw token is never stored

    const view = await request(app).get(`/api/auth/invitations/${token}`);
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({
      email: 'new.person@alpha.edu',
      role: 'ISSUER',
      institution: { name: 'Alpha University' },
    });

    const invitee = agent(app);
    const accepted = await invitee
      .post(`/api/auth/invitations/${token}/accept`)
      .send({ name: 'New Person', password: 'invitee-password' });
    expect(accepted.status).toBe(201);
    expect(accepted.body.user).toMatchObject({
      email: 'new.person@alpha.edu',
      role: 'ISSUER',
      institutionId: t.instA.id,
    });
    expect((await invitee.get('/api/auth/me')).status).toBe(200);

    const again = await agent(app)
      .post(`/api/auth/invitations/${token}/accept`)
      .send({ name: 'Someone Else', password: 'invitee-password' });
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('INVITATION_USED');

    const actions = (await prisma.auditLog.findMany({ select: { action: true } })).map(
      (l) => l.action,
    );
    expect(actions).toEqual(expect.arrayContaining(['USER_INVITED', 'INVITATION_ACCEPTED']));
  });

  it('pending institutions cannot invite', async () => {
    const pending = await createInstitution({ status: 'PENDING' });
    const admin = await createUser({ role: 'INSTITUTION_ADMIN', institutionId: pending.id });
    const a = await loginAs(app, admin.email);
    const res = await a.post('/api/invitations').send({ email: 'x@y.edu', role: 'ISSUER' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INSTITUTION_NOT_APPROVED');
  });

  it('rejects inviting an email that already has an account', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a.post('/api/invitations').send({ email: t.issuerB.email, role: 'ISSUER' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('re-inviting replaces the previous link', async () => {
    const a = await loginAs(app, t.adminA.email);
    const first = await a.post('/api/invitations').send({ email: 'x@alpha.edu', role: 'ISSUER' });
    const second = await a
      .post('/api/invitations')
      .send({ email: 'x@alpha.edu', role: 'INSTITUTION_ADMIN' });
    expect(
      (await request(app).get(`/api/auth/invitations/${tokenFrom(first.body.inviteUrl)}`)).body
        .error.code,
    ).toBe('INVITATION_REVOKED');
    expect(
      (await request(app).get(`/api/auth/invitations/${tokenFrom(second.body.inviteUrl)}`)).body
        .role,
    ).toBe('INSTITUTION_ADMIN');
  });

  it('revoked, expired, unknown and malformed links are rejected', async () => {
    const a = await loginAs(app, t.adminA.email);
    const inv = await a.post('/api/invitations').send({ email: 'x@alpha.edu', role: 'ISSUER' });
    const token = tokenFrom(inv.body.inviteUrl);

    const revoked = await a.delete(`/api/invitations/${inv.body.invitation.id}`);
    expect(revoked.status).toBe(200);
    expect(revoked.body.status).toBe('REVOKED');
    expect((await a.delete(`/api/invitations/${inv.body.invitation.id}`)).status).toBe(409);
    expect((await request(app).get(`/api/auth/invitations/${token}`)).status).toBe(410);

    const inv2 = await a.post('/api/invitations').send({ email: 'y@alpha.edu', role: 'ISSUER' });
    await prisma.invitation.update({
      where: { id: inv2.body.invitation.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await agent(app)
      .post(`/api/auth/invitations/${tokenFrom(inv2.body.inviteUrl)}/accept`)
      .send({ name: 'Late Person', password: 'invitee-password' });
    expect(expired.status).toBe(410);
    expect(expired.body.error.code).toBe('INVITATION_EXPIRED');

    expect((await request(app).get(`/api/auth/invitations/${'Z'.repeat(43)}`)).status).toBe(404);
    expect((await request(app).get('/api/auth/invitations/short')).status).toBe(400);
  });

  it('is tenant-isolated and supports status filters', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    const inv = await a.post('/api/invitations').send({ email: 'x@alpha.edu', role: 'ISSUER' });

    expect((await b.get('/api/invitations')).body.total).toBe(0);
    expect((await b.delete(`/api/invitations/${inv.body.invitation.id}`)).status).toBe(404);

    expect((await a.get('/api/invitations?status=PENDING')).body.total).toBe(1);
    expect((await a.get('/api/invitations?status=ACCEPTED')).body.total).toBe(0);
  });

  it('validates the invitation and acceptance payloads', async () => {
    const a = await loginAs(app, t.adminA.email);
    expect(
      (await a.post('/api/invitations').send({ email: 'x@alpha.edu', role: 'PLATFORM_ADMIN' }))
        .status,
    ).toBe(400);
    expect((await a.post('/api/invitations').send({ email: 'nope', role: 'ISSUER' })).status).toBe(
      400,
    );

    const inv = await a.post('/api/invitations').send({ email: 'x@alpha.edu', role: 'ISSUER' });
    const weak = await agent(app)
      .post(`/api/auth/invitations/${tokenFrom(inv.body.inviteUrl)}/accept`)
      .send({ name: 'X Person', password: 'short' });
    expect(weak.status).toBe(400);
    expect(await prisma.user.count({ where: { email: 'x@alpha.edu' } })).toBe(0);
  });

  it('issuers cannot invite', async () => {
    const i = await loginAs(app, t.issuerA.email);
    expect(
      (await i.post('/api/invitations').send({ email: 'x@alpha.edu', role: 'ISSUER' })).status,
    ).toBe(403);
  });
});
