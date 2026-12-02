import { beforeEach, describe, expect, it } from 'vitest';
import {
  agent,
  issueCertificate,
  loginAs,
  makeApp,
  ORIGIN,
  PASSWORD,
  prisma,
  resetDb,
  seedTenants,
} from './helpers';

/** W19: security regressions for the W15-W18 surface (badges, analytics, uploads, public APIs). */
const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

const png = (w: number, h: number, extra = 0) => {
  const b = Buffer.alloc(40 + extra);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const badge = (name: string) => ({
  name,
  description: 'Demonstrates practical skills.',
  category: 'Technical',
  criteria: 'Complete the course and pass the assessment.',
  style: 'circle',
  icon: 'star',
  color: '#1d4ed8',
});

describe('W18 endpoints respect the cross-site request defences and roles', () => {
  it('refuses state changes from another origin, and any badge access to students, platform admins and anonymous users', async () => {
    const a = await loginAs(app, t.adminA.email);
    const evil = await a
      .post('/api/badges')
      .set('Origin', 'https://evil.example')
      .send(badge('X1'));
    expect(evil.status).toBe(403);
    expect((await a.post('/api/badges').send(badge('X1'))).status).toBe(201);
    expect(
      (await a.post('/api/badges/images').set('Origin', 'https://evil.example').send(png(256, 256)))
        .status,
    ).toBe(403);

    expect((await agent(app).get('/api/badges')).status).toBe(401);
    expect((await (await loginAs(app, t.platformAdmin.email)).get('/api/badges')).status).toBe(403);
    const s = agent(app);
    expect(
      (
        await s
          .post('/api/auth/student/register')
          .send({ name: 'Stu', email: 'stu@example.com', password: PASSWORD })
      ).status,
    ).toBe(201);
    expect((await s.get('/api/badges')).status).toBe(403);
    expect((await s.post('/api/badges').send(badge('X2'))).status).toBe(403);
    // Staff cannot use the student badge API
    expect(
      (
        await a
          .put('/api/student/badges/00000000-0000-4000-8000-000000000000/share-consent')
          .send({ consent: true })
      ).status,
    ).toBe(403);
  });
});

describe('uploads and resource exhaustion', () => {
  it('rejects oversized, mislabelled, bomb-sized and non-image uploads before any decoding', async () => {
    const a = await loginAs(app, t.adminA.email);
    const up = (path: string, body: Buffer, type = 'application/octet-stream') =>
      a.post(path).set('Content-Type', type).send(body);
    for (const path of ['/api/badges/images', '/api/templates/assets']) {
      expect(
        (
          await up(
            path,
            Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
            'image/svg+xml',
          )
        ).status,
      ).toBe(400);
      expect((await up(path, Buffer.from('%PDF-1.7 fake'), 'image/png')).status).toBe(400);
      expect((await up(path, png(60000, 60000), 'image/png')).status).toBe(400); // declared pixel bomb
      expect((await up(path, Buffer.alloc(0))).status).toBe(400);
    }
    expect((await up('/api/badges/images', png(256, 256, 2 * 1024 * 1024))).status).toBe(413);
    // JSON bodies are capped
    const big = await a
      .post('/api/badges')
      .send({ ...badge('Big'), description: 'x'.repeat(2 * 1024 * 1024) });
    expect(big.status).toBe(413);
  });

  it('serves badge emblems with their sniffed type, never as markup, and only through a real award', async () => {
    const a = await loginAs(app, t.adminA.email);
    const cert = await issueCertificate(a);
    const img = (
      await a
        .post('/api/badges/images')
        .set('Content-Type', 'application/octet-stream')
        .send(png(256, 256))
    ).body;
    const b = (await a.post('/api/badges').send({ ...badge('Emblem'), imageAssetId: img.id })).body;
    const rec = (await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } }))
      .recipientId;
    const award = (await a.post(`/api/badges/${b.id}/awards`).send({ recipientIds: [rec] })).body
      .awarded[0];
    const res = await agent(app).get(`/api/public/badges/${award.verifyId}/image`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['set-cookie']).toBeUndefined();
    // The staff image route is tenant scoped; a guessed asset id elsewhere is a plain 404
    expect(
      (await (await loginAs(app, t.adminB.email)).get(`/api/badges/images/${img.id}`)).status,
    ).toBe(404);
    expect((await agent(app).get(`/api/badges/images/${img.id}`)).status).toBe(401);
    // An award without an emblem has no image
    const plain = (await a.post('/api/badges').send(badge('Plain'))).body;
    const other = await issueCertificate(a, {
      recipient: { fullName: 'Other P', email: 'other@example.com' },
    });
    const rec2 = (await prisma.certificate.findUniqueOrThrow({ where: { id: other.id } }))
      .recipientId;
    const a2 = (await a.post(`/api/badges/${plain.id}/awards`).send({ recipientIds: [rec2] })).body
      .awarded[0];
    expect((await agent(app).get(`/api/public/badges/${a2.verifyId}/image`)).status).toBe(404);
  });
});

