import { flushEmailTasks } from '../src/modules/auth/email.service';
import { id as keccakUtf8 } from 'ethers';
import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp, type AppOptions } from '../src/app';
import { chainConfigFromEnv, createChainClient } from '../src/blockchain/client';
import { prisma } from '../src/db/prisma';
import { ensureSystemTemplates, SYSTEM_TEMPLATES } from '../src/db/systemTemplates';
import type { InstitutionStatus, Role, UserStatus } from '../src/generated/prisma/enums';
import { hashPassword } from '../src/lib/security';

export { prisma };
export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'correct-horse-battery';

export const makeApp = (options?: AppOptions) => createApp(options);

/** Removes all rows from every application table (migrations table is kept). */
export async function resetDb() {
  await flushEmailTasks(); // background email work must not race the TRUNCATE
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  await ensureSystemTemplates(prisma);
}

/**
 * Fixtures only: turns an existing institution into, or out of, a demo one. The database forbids
 * this (identity guard), so the guard is switched off inside the same transaction.
 */
export async function reclassifyForTest(
  id: string,
  data: { isDemo: boolean; status?: InstitutionStatus },
) {
  await prisma.$transaction([
    prisma.$executeRawUnsafe(
      'ALTER TABLE institutions DISABLE TRIGGER institutions_identity_guard',
    ),
    prisma.institution.update({ where: { id }, data }),
    prisma.$executeRawUnsafe('ALTER TABLE institutions ENABLE TRIGGER institutions_identity_guard'),
  ]);
}

/** Marks every administrator of an institution as having proved their email address. */
export async function verifyAdminEmail(institutionId: string) {
  await prisma.user.updateMany({
    where: { institutionId, role: 'INSTITUTION_ADMIN' },
    data: { emailVerifiedAt: new Date() },
  });
}

export const EVIDENCE = {
  method: 'ACCREDITATION_REGISTER',
  note: 'Found the institution in the national register and matched its domain.',
  reference: 'REG-12345',
} as const;

/** What a platform admin sends to approve: the identity they reviewed and how they checked it. */
export async function approvalBody(institutionId: string) {
  const i = await prisma.institution.findUniqueOrThrow({ where: { id: institutionId } });
  return {
    status: 'APPROVED',
    evidence: EVIDENCE,
    reviewed: { name: i.name, contactEmail: i.contactEmail, website: i.website },
  };
}

let passwordHash: Promise<string> | undefined;
const defaultHash = () => (passwordHash ??= hashPassword(PASSWORD));

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export async function createInstitution(
  overrides: { name?: string; status?: InstitutionStatus; isDemo?: boolean } = {},
) {
  const id = randomUUID();
  const name = overrides.name ?? `Institution ${unique()}`;
  return prisma.institution.create({
    data: {
      id,
      name,
      slug: `inst-${unique()}`,
      contactEmail: `contact-${unique()}@example.com`,
      isDemo: overrides.isDemo ?? false,
      status: overrides.status ?? 'APPROVED',
      approvedAt: overrides.status === 'APPROVED' || !overrides.status ? new Date() : null,
      onchainIssuerId: keccakUtf8(id),
    },
  });
}

export async function createUser(opts: {
  role: Role;
  institutionId?: string | null;
  email?: string;
  name?: string;
  status?: UserStatus;
}) {
  return prisma.user.create({
    data: {
      role: opts.role,
      institutionId: opts.institutionId ?? null,
      email: opts.email ?? `user-${unique()}@example.com`,
      name: opts.name ?? `User ${unique()}`,
      status: opts.status ?? 'ACTIVE',
      passwordHash: await defaultHash(),
    },
  });
}

/** A supertest agent that keeps cookies and sends the allowed Origin header. */
export function agent(app: Express) {
  return request.agent(app).set('Origin', ORIGIN);
}

export async function loginAs(app: Express, email: string, password = PASSWORD) {
  const a = agent(app);
  const res = await a.post('/api/auth/login').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${res.text}`);
  return a;
}

/** Standard fixture: two approved institutions, each with an admin and an issuer, plus a platform admin. */
export async function seedTenants() {
  const instA = await createInstitution({ name: 'Alpha University' });
  const instB = await createInstitution({ name: 'Beta College' });
  const adminA = await createUser({
    role: 'INSTITUTION_ADMIN',
    institutionId: instA.id,
    name: 'Alice Admin',
  });
  const issuerA = await createUser({ role: 'ISSUER', institutionId: instA.id, name: 'Ian Issuer' });
  const adminB = await createUser({
    role: 'INSTITUTION_ADMIN',
    institutionId: instB.id,
    name: 'Bob Admin',
  });
  const issuerB = await createUser({ role: 'ISSUER', institutionId: instB.id, name: 'Bea Issuer' });
  const platformAdmin = await createUser({ role: 'PLATFORM_ADMIN', name: 'Pat Platform' });
  return { instA, instB, adminA, issuerA, adminB, issuerB, platformAdmin };
}

export function sessionCookie(res: request.Response): string | undefined {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return raw?.find((c) => c.startsWith('cc_session='));
}

export { SYSTEM_TEMPLATES };
export const MODERN_TEMPLATE_ID = SYSTEM_TEMPLATES.find((t) => t.key === 'modern')!.id;

/** A client for the local test chain (fast polling so confirmations are quick). */
export function chainClient(
  overrides: Partial<NonNullable<ReturnType<typeof chainConfigFromEnv>>> = {},
) {
  const config = chainConfigFromEnv();
  if (!config) throw new Error('Chain env is not configured for tests');
  return createChainClient({ ...config, pollingIntervalMs: 50, ...overrides });
}

export const isoDate = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

export const certificateInput = (overrides: Record<string, unknown> = {}) => ({
  recipient: { fullName: 'Grace Hopper', email: 'grace@example.com' },
  title: 'Advanced Compiler Design',
  issueDate: isoDate(-1),
  ...overrides,
});

/** Issues a certificate through the API and returns the response body. */
export async function issueCertificate(
  a: ReturnType<typeof agent>,
  overrides: Record<string, unknown> = {},
) {
  const res = await a.post('/api/certificates').send(certificateInput(overrides));
  if (res.status !== 201) throw new Error(`issue failed: ${res.status} ${res.text}`);
  return res.body;
}
