import {
  STARTER_TEMPLATES,
  designSchema,
  type CertificateDesign,
  type DesignElement,
} from '@certichain/shared';
import { inflateSync } from 'node:zlib';
import { Prisma } from '../src/generated/prisma/client';
import { PNG } from 'pngjs';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderCertificatePdf } from '../src/pdf/render';
import { generatePendingDocuments } from '../src/worker/documents';
import { renderSource } from '../src/modules/templates/templates.service';
import type { agent } from './helpers';
import {
  issueCertificate,
  loginAs,
  makeApp,
  prisma,
  resetDb,
  seedTenants,
  reclassifyForTest,
} from './helpers';

/** Certificate designer: starters, validation, assets, permissions, PDFs, snapshots, Demo labels. */
const app = makeApp();
let t: Awaited<ReturnType<typeof seedTenants>>;

beforeEach(async () => {
  await resetDb();
  t = await seedTenants();
});

/** Text drawn on the PDF's pages (standard fonts store text as hex-coded TJ arrays). */
function pdfText(pdf: Buffer): string {
  const out: string[] = [];
  for (const m of pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(m[1]!, 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const arr of body.matchAll(/\[((?:<[0-9a-fA-F]*>[^<\]]*)+)\]\s*TJ/g)) {
      for (const hex of arr[1]!.matchAll(/<([0-9a-fA-F]*)>/g)) {
        out.push(Buffer.from(hex[1]!, 'hex').toString('latin1'));
      }
    }
  }
  return out.join('');
}

const png = () => {
  const p = new PNG({ width: 4, height: 4 });
  p.data.fill(200);
  return PNG.sync.write(p);
};
const starter = (key = 'classic'): CertificateDesign =>
  STARTER_TEMPLATES.find((s) => s.key === key)!.build();
const text = (design: CertificateDesign) =>
  design.elements.find((e) => e.type === 'text' && e.text.includes('{{recipientName}}'))!;

async function custom(a: ReturnType<typeof agent>, key = 'classic') {
  const res = await a.post('/api/templates/from-starter').send({ key });
  expect(res.status, res.text).toBe(201);
  return res.body as { id: string; version: number; design: CertificateDesign; layout: string };
}

describe('starter templates', () => {
  it('ships at least four valid, editable designs with a QR code and a visible ID', () => {
    expect(STARTER_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    for (const s of STARTER_TEMPLATES) {
      const d = s.build();
      expect(designSchema.safeParse(d).success, s.key).toBe(true);
      expect(d.elements.some((e) => e.type === 'qr')).toBe(true);
    }
    expect(new Set(STARTER_TEMPLATES.map((s) => s.build().orientation))).toEqual(
      new Set(['landscape', 'portrait']),
    );
  });

  it('copies a starter into the institution as an editable custom template', async () => {
    const a = await loginAs(app, t.adminA.email);
    const created = await custom(a);
    expect(created).toMatchObject({ layout: 'CUSTOM', version: 1 });
    const list = (await a.get('/api/templates')).body.data as { id: string }[];
    expect(list.some((x) => x.id === created.id)).toBe(true);
    expect((await a.post('/api/templates/from-starter').send({ key: 'nope' })).status).toBe(404);
  });
});

describe('validation', () => {
  it('rejects designs that drop the QR code or the certificate ID, leave the page, or are unsafe', async () => {
    const a = await loginAs(app, t.adminA.email);
    const tpl = await custom(a);
    const patch = (design: unknown) => a.patch(`/api/templates/${tpl.id}`).send({ design });
    const d = starter();
    const bad: [string, unknown][] = [
      ['no QR', { ...d, elements: d.elements.filter((e) => e.type !== 'qr') }],
      [
        'no certificate ID',
        {
          ...d,
          elements: d.elements.filter((e) => !(e.type === 'text' && e.text.includes('{{code}}'))),
        },
      ],
      [
        'tiny QR',
        { ...d, elements: d.elements.map((e) => (e.type === 'qr' ? { ...e, w: 30, h: 30 } : e)) },
      ],
      [
        'off the page',
        { ...d, elements: d.elements.map((e) => (e.type === 'qr' ? { ...e, x: 900 } : e)) },
      ],
      [
        'HTML in text',
        {
          ...d,
          elements: d.elements.map((e) =>
            e.id === text(d).id ? { ...e, text: '<img src=x onerror=alert(1)>' } : e,
          ),
        },
      ],
      [
        'external image',
        {
          ...d,
          elements: [
            ...d.elements,
            {
              id: 'ext',
              type: 'image',
              x: 0,
              y: 0,
              w: 50,
              h: 50,
              source: { kind: 'url', url: 'https://evil.example/x.png' },
            },
          ],
        },
      ],
      ['script-like colour', { ...d, background: 'url(javascript:alert(1))' }],
      [
        'too many elements',
        {
          ...d,
          elements: [
            ...d.elements,
            ...Array.from({ length: 45 }, (_, i) => ({ ...text(d), id: `extra-${i}` })),
          ],
        },
      ],
      ['unknown fields are ignored but wrong types are not', { ...d, orientation: 'diagonal' }],
    ];
    for (const [name, design] of bad) {
      expect((await patch(design)).status, name).toBe(400);
    }
    // the stored design is untouched by all of that
    expect(((await a.get(`/api/templates/${tpl.id}`)).body as { version: number }).version).toBe(1);
  });

  it('refuses another institution’s images and non-custom designs', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    const asset = await b
      .post('/api/templates/assets')
      .set('Content-Type', 'image/png')
      .send(png());
    expect(asset.status).toBe(201);
    const tpl = await custom(a);
    const d = starter();
    const withForeign = {
      ...d,
      elements: [
        ...d.elements,
        {
          id: 'img-1',
          type: 'image',
          x: 10,
          y: 10,
          w: 40,
          h: 40,
          source: { kind: 'asset', assetId: asset.body.id },
        },
      ],
    };
    expect((await a.patch(`/api/templates/${tpl.id}`).send({ design: withForeign })).status).toBe(
      400,
    );
    const system = (await a.get('/api/templates')).body.data.find(
      (x: { institutionId: null | string }) => x.institutionId === null,
    );
    expect((await a.patch(`/api/templates/${system.id}`).send({ design: d })).status).toBe(403);
  });
});