describe('public badge and analytics privacy', () => {
  it('never sets cookies, is never cached, and enumerating IDs gives only 404 or 400', async () => {
    const a = await loginAs(app, t.adminA.email);
    const cert = await issueCertificate(a, {
      recipient: { fullName: 'Zed Quill', email: 'zed@example.com' },
    });
    const b = (await a.post('/api/badges').send(badge('Private check'))).body;
    const rec = (await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } }))
      .recipientId;
    const award = (await a.post(`/api/badges/${b.id}/awards`).send({ recipientIds: [rec] })).body
      .awarded[0];
    const pub = await agent(app).get(`/api/public/badges/${award.verifyId.toLowerCase()}`);
    expect(pub.status).toBe(200);
    expect(pub.headers['cache-control']).toContain('no-store');
    expect(pub.headers['set-cookie']).toBeUndefined();
    expect(JSON.stringify(pub.body)).not.toMatch(
      /zed@example|Zed Quill|certificate_id|institutionId|recipientId|"id"/,
    );
    for (const bad of ['BG-1', '../etc/passwd', 'BG-AAAA-AAAA-AAAA-AAAA%27%20OR%201=1']) {
      expect([400, 404]).toContain((await agent(app).get(`/api/public/badges/${bad}`)).status);
    }
    // Only the award's own audit trail records the action: no secrets in the metadata
    const audit = await prisma.auditLog.findMany({ where: { action: 'BADGE_AWARDED' } });
    expect(JSON.stringify(audit)).not.toMatch(/zed@example|password|token/i);
  });

  it('analytics keeps other tenants apart even when an institution id is supplied', async () => {
    const a = await loginAs(app, t.adminA.email);
    await issueCertificate(a, { title: 'A secret programme' });
    const bAdmin = await loginAs(app, t.adminB.email);
    const res = await bAdmin.get(`/api/analytics?institutionId=${t.instA.id}`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('A secret programme');
    expect(res.body.totals.total).toBe(0);
    const csv = await bAdmin.get(`/api/analytics/export.csv?institutionId=${t.instA.id}`);
    expect(csv.text).not.toContain('A secret programme');
  });
});

describe('sessions still hold on the new routes', () => {
  it('a logged-out session can no longer read analytics or badges', async () => {
    const a = await loginAs(app, t.adminA.email);
    expect((await a.get('/api/analytics')).status).toBe(200);
    await a.post('/api/auth/logout').set('Origin', ORIGIN).send({});
    expect((await a.get('/api/analytics')).status).toBe(401);
    expect((await a.get('/api/badges')).status).toBe(401);
  });
});

describe('dependency exposure guards (W19.1)', () => {
  it('never opens a WebSocket connection, so the ws advisory in ethers stays unreachable', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory()
          ? f === 'generated'
            ? []
            : walk(p)
          : /\.(ts|tsx)$/.test(f)
            ? [p]
            : [];
      });
    const roots = [join(__dirname, '../src'), join(__dirname, '../../web/src')];
    const hits = roots
      .flatMap(walk)
      .filter((f) => /WebSocketProvider|from 'ws'|require\('ws'\)/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
