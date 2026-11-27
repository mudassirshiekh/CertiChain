import { beforeEach, describe, expect, it } from 'vitest';
import {
  issueCertificate,
  loginAs,
  makeApp,
  MODERN_TEMPLATE_ID,
  prisma,
  resetDb,
  seedTenants,
  SYSTEM_TEMPLATES,
} from './helpers';

const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

describe('recipients', () => {
  it('create, list, search, get and update within the institution', async () => {
    const a = await loginAs(app, t.issuerA.email);
    const created = await a
      .post('/api/recipients')
      .send({ fullName: 'Grace Hopper', email: 'Grace@Navy.mil', externalRef: 'STU-1' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      fullName: 'Grace Hopper',
      email: 'grace@navy.mil',
      externalRef: 'STU-1',
    });
    await a.post('/api/recipients').send({ fullName: 'Alan Turing', email: 'alan@example.com' });

    const list = await a.get('/api/recipients?search=navy');
    expect(list.body.total).toBe(1);
    expect(list.body.data[0]._count).toEqual({ certificates: 0 });
    expect((await a.get('/api/recipients?pageSize=1&page=2')).body).toMatchObject({
      total: 2,
      page: 2,
    });

    const updated = await a.patch(`/api/recipients/${created.body.id}`).send({ externalRef: '' });
    expect(updated.body.externalRef).toBeNull();
    expect(
      await prisma.auditLog.count({
        where: { action: { in: ['RECIPIENT_CREATED', 'RECIPIENT_UPDATED'] } },
      }),
    ).toBe(3);
  });

  it('rejects duplicate emails within an institution but allows them across institutions', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    await a.post('/api/recipients').send({ fullName: 'Grace Hopper', email: 'grace@example.com' });
    const dup = await a
      .post('/api/recipients')
      .send({ fullName: 'G Hopper', email: 'GRACE@example.com' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('RECIPIENT_EMAIL_IN_USE');
    expect(
      (
        await b
          .post('/api/recipients')
          .send({ fullName: 'Grace Hopper', email: 'grace@example.com' })
      ).status,
    ).toBe(201);
  });

  it('is tenant-isolated', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    const r = await a
      .post('/api/recipients')
      .send({ fullName: 'Grace Hopper', email: 'grace@example.com' });
    expect((await b.get(`/api/recipients/${r.body.id}`)).status).toBe(404);
    expect(
      (await b.patch(`/api/recipients/${r.body.id}`).send({ fullName: 'Hacked Name' })).status,
    ).toBe(404);
    expect((await b.delete(`/api/recipients/${r.body.id}`)).status).toBe(404);
    expect((await b.get('/api/recipients')).body.total).toBe(0);
  });

  it('only admins delete, and never recipients with certificates', async () => {
    const admin = await loginAs(app, t.adminA.email);
    const issuer = await loginAs(app, t.issuerA.email);
    const cert = await issueCertificate(admin);
    const empty = await admin
      .post('/api/recipients')
      .send({ fullName: 'No Certs', email: 'none@example.com' });

    expect((await issuer.delete(`/api/recipients/${empty.body.id}`)).status).toBe(403);
    const blocked = await admin.delete(`/api/recipients/${cert.recipient.id}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('RECIPIENT_HAS_CERTIFICATES');
    expect((await admin.delete(`/api/recipients/${empty.body.id}`)).status).toBe(204);
  });

  it('validates input', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await a.post('/api/recipients').send({ fullName: 'X', email: 'bad' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      'email',
      'fullName',
    ]);
    expect(
      (await a.post('/api/recipients').send({ fullName: '王小明', email: 'w@example.com' })).status,
    ).toBe(400);
    expect((await (await loginAs(app, t.platformAdmin.email)).get('/api/recipients')).status).toBe(
      403,
    );
  });
});

describe('templates', () => {
  it('lists built-in templates plus the institution’s own, with the system default marked', async () => {
    const a = await loginAs(app, t.issuerA.email);
    const res = await a.get('/api/templates');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(SYSTEM_TEMPLATES.length);
    const def = res.body.data.find((x: { isDefault: boolean }) => x.isDefault);
    expect(def).toMatchObject({ id: MODERN_TEMPLATE_ID, isSystem: true });
  });

  it('admins create templates and set their own default; other institutions cannot see them', async () => {
    const a = await loginAs(app, t.adminA.email);
    const created = await a.post('/api/templates').send({
      name: 'Alpha Official',
      layout: 'CLASSIC',
      config: {
        primaryColor: '#123456',
        accentColor: '#abcdef',
        signatories: [{ name: 'Dr. Ada Lovelace', title: 'Registrar' }],
      },
      isDefault: true,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'Alpha Official',
      isDefault: true,
      isSystem: false,
    });

    const cert = await issueCertificate(a);
    expect(cert.template.id).toBe(created.body.id); // institution default is used

    const b = await loginAs(app, t.adminB.email);
    expect((await b.get(`/api/templates/${created.body.id}`)).status).toBe(404);
    expect((await b.get('/api/templates')).body.data).toHaveLength(SYSTEM_TEMPLATES.length);
    const bCert = await issueCertificate(b);
    expect(bCert.template.id).toBe(MODERN_TEMPLATE_ID);
  });

  it('switching the default leaves exactly one default', async () => {
    const a = await loginAs(app, t.adminA.email);
    const one = await a
      .post('/api/templates')
      .send({ name: 'One', layout: 'MINIMAL', isDefault: true });
    const two = await a.post('/api/templates').send({ name: 'Two', layout: 'MODERN' });
    await a.patch(`/api/templates/${two.body.id}`).send({ isDefault: true });
    const defaults = await prisma.template.findMany({
      where: { institutionId: t.instA.id, isDefault: true },
    });
    expect(defaults.map((d) => d.id)).toEqual([two.body.id]);
    expect((await a.get(`/api/templates/${one.body.id}`)).body.isDefault).toBe(false);
  });

  it('built-in templates are read-only; used templates cannot be deleted', async () => {
    const a = await loginAs(app, t.adminA.email);
    const sys = await a.patch(`/api/templates/${MODERN_TEMPLATE_ID}`).send({ name: 'Mine now' });
    expect(sys.status).toBe(403);
    expect(sys.body.error.code).toBe('SYSTEM_TEMPLATE');
    expect((await a.delete(`/api/templates/${MODERN_TEMPLATE_ID}`)).status).toBe(403);

    const own = await a.post('/api/templates').send({ name: 'Used', layout: 'MODERN' });
    await issueCertificate(a, { templateId: own.body.id });
    const del = await a.delete(`/api/templates/${own.body.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('TEMPLATE_IN_USE');

    const unused = await a.post('/api/templates').send({ name: 'Unused', layout: 'MODERN' });
    expect((await a.delete(`/api/templates/${unused.body.id}`)).status).toBe(204);
  });

  it('issuers cannot manage templates; config is validated', async () => {
    const issuer = await loginAs(app, t.issuerA.email);
    expect((await issuer.post('/api/templates').send({ name: 'X', layout: 'MODERN' })).status).toBe(
      403,
    );
    const a = await loginAs(app, t.adminA.email);
    const bad = await a.post('/api/templates').send({
      name: 'Bad',
      layout: 'FANCY',
      config: { primaryColor: 'blue', signatories: [1, 2, 3, 4] },
    });
    expect(bad.status).toBe(400);
  });

  it('renders a watermarked preview PDF', async () => {
    const a = await loginAs(app, t.issuerA.email);
    const res = await a.get(`/api/templates/${MODERN_TEMPLATE_ID}/preview`).buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(Buffer.from(res.body).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
