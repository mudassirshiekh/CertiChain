/**
 * Idempotent seed. Safe to run any number of times.
 *
 *  1. Built-in certificate templates: always (kept in sync with code).
 *  2. Platform admin: when SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD are set.
 *     An existing admin's password is never changed unless SEED_ADMIN_RESET_PASSWORD=true.
 *  3. Demo institution + users: only when SEED_DEMO=true, never in production.
 *
 * No credentials are hard-coded; all passwords come from environment variables.
 */
import { emailSchema, passwordSchema } from '@certichain/shared';
import { id as keccakUtf8 } from 'ethers';
import { env } from '../src/config/env';
import { prisma } from '../src/db/prisma';
import { ensureSystemTemplates } from '../src/db/systemTemplates';
import type { Role } from '../src/generated/prisma/enums';
import { hashPassword } from '../src/lib/security';

const log = (msg: string) => console.log(`[seed] ${msg}`);

const DEMO_INSTITUTION_ID = '00000000-0000-4000-8000-0000000000d1';

async function seedTemplates() {
  const count = await ensureSystemTemplates(prisma);
  log(`templates: ${count} built-in templates in sync`);
}

async function ensureUser(opts: {
  email: string;
  password: string;
  name: string;
  role: Role;
  institutionId: string | null;
  resetPassword?: boolean;
}) {
  const email = emailSchema.parse(opts.email);
  const password = passwordSchema.parse(opts.password);
  const existing = await prisma.user.findUnique({ where: { email } });

  if (existing) {
    if (existing.role !== opts.role || existing.institutionId !== opts.institutionId) {
      throw new Error(
        `${email} already exists with a different role or institution; refusing to change it`,
      );
    }
    if (opts.resetPassword) {
      await prisma.user.update({
        where: { id: existing.id },
        data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date() },
      });
      await prisma.session.deleteMany({ where: { userId: existing.id } });
      log(`${opts.role} ${email}: password reset`);
    } else {
      log(`${opts.role} ${email}: already exists (unchanged)`);
    }
    return;
  }

  await prisma.user.create({
    data: {
      email,
      name: opts.name,
      role: opts.role,
      institutionId: opts.institutionId,
      passwordHash: await hashPassword(password),
    },
  });
  log(`${opts.role} ${email}: created`);
}

async function seedPlatformAdmin() {
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password) {
    log('platform admin: skipped (set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD to create one)');
    return;
  }
  await ensureUser({
    email,
    password,
    name: process.env.SEED_ADMIN_NAME ?? 'Platform Admin',
    role: 'PLATFORM_ADMIN',
    institutionId: null,
    resetPassword: process.env.SEED_ADMIN_RESET_PASSWORD === 'true',
  });
}

async function seedDemo() {
  if (process.env.SEED_DEMO !== 'true') return;
  if (env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production');
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password) throw new Error('SEED_DEMO=true requires SEED_DEMO_PASSWORD');

  await prisma.institution.upsert({
    where: { id: DEMO_INSTITUTION_ID },
    create: {
      id: DEMO_INSTITUTION_ID,
      name: 'Demo University',
      slug: 'demo-university',
      contactEmail: 'registrar@demo-university.test',
      website: 'https://demo-university.test',
      status: 'APPROVED',
      approvedAt: new Date(),
      onchainIssuerId: keccakUtf8(DEMO_INSTITUTION_ID),
    },
    update: {},
  });
  log('demo institution: Demo University (APPROVED)');

  await ensureUser({
    email: 'admin@demo-university.test',
    password,
    name: 'Dana Admin',
    role: 'INSTITUTION_ADMIN',
    institutionId: DEMO_INSTITUTION_ID,
  });
  await ensureUser({
    email: 'issuer@demo-university.test',
    password,
    name: 'Ivan Issuer',
    role: 'ISSUER',
    institutionId: DEMO_INSTITUTION_ID,
  });
}

try {
  await seedTemplates();
  await seedPlatformAdmin();
  await seedDemo();
  log('done');
} catch (err) {
  console.error('[seed] failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