describe('design images', () => {
  const upload = (a: ReturnType<typeof agent>, body: Buffer | string, type = 'image/png') =>
    a.post('/api/templates/assets').set('Content-Type', type).send(body);

  it('accepts real PNG/JPEG only, within the size limit, scoped to the institution', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    expect(
      (
        await upload(
          a,
          '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
          'image/svg+xml',
        )
      ).status,
    ).toBe(400);
    expect((await upload(a, '<html><script>1</script></html>', 'image/png')).status).toBe(400);
    expect((await upload(a, Buffer.alloc(400 * 1024, 1))).status).toBeGreaterThanOrEqual(400);
    const ok = await upload(a, png());
    expect(ok.status).toBe(201);
    const fetched = await a.get(`/api/templates/assets/${ok.body.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.headers['content-type']).toContain('image/png');
    expect((await b.get(`/api/templates/assets/${ok.body.id}`)).status).toBe(404);
  });

  it('only administrators can upload, and anonymous users cannot read', async () => {
    const issuer = await loginAs(app, t.issuerA.email);
    expect((await upload(issuer, png())).status).toBe(403);
    const asset = await upload(await loginAs(app, t.adminA.email), png());
    expect((await request(app).get(`/api/templates/assets/${asset.body.id}`)).status).toBe(401);
  });
});

describe('permissions', () => {
  it('issuers can use but not create, change or duplicate; other institutions cannot see it', async () => {
    const admin = await loginAs(app, t.adminA.email);
    const tpl = await custom(admin);
    const issuer = await loginAs(app, t.issuerA.email);
    expect((await issuer.get(`/api/templates/${tpl.id}`)).status).toBe(200);
    expect((await issuer.post('/api/templates/from-starter').send({ key: 'classic' })).status).toBe(
      403,
    );
    expect((await issuer.post(`/api/templates/${tpl.id}/duplicate`)).status).toBe(403);
    expect(
      (await issuer.patch(`/api/templates/${tpl.id}`).send({ design: tpl.design })).status,
    ).toBe(403);
    const other = await loginAs(app, t.adminB.email);
    expect((await other.get(`/api/templates/${tpl.id}`)).status).toBe(404);
    expect((await other.post(`/api/templates/${tpl.id}/duplicate`)).status).toBe(404);
  });

  it('duplicates, versions on every look change, and keeps the copy independent', async () => {
    const a = await loginAs(app, t.adminA.email);
    const tpl = await custom(a);
    const copy = (await a.post(`/api/templates/${tpl.id}/duplicate`)).body;
    expect(copy).toMatchObject({ layout: 'CUSTOM', version: 1 });
    expect(copy.id).not.toBe(tpl.id);
    expect(copy.name).toMatch(/^Copy of /);
    const d = tpl.design;
    const edited = {
      ...d,
      elements: d.elements.map((e) => (e.id === text(d).id ? { ...e, fontSize: 30 } : e)),
    };
    const saved = (await a.patch(`/api/templates/${tpl.id}`).send({ design: edited })).body;
    expect(saved.version).toBe(2);
    expect((await a.get(`/api/templates/${copy.id}`)).body.version).toBe(1);
    // renaming alone is not a change to how certificates look
    expect((await a.patch(`/api/templates/${tpl.id}`).send({ name: 'Renamed' })).body.version).toBe(
      2,
    );
  });
});

describe('PDF rendering', () => {
  const render = (design: CertificateDesign, over: { demo?: boolean; name?: string } = {}) =>
    renderCertificatePdf({
      code: 'CC-ABCD-EFGH-JKMN-PQRS',
      recipientName: over.name ?? 'Grace Hopper',
      title: 'Compiler Design',
      description: 'With honours',
      grade: 'First',
      issueDate: new Date('2026-06-30T00:00:00Z'),
      expiryDate: null,
      institution: {
        name: 'Northfield Institute',
        logo: null,
        logoMimeType: null,
        isDemo: over.demo,
      },
      template: { layout: 'CUSTOM', config: {}, design },
    });

  it.each(STARTER_TEMPLATES.map((s) => s.key))(
    '%s renders its page size, fields, ID and QR',
    async (key) => {
      const d = starter(key);
      const pdf = await render(d);
      const raw = pdf.toString('latin1');
      const [w, h] = d.orientation === 'landscape' ? [842, 595] : [595, 842];
      expect(raw).toMatch(new RegExp(`MediaBox \\[0 0 ${w}(\\.0+)? ${h}(\\.0+)?\\]`));
      const txt = pdfText(pdf);
      expect(txt).toContain('Grace Hopper');
      expect(txt).toContain('Compiler Design');
      expect(txt).toContain('CC-ABCD-EFGH-JKMN-PQRS');
      expect(txt).not.toContain('{{');
      expect(txt).not.toContain('SAMP');
    },
  );

  it('always labels Demo records, even when the design says nothing about it', async () => {
    const pdf = await render(starter(), { demo: true });
    expect(pdf.toString('latin1')).toContain('DEMO - UNVERIFIED TEST RECORD');
    expect(pdfText(pdf)).toContain('UNVERIFIED TEST RECORD');
    expect(pdfText(await render(starter()))).not.toContain('UNVERIFIED TEST RECORD');
  });

  it('refuses to render an unsafe or incomplete design', async () => {
    const d = starter();
    await expect(
      render({ ...d, elements: d.elements.filter((e) => e.type !== 'qr') }),
    ).rejects.toThrow();
  });
});

describe('issuance, snapshots and backward compatibility', () => {
  it('issues with a custom template; later edits never change that certificate or its PDF', async () => {
    const a = await loginAs(app, t.adminA.email);
    const tpl = await custom(a);
    const cert = await issueCertificate(a, { templateId: tpl.id });
    const row = await prisma.certificate.findUniqueOrThrow({
      where: { id: cert.id },
      include: { file: true },
    });
    expect(row.templateSnapshot).toMatchObject({ layout: 'CUSTOM', templateVersion: 1 });
    const fingerprint = row.fileHash;
    const bytes = Buffer.from(row.file!.content);
    expect(pdfText(bytes)).toContain(row.code);

    const d = tpl.design;
    const edited = {
      ...d,
      elements: d.elements.map((e) => (e.id === text(d).id ? { ...e, fontSize: 20 } : e)),
    };
    expect((await a.patch(`/api/templates/${tpl.id}`).send({ design: edited })).body.version).toBe(
      2,
    );

    const after = await prisma.certificate.findUniqueOrThrow({
      where: { id: cert.id },
      include: { file: true },
    });
    expect(after.fileHash).toBe(fingerprint);
    expect(Buffer.from(after.file!.content).equals(bytes)).toBe(true);
    expect(after.templateSnapshot).toMatchObject({ templateVersion: 1 });
    // a new certificate pins the new version
    const next = await issueCertificate(a, { templateId: tpl.id, title: 'Second' });
    const nextRow = await prisma.certificate.findUniqueOrThrow({ where: { id: next.id } });
    expect(nextRow.templateSnapshot).toMatchObject({ templateVersion: 2 });
  });

  it('renders pending documents from the pinned snapshot, and still handles older certificates', () => {
    const live = { layout: 'MODERN' as const, config: { a: 1 }, design: null };
    const snap = { layout: 'CUSTOM', config: {}, design: { version: 1 }, templateVersion: 3 };
    expect(renderSource(snap, live)).toMatchObject({ layout: 'CUSTOM', design: { version: 1 } });
    // certificates created before W17 have no snapshot: they use the live template as before
    expect(renderSource(null, live)).toEqual({ layout: 'MODERN', config: { a: 1 }, design: null });
  });

  it('keeps built-in templates working for existing and new certificates', async () => {
    const a = await loginAs(app, t.adminA.email);
    const cert = await issueCertificate(a);
    const row = await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } });
    expect(row.templateSnapshot).toMatchObject({
      layout: 'CUSTOM',
    });
    expect(row.fileHash).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe('sample values (W17.1)', () => {
  const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  };
  const withSamples = (d: CertificateDesign, samples: Record<string, string>) => ({
    ...d,
    samples,
  });

  it('validates and persists samples; the certificate ID is never sampled', async () => {
    const a = await loginAs(app, t.adminA.email);
    const tpl = await custom(a);
    const patch = (samples: unknown) =>
      a.patch(`/api/templates/${tpl.id}`).send({ design: { ...tpl.design, samples } });
    expect((await patch({ recipientName: '<b>x</b>' })).status).toBe(400);
    expect((await patch({ title: 'x'.repeat(121) })).status).toBe(400);
    expect((await patch({ recipientName: 'Ünïcode ✓' })).status).toBe(400); // not printable on the PDF
    const ok = await patch({ recipientName: 'Jordan Rivers', code: 'CC-FAKE-FAKE-FAKE-FAKE' });
    expect(ok.status, ok.text).toBe(200);
    const saved = (await a.get(`/api/templates/${tpl.id}`)).body as {
      design: CertificateDesign;
      version: number;
    };
    expect(saved.design.samples).toEqual({ recipientName: 'Jordan Rivers' });
    expect(saved.version).toBe(2);
  });

  it('shows samples in the sample PDF preview', async () => {
    const a = await loginAs(app, t.adminA.email);
    const tpl = await custom(a);
    await a.patch(`/api/templates/${tpl.id}`).send({
      design: withSamples(tpl.design, { recipientName: 'Jordan Rivers', grade: 'Honours' }),
    });
    const res = await a.get(`/api/templates/${tpl.id}/preview`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    const txt = pdfText(res.body as Buffer);
    expect(txt).toContain('Jordan Rivers');
    expect(txt).not.toContain('Alex Sample');
  });

  it('never lets samples override real recipient data when issuing', async () => {
    const a = await loginAs(app, t.adminA.email);
    const tpl = await custom(a);
    await a.patch(`/api/templates/${tpl.id}`).send({
      design: withSamples(tpl.design, {
        recipientName: 'Jordan Rivers',
        title: 'Fake Title',
        issueDate: '1 Jan 1999',
      }),
    });
    const cert = await issueCertificate(a, {
      templateId: tpl.id,
      recipient: { fullName: 'Grace Hopper', email: 'grace@example.com' },
      title: 'Real Course Title',
    });
    const row = await prisma.certificate.findUniqueOrThrow({
      where: { id: cert.id },
      include: { file: true },
    });
    const txt = pdfText(Buffer.from(row.file!.content));
    expect(txt).toContain('Grace Hopper');
    expect(txt).toContain('Real Course Title');
    expect(txt).not.toContain('Jordan Rivers');
    expect(txt).not.toContain('Fake Title');
    expect(txt).not.toContain('1 Jan 1999');
    // the pinned snapshot keeps the samples, but only previews ever read them
    expect(row.templateSnapshot).toMatchObject({ templateVersion: 2 });
  });

  it('renders overrides only when previewing, and keeps the Demo label and QR in both', async () => {
    const d = withSamples(starter(), { recipientName: 'Jordan Rivers' });
    const base = {
      code: 'CC-ABCD-EFGH-JKMN-PQRS',
      recipientName: 'Grace Hopper',
      title: 'Compiler Design',
      description: null,
      grade: null,
      issueDate: new Date('2026-06-30T00:00:00Z'),
      expiryDate: null,
      institution: { name: 'Northfield', logo: null, logoMimeType: null, isDemo: true },
      template: { layout: 'CUSTOM' as const, config: {}, design: d },
    };
    const real = await renderCertificatePdf(base);
    const preview = await renderCertificatePdf({ ...base, preview: true });
    expect(pdfText(real)).toContain('Grace Hopper');
    expect(pdfText(real)).not.toContain('Jordan Rivers');
    expect(pdfText(preview)).toContain('Jordan Rivers');
    for (const pdf of [real, preview]) {
      expect(pdf.toString('latin1')).toContain('DEMO - UNVERIFIED TEST RECORD');
      expect(pdfText(pdf)).toContain('CC-ABCD-EFGH-JKMN-PQRS');
    }
  });

  it('older saved designs without samples still load, render and validate', () => {
    const legacy = { ...starter() } as Partial<CertificateDesign>;
    delete legacy.samples;
    const parsed = designSchema.safeParse(legacy);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.samples).toEqual({});
  });
});

// ───────────────────────── W17.2: imported backgrounds, starters, safety rules ─────────────────────────
import jsQR from 'jsqr';
import { BLANK_TEMPLATES, STARTER_CATEGORIES, buildImportedDesign } from '@certichain/shared';
import { qrDataUrl, verifyUrl } from '../src/pdf/render';

const solid = (w: number, h: number) => {
  const p = new PNG({ width: w, height: h });
  p.data.fill(235);
  return PNG.sync.write(p);
};
const decodeQr = (dataUrl: string) => {
  const p = PNG.sync.read(Buffer.from(dataUrl.split(',')[1]!, 'base64'));
  return jsQR(new Uint8ClampedArray(p.data), p.width, p.height)?.data ?? null;
};
const uploadBg = (a: ReturnType<typeof agent>, body: Buffer | string, type = 'image/png') =>
  a.post('/api/templates/assets?kind=background').set('Content-Type', type).send(body);

describe('starter gallery', () => {
  it('has seven editable starters in categories, each valid, distinct and creatable', async () => {
    expect(STARTER_TEMPLATES).toHaveLength(7);
    expect(new Set(STARTER_TEMPLATES.map((s) => s.key)).size).toBe(7);
    for (const s of STARTER_TEMPLATES) expect(STARTER_CATEGORIES).toContain(s.category);
    expect(STARTER_TEMPLATES.map((s) => s.key)).toEqual(
      expect.arrayContaining(['royal-premium', 'tech-professional', 'academic-classic']),
    );
    const a = await loginAs(app, t.adminA.email);
    for (const s of [...STARTER_TEMPLATES, ...BLANK_TEMPLATES]) {
      const res = await a.post('/api/templates/from-starter').send({ key: s.key });
      expect(res.status, `${s.key}: ${res.text}`).toBe(201);
      expect(res.body.layout).toBe('CUSTOM');
    }
  });

  it('every starter and blank page keeps a readable QR code and certificate ID', async () => {
    for (const s of [...STARTER_TEMPLATES, ...BLANK_TEMPLATES]) {
      const d = s.build();
      for (const e of d.elements.filter((x) => x.type === 'qr')) {
        const url = verifyUrl('CC-ABCD-EFGH-JKMN-PQRS');
        expect(decodeQr(await qrDataUrl(url, e.color)), s.key).toBe(url);
      }
      const pdf = await renderCertificatePdf({
        code: 'CC-ABCD-EFGH-JKMN-PQRS',
        recipientName: 'Grace Hopper',
        title: 'Compiler Design',
        description: null,
        grade: null,
        issueDate: new Date('2026-06-30T00:00:00Z'),
        expiryDate: null,
        institution: { name: 'Northfield', logo: null, logoMimeType: null, isDemo: true },
        template: { layout: 'CUSTOM', config: {}, design: d },
      });
      expect(pdfText(pdf), s.key).toContain('CC-ABCD-EFGH-JKMN-PQRS');
      expect(pdf.toString('latin1'), s.key).toContain('DEMO - UNVERIFIED TEST RECORD');
    }
  });
});

describe('importing a certificate image', () => {
  it('stores real PNG/JPEG backgrounds only, with bounded decoded dimensions and size', async () => {
    const a = await loginAs(app, t.adminA.email);
    const ok = await uploadBg(a, solid(900, 636));
    expect(ok.status, ok.text).toBe(201);
    expect(ok.body).toMatchObject({ kind: 'BACKGROUND', width: 900, height: 636 });
    expect((await a.get(`/api/templates/assets/${ok.body.id}`)).body.length).toBe(
      solid(900, 636).length,
    );

    expect((await uploadBg(a, solid(100, 80))).status).toBe(400); // too small to print well
    const bomb = Buffer.from(solid(900, 636));
    bomb.writeUInt32BE(30000, 16); // declares 30000 x 636: refused from the header alone
    expect((await uploadBg(a, bomb)).status).toBe(400);
    const huge = Buffer.from(solid(900, 636));
    huge.writeUInt32BE(7000, 16);
    huge.writeUInt32BE(7000, 20); // 49 megapixels
    expect((await uploadBg(a, huge)).status).toBe(400);
    for (const bad of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
      '%PDF-1.7\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj',
      '<html><script>alert(1)</script></html>',
    ]) {
      expect((await uploadBg(a, bad)).status).toBe(400);
    }
    expect((await uploadBg(a, Buffer.alloc(7 * 1024 * 1024, 1))).status).toBeGreaterThanOrEqual(
      400,
    );
    // small design images keep their small limit
    const small = await a
      .post('/api/templates/assets')
      .set('Content-Type', 'image/png')
      .send(Buffer.concat([solid(900, 636), Buffer.alloc(400 * 1024)]));
    expect(small.status).toBe(400);
  });

  it('reads JPEG dimensions from the header', async () => {
    const { readImageInfo } = await import('../src/lib/imageSize');
    const jpeg = Buffer.from(
      'ffd8ffe000104a46494600010100000100010000ffc0001108031c04b0030122000211010311010000ffd9',
      'hex',
    );
    expect(readImageInfo(jpeg)).toEqual({ mime: 'image/jpeg', width: 1200, height: 796 });
  });

  it('builds a locked background design and detects the orientation from the image', async () => {
    const a = await loginAs(app, t.adminA.email);
    const land = await uploadBg(a, solid(900, 636));
    const port = await uploadBg(a, solid(636, 900));
    const l = await a
      .post('/api/templates/import-background')
      .send({ assetId: land.body.id, name: 'Landscape import' });
    const p = await a
      .post('/api/templates/import-background')
      .send({ assetId: port.body.id, fit: 'fill' });
    expect(l.status, l.text).toBe(201);
    expect(l.body.design.orientation).toBe('landscape');
    expect(p.body.design.orientation).toBe('portrait');
    const bg = l.body.design.elements[0];
    expect(bg).toMatchObject({
      type: 'image',
      locked: true,
      background: true,
      fit: 'cover',
      x: 0,
      y: 0,
      w: 842,
      h: 595,
    });
    expect(p.body.design.elements[0]).toMatchObject({ fit: 'fill', w: 595, h: 842 });
    // overlays: dynamic fields, ID on a readable backing, QR
    const els = l.body.design.elements as CertificateDesign['elements'];
    expect(els.some((e) => e.type === 'text' && e.text === '{{recipientName}}')).toBe(true);
    expect(els.some((e) => e.type === 'text' && e.text.includes('{{code}}') && e.plate)).toBe(true);
    expect(els.some((e) => e.type === 'qr')).toBe(true);
  });

  it('keeps the background after saving again and renders it into the PDF at full quality', async () => {
    const a = await loginAs(app, t.adminA.email);
    const png = solid(900, 636);
    const asset = (await uploadBg(a, png)).body;
    const tpl = (await a.post('/api/templates/import-background').send({ assetId: asset.id })).body;
    const moved = {
      ...tpl.design,
      elements: tpl.design.elements.map((e: DesignElement) =>
        e.type === 'image' ? { ...e, fit: 'cover', focusX: 0.2, focusY: 0.8 } : e,
      ),
    };
    expect((await a.patch(`/api/templates/${tpl.id}`).send({ design: moved })).status).toBe(200);
    const back = (await a.get(`/api/templates/${tpl.id}`)).body.design.elements[0];
    expect(back).toMatchObject({ focusX: 0.2, focusY: 0.8, locked: true, background: true });
    expect(back.source.assetId).toBe(asset.id);

    const cert = await issueCertificate(a, { templateId: tpl.id });
    const row = await prisma.certificate.findUniqueOrThrow({
      where: { id: cert.id },
      include: { file: true },
    });
    const pdf = Buffer.from(row.file!.content);
    expect(pdf.toString('latin1')).toMatch(/MediaBox \[0 0 842(\.0+)? 595(\.0+)?\]/);
    expect(pdf.toString('latin1').match(/\/Subtype \/Image/g)!.length).toBeGreaterThanOrEqual(2); // background + QR
    expect(pdf.length).toBeGreaterThan(png.length * 0.5); // the image itself is embedded, not a thumbnail
    expect(pdfText(pdf)).toContain(row.code);
    // the stored asset is byte-identical to what was uploaded
    const stored = await prisma.templateAsset.findUniqueOrThrow({ where: { id: asset.id } });
    expect(Buffer.from(stored.content).equals(png)).toBe(true);
  });

  it('isolates tenants and permissions', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    const issuer = await loginAs(app, t.issuerA.email);
    const asset = (await uploadBg(a, solid(900, 636))).body;
    expect((await uploadBg(issuer, solid(900, 636))).status).toBe(403);
    expect(
      (await b.post('/api/templates/import-background').send({ assetId: asset.id })).status,
    ).toBe(404);
    expect(
      (await issuer.post('/api/templates/import-background').send({ assetId: asset.id })).status,
    ).toBe(403);
    expect((await b.get(`/api/templates/assets/${asset.id}`)).status).toBe(404);
    // a small design image is not a background
    const img = (await a.post('/api/templates/assets').set('Content-Type', 'image/png').send(png()))
      .body;
    expect(
      (await a.post('/api/templates/import-background').send({ assetId: img.id })).status,
    ).toBe(404);
    // B cannot slip A's background into its own design
    const tplB = (await b.post('/api/templates/from-starter').send({ key: 'classic' })).body;
    const d = tplB.design as CertificateDesign;
    const stolen = {
      ...d,
      elements: [
        {
          id: 'bg-1',
          type: 'image',
          x: 0,
          y: 0,
          w: 842,
          h: 595,
          locked: true,
          background: true,
          source: { kind: 'asset', assetId: asset.id },
        },
        ...d.elements,
      ],
    };
    expect((await b.patch(`/api/templates/${tplB.id}`).send({ design: stolen })).status).toBe(400);
  });
});

describe('mandatory elements and readability', () => {
  const save = (a: ReturnType<typeof agent>, id: string, design: unknown) =>
    a.patch(`/api/templates/${id}`).send({ design });

  it('does not let anything cover the QR code or the certificate ID', async () => {
    const a = await loginAs(app, t.adminA.email);
    const tpl = await custom(a);
    const d = tpl.design;
    const qrEl = d.elements.find((e) => e.type === 'qr')!;
    const idEl = d.elements.find((e) => e.type === 'text' && e.text.includes('{{code}}'))!;
    const over = (target: { x: number; y: number }, extra: Record<string, unknown>) => ({
      ...d,
      elements: [
        ...d.elements,
        { id: 'cover-1', x: target.x, y: target.y, w: 60, h: 30, locked: false, ...extra },
      ],
    });
    const shape = {
      type: 'shape',
      shape: 'rect',
      fill: '#ffffff',
      stroke: null,
      strokeWidth: 1,
      radius: 0,
    };
    expect((await save(a, tpl.id, over(qrEl, shape))).status).toBe(400);
    expect(
      (await save(a, tpl.id, over(idEl, { type: 'text', text: 'hi', fontSize: 14 }))).status,
    ).toBe(400);
    expect(
      (await save(a, tpl.id, over(qrEl, { type: 'image', source: { kind: 'institutionLogo' } })))
        .status,
    ).toBe(400);
    // an outline-only frame, or the same element sent behind, is fine
    expect(
      (await save(a, tpl.id, over(qrEl, { ...shape, fill: null, stroke: '#000000' }))).status,
    ).toBe(200);
    const behind = {
      ...d,
      elements: [
        { id: 'cover-2', x: qrEl.x, y: qrEl.y, w: 60, h: 30, locked: false, ...shape },
        ...d.elements,
      ],
    };
    expect((await save(a, tpl.id, behind)).status).toBe(200);
  });

  it('requires a readable ID and a dark, scannable QR code', async () => {
    const a = await loginAs(app, t.adminA.email);
    const tpl = await custom(a);
    const d = tpl.design;
    const mapEl = (fn: (e: DesignElement) => DesignElement) => ({
      ...d,
      elements: d.elements.map(fn),
    });
    const lowId = mapEl((e) =>
      e.type === 'text' && e.text.includes('{{code}}') ? { ...e, color: '#fafafa' } : e,
    );
    const lightQr = mapEl((e) => (e.type === 'qr' ? { ...e, color: '#ffe066' } : e));
    expect((await save(a, tpl.id, lowId)).status).toBe(400);
    expect((await save(a, tpl.id, lightQr)).status).toBe(400);
    // on its own backing a light-coloured page still leaves the ID readable
    const dark = { ...d, background: '#0b1630' };
    expect((await save(a, tpl.id, dark)).status).toBe(400); // grey ID on navy
    const plated = {
      ...dark,
      elements: dark.elements.map((e: DesignElement) =>
        e.type === 'text' && e.text.includes('{{code}}') ? { ...e, plate: true } : e,
      ),
    };
    expect((await save(a, tpl.id, plated)).status).toBe(200);
  });

  it('requires a readable backing for the ID on an imported background', async () => {
    const a = await loginAs(app, t.adminA.email);
    const asset = (await uploadBg(a, solid(900, 636))).body;
    const d = buildImportedDesign({ assetId: asset.id, orientation: 'landscape', fit: 'cover' });
    const tpl = (await a.post('/api/templates/import-background').send({ assetId: asset.id })).body;
    const bare = {
      ...d,
      elements: d.elements.map((e) =>
        e.type === 'text' && e.text.includes('{{code}}') ? { ...e, plate: false } : e,
      ),
    };
    const res = await save(a, tpl.id, bare);
    expect(res.status).toBe(400);
    expect(res.text).toMatch(/Readable backing/);
  });

  it('still opens and renders designs saved before these rules existed', async () => {
    const d = starter();
    const legacy = {
      version: 1,
      orientation: 'landscape',
      background: '#ffffff',
      // a filled shape in front of the QR (invalid today), and none of the newer fields
      elements: [
        ...d.elements.map((e) => {
          const { ...rest } = e as Record<string, unknown>;
          delete rest.plate;
          delete rest.focusX;
          delete rest.focusY;
          delete rest.background;
          return rest;
        }),
        {
          id: 'late-1',
          type: 'shape',
          shape: 'rect',
          x: 722,
          y: 470,
          w: 40,
          h: 40,
          fill: '#eeeeee',
          locked: false,
        },
      ],
    };
    expect(designSchema.safeParse(legacy).success).toBe(false);
    const pdf = await renderCertificatePdf({
      code: 'CC-ABCD-EFGH-JKMN-PQRS',
      recipientName: 'Grace Hopper',
      title: 'Compiler Design',
      description: null,
      grade: null,
      issueDate: new Date('2026-06-30T00:00:00Z'),
      expiryDate: null,
      institution: { name: 'Northfield', logo: null, logoMimeType: null },
      template: { layout: 'CUSTOM', config: {}, design: legacy },
    });
    expect(pdfText(pdf)).toContain('Grace Hopper');
  });
});

describe('bulk issuance with designed templates (W17.2)', () => {
  const HEADER =
    'recipient_name,recipient_email,title,issue_date,description,grade,expiry_date,external_ref';

  async function bulk(a: ReturnType<typeof agent>, templateId: string, names: string[]) {
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const body = [
      HEADER,
      ...names.map(
        (n, i) => `${n},bulk${i}.${templateId.slice(0, 4)}@example.com,Bulk Course,${day},,,,`,
      ),
    ].join('\n');
    const v = await a
      .post('/api/batches/validate')
      .field('templateId', templateId)
      .attach('file', Buffer.from(body), 'batch.csv');
    expect(v.status, v.text).toBe(201);
    const c = await a.post(`/api/batches/${v.body.batch.id}/confirm`).send({});
    expect(c.status, c.text).toBeLessThan(300);
    return v.body.batch.id as string;
  }

  it('renders every certificate from the template as it was when the batch was confirmed', async () => {
    const a = await loginAs(app, t.adminA.email);
    const asset = (await uploadBg(a, solid(900, 636))).body;
    const importedTpl = (
      await a.post('/api/templates/import-background').send({ assetId: asset.id })
    ).body;
    const starterTpl = await custom(a, 'royal-premium');
    for (const tpl of [importedTpl, starterTpl]) {
      const batchId = await bulk(a, tpl.id, ['Ada Lovelace', 'Grace Hopper']);
      // editing the template after the batch was confirmed must not change what gets printed
      const d = tpl.design as CertificateDesign;
      await a.patch(`/api/templates/${tpl.id}`).send({
        design: {
          ...d,
          elements: d.elements.map((e) =>
            e.type === 'text' && e.text === '{{recipientName}}' ? { ...e, fontSize: 18 } : e,
          ),
        },
      });
      await generatePendingDocuments();
      const rows = await prisma.certificate.findMany({
        where: { batchId },
        include: { file: true },
        orderBy: { batchRowNumber: 'asc' },
      });
      expect(rows).toHaveLength(2);
      for (const [i, row] of rows.entries()) {
        expect(row.templateSnapshot).toMatchObject({ layout: 'CUSTOM', templateVersion: 1 });
        const pdf = Buffer.from(row.file!.content);
        expect(pdfText(pdf)).toContain(['Ada Lovelace', 'Grace Hopper'][i]!);
        expect(pdfText(pdf)).toContain(row.code);
        expect(pdf.toString('latin1')).toMatch(/MediaBox \[0 0 842(\.0+)? 595(\.0+)?\]/);
        if (tpl === importedTpl) {
          expect(pdf.toString('latin1').match(/\/Subtype \/Image/g)!.length).toBeGreaterThanOrEqual(
            2,
          );
        }
      }
    }
  });
});

// ───────────────────────── W17.3: premium built-in templates ─────────────────────────
import { readFileSync } from 'node:fs';
import { fittedFontSize } from '@certichain/shared';
import { ensureSystemTemplates, SYSTEM_TEMPLATES } from '../src/db/systemTemplates';

const LONG = {
  recipientName: 'Alexandria Montgomery-Fitzgerald',
  title: 'Advanced Diploma in Applied Cryptography and Distributed Systems',
  description:
    'Awarded for completing 240 hours of coursework and the capstone project with distinction.',
};
const renderStarter = (d: CertificateDesign, data: typeof LONG | null = LONG, demo = false) =>
  renderCertificatePdf({
    code: 'CC-7K3M-9PQ4-HX2R-WN8T',
    recipientName: data?.recipientName ?? 'Ada Lovelace',
    title: data?.title ?? 'Data Science',
    description: data?.description ?? null,
    grade: data ? 'Distinction' : null,
    issueDate: new Date('2026-06-30T00:00:00Z'),
    expiryDate: null,
    institution: {
      name: 'Northfield Institute of Technology',
      logo: null,
      logoMimeType: null,
      isDemo: demo,
    },
    template: { layout: 'CUSTOM', config: {}, design: d },
  });

describe('built-in default templates', () => {
  it('are six designer templates every institution sees, and read-only', async () => {
    expect(SYSTEM_TEMPLATES.map((s) => s.name)).toEqual([
      'Classic',
      'Modern',
      'Minimal',
      'Royal Premium',
      'Modern Corporate',
      'Academic Classic',
    ]);
    const a = await loginAs(app, t.adminA.email);
    const list = (await a.get('/api/templates')).body.data as {
      id: string;
      name: string;
      layout: string;
      isSystem: boolean;
      isDefault: boolean;
      design: CertificateDesign | null;
    }[];
    const system = list.filter((x) => x.isSystem);
    expect(system).toHaveLength(6);
    for (const s of system) {
      expect(s.layout).toBe('CUSTOM');
      expect(designSchema.safeParse(s.design).success, s.name).toBe(true);
      expect((await a.patch(`/api/templates/${s.id}`).send({ name: 'Hacked' })).status).toBe(403);
    }
    expect(system.filter((x) => x.isDefault).map((x) => x.name)).toEqual(['Modern']);
    // "Customize a copy" is an ordinary editable template owned by the institution
    const copy = (await a.post(`/api/templates/${system[0]!.id}/duplicate`)).body;
    expect(copy).toMatchObject({ layout: 'CUSTOM', isSystem: false, version: 1 });
    expect((await a.patch(`/api/templates/${copy.id}`).send({ name: 'Mine' })).status).toBe(200);
  });

  it('issue single and bulk certificates, with Demo labels, for every built-in', async () => {
    const a = await loginAs(app, t.adminA.email);
    for (const s of SYSTEM_TEMPLATES) {
      const cert = await issueCertificate(a, { templateId: s.id, title: `Course for ${s.name}` });
      const row = await prisma.certificate.findUniqueOrThrow({
        where: { id: cert.id },
        include: { file: true },
      });
      expect(row.templateSnapshot, s.name).toMatchObject({ layout: 'CUSTOM' });
      const txt = pdfText(Buffer.from(row.file!.content));
      expect(txt, s.name).toContain(row.code);
      expect(txt, s.name).toContain('Grace Hopper');
    }
    await reclassifyForTest(t.instA.id, { isDemo: true });
    for (const s of SYSTEM_TEMPLATES) {
      const pdf = await renderStarter(s.design as unknown as CertificateDesign, LONG, true);
      expect(pdf.toString('latin1'), s.name).toContain('DEMO - UNVERIFIED TEST RECORD');
    }
  });

  it('syncing is idempotent, and a changed design becomes a new version', async () => {
    const id = SYSTEM_TEMPLATES[0]!.id;
    const before = await prisma.template.findUniqueOrThrow({ where: { id } });
    await ensureSystemTemplates(prisma);
    await ensureSystemTemplates(prisma);
    const same = await prisma.template.findUniqueOrThrow({ where: { id } });
    expect(same.version).toBe(before.version);
    await prisma.template.update({
      where: { id },
      data: { design: { ...(before.design as object), background: '#000000' } },
    });
    await ensureSystemTemplates(prisma);
    const after = await prisma.template.findUniqueOrThrow({ where: { id } });
    expect(after.version).toBe(before.version + 1);
    expect((after.design as { background: string }).background).not.toBe('#000000');
  });

  it('pins existing certificates to their current template before the built-ins change', async () => {
    const a = await loginAs(app, t.adminA.email);
    const cert = await issueCertificate(a);
    // an older certificate: no snapshot, built on a legacy layout
    await prisma.template.update({
      where: { id: SYSTEM_TEMPLATES[0]!.id },
      data: {
        layout: 'CLASSIC',
        design: undefined,
        config: { primaryColor: '#0f1b3d', accentColor: '#b08d57', signatories: [] },
      },
    });
    const old = await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } });
    await prisma.certificate.update({
      where: { id: cert.id },
      data: { templateId: SYSTEM_TEMPLATES[0]!.id, templateSnapshot: Prisma.DbNull },
    });
    const sql = readFileSync(
      new URL(
        '../prisma/migrations/20261210090000_freeze_template_history/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    await prisma.$executeRawUnsafe(sql);
    const pinned = await prisma.certificate.findUniqueOrThrow({ where: { id: cert.id } });
    expect(pinned.templateSnapshot).toMatchObject({
      layout: 'CLASSIC',
      config: { accentColor: '#b08d57' },
    });
    // certificates that already had a snapshot are untouched
    const fresh = await issueCertificate(a, { title: 'Fresh' });
    const snap = (await prisma.certificate.findUniqueOrThrow({ where: { id: fresh.id } }))
      .templateSnapshot;
    await prisma.$executeRawUnsafe(sql);
    expect(
      (await prisma.certificate.findUniqueOrThrow({ where: { id: fresh.id } })).templateSnapshot,
    ).toEqual(snap);
    // and the legacy layout still renders for the pinned certificate
    expect(old.templateId).toBeDefined();
    const legacyPdf = await renderCertificatePdf({
      code: 'CC-ABCD-EFGH-JKMN-PQRS',
      recipientName: 'Grace Hopper',
      title: 'Compiler Design',
      description: null,
      grade: null,
      issueDate: new Date('2026-06-30T00:00:00Z'),
      expiryDate: null,
      institution: { name: 'Northfield', logo: null, logoMimeType: null },
      template: renderSource(pinned.templateSnapshot, {
        layout: 'MODERN',
        config: {},
        design: null,
      }),
    });
    expect(legacyPdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('design quality', () => {
  const all = [...STARTER_TEMPLATES, ...BLANK_TEMPLATES];

  it('prints long names and titles in full: nothing clipped, nothing hyphenated', async () => {
    for (const s of STARTER_TEMPLATES) {
      const pdf = await renderStarter(s.build());
      const txt = pdfText(pdf);
      expect(txt, s.key).toContain('Alexandria Montgomery-Fitzgerald'); // one line, not cut
      expect(txt, s.key).toContain('Cryptography');
      expect(txt, s.key).toContain('Systems');
      expect(txt, s.key).not.toMatch(/Distrib-|Crypto-|Mont-/);
      expect(txt, s.key).not.toContain('…');
    }
  });

  it('renders short data too, without leftover field markers', async () => {
    for (const s of STARTER_TEMPLATES) {
      const txt = pdfText(await renderStarter(s.build(), null));
      expect(txt, s.key).toContain('Ada Lovelace');
      expect(txt, s.key).not.toContain('{{');
    }
  });

  it('every text box is tall enough for its text, and names and titles shrink to fit', () => {
    for (const s of all) {
      for (const e of s.build().elements) {
        if (e.type !== 'text') continue;
        expect(e.h, `${s.key}: ${e.text}`).toBeGreaterThanOrEqual(e.fontSize * e.lineHeight);
        if (/^\{\{(recipientName|title)\}\}$/.test(e.text)) {
          expect(e.shrink, `${s.key}: ${e.text}`).toBe(true);
        }
      }
    }
  });

  it('fits text: unchanged when it fits, smaller (never below about half) when it does not', () => {
    const el = {
      fontFamily: 'Times' as const,
      bold: false,
      fontSize: 40,
      letterSpacing: 0,
      lineHeight: 1.2,
      w: 300,
      h: 49,
      shrink: true,
    };
    expect(fittedFontSize(el, 'Ada')).toBe(40);
    const long = fittedFontSize(el, 'Alexandria Montgomery-Fitzgerald');
    expect(long).toBeLessThan(40);
    expect(long).toBeGreaterThanOrEqual(22);
    expect(fittedFontSize({ ...el, shrink: false }, 'Alexandria Montgomery-Fitzgerald')).toBe(40);
    expect(fittedFontSize(el, 'x'.repeat(500))).toBe(22);
  });

  it('has seven visually distinct designs: different layouts, not recoloured copies', () => {
    const sig = (s: (typeof all)[number]) =>
      new Set(
        s
          .build()
          .elements.map(
            (e) =>
              `${e.type}:${Math.round(e.x / 8)}:${Math.round(e.y / 8)}:${Math.round(e.w / 8)}:${Math.round(e.h / 8)}`,
          ),
      );
    const used = STARTER_TEMPLATES;
    for (const [i, a] of used.entries()) {
      for (const b of used.slice(i + 1)) {
        const A = sig(a);
        const B = sig(b);
        const shared = [...A].filter((x) => B.has(x)).length;
        expect(shared / Math.min(A.size, B.size), `${a.key} vs ${b.key}`).toBeLessThan(0.45);
      }
    }
    expect(new Set(used.map((s) => s.build().background)).size).toBeGreaterThanOrEqual(5);
    expect(used.filter((s) => s.build().orientation === 'portrait')).toHaveLength(2);
  });
});
