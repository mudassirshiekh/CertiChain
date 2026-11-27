import { CSV_COLUMNS } from '@certichain/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { generatePendingDocuments } from '../src/worker/documents';
import {
  createInstitution,
  createUser,
  isoDate,
  issueCertificate,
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

const HEADER =
  'recipient_name,recipient_email,title,issue_date,description,grade,expiry_date,external_ref';
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');
const row = (
  name: string,
  email: string,
  title = 'Data Science',
  date = isoDate(-1),
  extra = ',,,,',
) => `${name},${email},${title},${date}${extra.startsWith(',') ? extra : `,${extra}`}`;

type Agent = Awaited<ReturnType<typeof loginAs>>;
const upload = (a: Agent, body: string, name = 'batch.csv') =>
  a.post('/api/batches/validate').attach('file', Buffer.from(body), name);

describe('POST /api/batches/validate', () => {
  it('validates every row and reports clear row-level errors', async () => {
    const a = await loginAs(app, t.adminA.email);
    await issueCertificate(a, {
      recipient: { fullName: 'Existing Person', email: 'existing@example.com' },
      title: 'Data Science',
      issueDate: isoDate(-1),
    });
    await a.post('/api/recipients').send({ fullName: 'Known Person', email: 'known@example.com' });

    const res = await upload(
      a,
      csv(
        row('Ada Lovelace', 'ada@example.com', 'Data Science', isoDate(-1), ',,A,,STU-1'), // 2 ok
        row('Alan Turing', 'not-an-email'), // 3 bad email
        row('Grace Hopper', 'grace@example.com', 'Data Science', isoDate(5)), // 4 future date
        row('Ada Lovelace', 'ADA@example.com'), // 5 duplicate of row 2
        row('Ada Byron', 'ada@example.com', 'Statistics'), // 6 same email, different name
        row('Existing Person', 'existing@example.com'), // 7 already issued
        row('Someone Else', 'known@example.com', 'Statistics'), // 8 email belongs to another name
        row('Katherine Johnson', 'kj@example.com', 'Orbital Mechanics', '2026-13-01'), // 9 bad date
        row('Mary Jackson', 'mary@example.com', 'Aerospace', isoDate(-1), `,,,${isoDate(-3)},`), // 10 expiry < issue
        row('Dorothy Vaughan', 'dorothy@example.com', 'FORTRAN'), // 11 ok
      ),
    );
    expect(res.status).toBe(201);
    expect(res.body.batch).toMatchObject({
      status: 'VALIDATED',
      totalRows: 10,
      invalidCount: 8,
      validRows: 2,
    });
    const byRow = Object.fromEntries(
      res.body.errors.map((e: { row: number; field?: string; message: string }) => [e.row, e]),
    );
    expect(Object.keys(byRow).map(Number)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    expect(byRow[3]).toMatchObject({ field: 'recipient_email' });
    expect(byRow[4]).toMatchObject({
      field: 'issue_date',
      message: 'Issue date cannot be in the future',
    });
    expect(byRow[5].message).toBe('Duplicate of row 2 (same recipient, title and issue date)');
    expect(byRow[6].message).toContain('different name on row 2');
    expect(byRow[7].message).toMatch(/^Already issued as CC-/);
    expect(byRow[8].message).toBe('This email belongs to existing recipient "Known Person"');
    expect(byRow[9]).toMatchObject({ field: 'issue_date' });
    expect(byRow[10]).toMatchObject({ field: 'expiry_date' });
    expect(res.body.preview.map((r: { row: number }) => r.row)).toEqual([2, 11]);
    expect(res.body.preview[0]).toMatchObject({
      email: 'ada@example.com',
      grade: 'A',
      externalRef: 'STU-1',
    });
    expect(await prisma.auditLog.count({ where: { action: 'BATCH_VALIDATED' } })).toBe(1);
    expect(await prisma.certificate.count()).toBe(1); // validation never creates certificates
  });

  it('accepts flexible headers, a BOM and ignores unknown columns with a warning', async () => {
    const a = await loginAs(app, t.adminA.email);
    const body =
      '﻿Recipient Name,Recipient-Email,Title,Issue Date,Notes\nAda Lovelace,ada@example.com,Math,' +
      `${isoDate(-1)},hello\n`;
    const res = await upload(a, body);
    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual(['Ignored unknown column(s): notes']);
  });

  it('rejects unusable files', async () => {
    const a = await loginAs(app, t.adminA.email);
    const cases: [string, string, number, string][] = [
      ['recipient_name,title\nAda,Math', 'a.csv', 400, 'MISSING_COLUMNS'],
      [HEADER, 'a.csv', 400, 'EMPTY_FILE'],
      [csv(row('Ada Lovelace', 'ada@example.com')), 'a.xlsx', 400, 'INVALID_FILE_TYPE'],
      [`${HEADER}\n"unterminated,quote`, 'a.csv', 400, 'INVALID_CSV'],
      [`${HEADER}\na,b`, 'a.csv', 400, 'INVALID_CSV'], // wrong column count
      [csv(row('A', 'bad')), 'a.csv', 400, 'NO_VALID_ROWS'],
    ];
    for (const [body, name, status, code] of cases) {
      const res = await upload(a, body, name);
      expect(res.status, code).toBe(status);
      expect(res.body.error.code).toBe(code);
    }
    const none = await a.post('/api/batches/validate').field('templateId', '');
    expect(none.body.error.code).toBe('FILE_REQUIRED');
    expect(await prisma.issuanceBatch.count()).toBe(0);
  });

  it('enforces row and size limits', async () => {
    const a = await loginAs(app, t.adminA.email);
    const many = csv(
      ...Array.from({ length: 1001 }, (_, i) => row(`Person ${i}`, `p${i}@example.com`)),
    );
    const tooMany = await upload(a, many);
    expect(tooMany.body.error.code).toBe('TOO_MANY_ROWS');

    const huge = `${HEADER}\n${'x'.repeat(2 * 1024 * 1024 + 10)}`;
    const tooBig = await upload(a, huge);
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.code).toBe('FILE_TOO_LARGE');
  });

  it('requires an approved institution and an institution role', async () => {
    const pending = await createInstitution({ status: 'PENDING' });
    const admin = await createUser({ role: 'INSTITUTION_ADMIN', institutionId: pending.id });
    const res = await upload(
      await loginAs(app, admin.email),
      csv(row('Ada Lovelace', 'ada@example.com')),
    );
    expect(res.status).toBe(403);
    expect((await upload(await loginAs(app, t.platformAdmin.email), csv())).status).toBe(403);
  });

  it('serves a CSV template with the expected columns', async () => {
    const res = await (await loginAs(app, t.issuerA.email)).get('/api/batches/template.csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text.split('\n')[0]).toBe(CSV_COLUMNS.join(','));
  });
});

describe('POST /api/batches/:id/confirm', () => {
  async function validated(
    a: Agent,
    body = csv(
      row('Ada Lovelace', 'ada@example.com'),
      row('Alan Turing', 'alan@example.com'),
      row('Bad', 'x'),
    ),
  ) {
    const res = await upload(a, body);
    expect(res.status).toBe(201);
    return res.body.batch.id as string;
  }

  it('requires explicit consent to skip invalid rows, then creates all valid certificates atomically', async () => {
    const a = await loginAs(app, t.issuerA.email);
    await a.post('/api/recipients').send({ fullName: 'Ada Lovelace', email: 'ada@example.com' });
    const id = await validated(a);

    const blocked = await a.post(`/api/batches/${id}/confirm`).send({});
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('BATCH_HAS_ERRORS');

    const res = await a.post(`/api/batches/${id}/confirm`).send({ skipInvalid: true });
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({
      status: 'PROCESSING',
      certificates: { PENDING: 2 },
      invalidCount: 1,
    });

    const certs = await prisma.certificate.findMany({
      where: { batchId: id },
      orderBy: { batchRowNumber: 'asc' },
    });
    expect(certs.map((c) => [c.batchRowNumber, c.recipientName, c.status])).toEqual([
      [2, 'Ada Lovelace', 'PENDING'],
      [3, 'Alan Turing', 'PENDING'],
    ]);
    expect(certs.every((c) => c.dataHash && !c.fileHash && c.issuedById === t.issuerA.id)).toBe(
      true,
    );
    expect(await prisma.recipient.count({ where: { institutionId: t.instA.id } })).toBe(2); // Ada reused
    const batch = await prisma.issuanceBatch.findUniqueOrThrow({ where: { id } });
    expect(batch.rows).toBeNull(); // staged personal data removed once certificates exist
    expect(await prisma.auditLog.count({ where: { action: 'BATCH_CONFIRMED' } })).toBe(1);
  });

  it('cannot be confirmed twice, even concurrently', async () => {
    const a = await loginAs(app, t.adminA.email);
    const id = await validated(a, csv(row('Ada Lovelace', 'ada@example.com')));
    const results = await Promise.all(
      [1, 2].map(() => a.post(`/api/batches/${id}/confirm`).send({})),
    );
    expect(results.map((r) => r.status).sort()).toEqual([202, 409]);
    expect(await prisma.certificate.count({ where: { batchId: id } })).toBe(1);
  });

  it('rolls back entirely if any row became a duplicate after validation', async () => {
    const a = await loginAs(app, t.adminA.email);
    const id = await validated(
      a,
      csv(row('Ada Lovelace', 'ada@example.com'), row('Alan Turing', 'alan@example.com')),
    );
    await issueCertificate(a, {
      recipient: { fullName: 'Alan Turing', email: 'alan@example.com' },
      title: 'Data Science',
      issueDate: isoDate(-1),
    });
    const res = await a.post(`/api/batches/${id}/confirm`).send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_CERTIFICATE');
    expect(await prisma.certificate.count({ where: { batchId: id } })).toBe(0);
    expect((await prisma.issuanceBatch.findUniqueOrThrow({ where: { id } })).status).toBe(
      'VALIDATED',
    );
  });

  it('expires stale validations and is tenant-isolated', async () => {
    const a = await loginAs(app, t.adminA.email);
    const b = await loginAs(app, t.adminB.email);
    const id = await validated(a, csv(row('Ada Lovelace', 'ada@example.com')));

    expect((await b.post(`/api/batches/${id}/confirm`).send({})).status).toBe(404);
    expect((await b.get(`/api/batches/${id}`)).status).toBe(404);
    expect((await b.get('/api/batches')).body.total).toBe(0);

    await prisma.issuanceBatch.update({
      where: { id },
      data: { createdAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    const res = await a.post(`/api/batches/${id}/confirm`).send({});
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('BATCH_EXPIRED');
  });
});

describe('bulk document generation', () => {
  it('renders PDFs in chunks and queues one anchoring job per chunk', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await upload(
      a,
      csv(
        row('Ada Lovelace', 'ada@example.com'),
        row('Alan Turing', 'alan@example.com'),
        row('Grace Hopper', 'grace@example.com'),
      ),
    );
    const id = res.body.batch.id;
    await a.post(`/api/batches/${id}/confirm`).send({});

    // PDF not available until generated
    const first = await prisma.certificate.findFirstOrThrow({ where: { batchId: id } });
    expect((await a.get(`/api/certificates/${first.id}/pdf`)).body.error.code).toBe(
      'PDF_NOT_READY',
    );

    expect(await generatePendingDocuments(2)).toBe(2);
    expect(await generatePendingDocuments(2)).toBe(1);
    expect(await generatePendingDocuments(2)).toBe(0);

    const certs = await prisma.certificate.findMany({
      where: { batchId: id },
      include: { file: true },
    });
    expect(certs.every((c) => c.fileHash && c.file && c.status === 'PENDING')).toBe(true);
    const jobs = await prisma.blockchainJob.findMany({
      where: { type: 'ISSUE_BATCH' },
      orderBy: { createdAt: 'asc' },
    });
    expect(jobs.map((j) => j.certificateIds.length)).toEqual([2, 1]);
    expect((await a.get(`/api/certificates/${first.id}/pdf`)).status).toBe(200);
    expect((await a.get(`/api/batches/${id}`)).body).toMatchObject({
      status: 'PROCESSING',
      certificates: { PENDING: 3 },
    });
  });

  it('skips certificates revoked before their PDF was generated', async () => {
    const a = await loginAs(app, t.adminA.email);
    const res = await upload(
      a,
      csv(row('Ada Lovelace', 'ada@example.com'), row('Alan Turing', 'alan@example.com')),
    );
    await a.post(`/api/batches/${res.body.batch.id}/confirm`).send({});
    const [ada] = await prisma.certificate.findMany({ where: { recipientName: 'Ada Lovelace' } });
    await a.post(`/api/certificates/${ada!.id}/revoke`).send({ reason: 'Withdrawn before issue' });

    await generatePendingDocuments();
    const job = await prisma.blockchainJob.findFirstOrThrow({ where: { type: 'ISSUE_BATCH' } });
    expect(job.certificateIds).not.toContain(ada!.id);
    const pdf = await a.get(`/api/certificates/${ada!.id}/pdf`);
    expect(pdf.status).toBe(410);
    expect(pdf.body.error.code).toBe('PDF_UNAVAILABLE');
  });
});
