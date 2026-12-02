/**
 * Browser E2E database lifecycle, driven by apps/web/e2e (never run against other databases).
 *
 *   setup  create the database if missing, generate the client, migrate, truncate, seed users
 *   reset  truncate every table (cleanup after a run)
 *
 * DATABASE_URL must point at a database whose name ends in `_e2e_test`.
 */
import 'dotenv/config';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { assertIsolatedEnv, assertTestDatabaseUrl } from '../isolation';

const apiDir = fileURLToPath(new URL('../..', import.meta.url));
const mode = process.argv[2];
const url = process.env.DATABASE_URL;

if (mode !== 'setup' && mode !== 'reset') throw new Error('Usage: prepare.ts <setup|reset>');
if (!url) throw new Error('DATABASE_URL must point at a *_e2e_test database');
assertTestDatabaseUrl(url, '_e2e_test');
// Proof, inside a service process, that loading `dotenv` brought in no real setting
assertIsolatedEnv(process.env);

function run(command: string, env: Record<string, string> = {}) {
  try {
    execSync(command, { cwd: apiDir, env: { ...process.env, ...env }, stdio: 'pipe' });
  } catch (err) {
    const stderr = (err as { stderr?: Buffer }).stderr?.toString() ?? '';
    throw new Error(`${command} failed:\n${stderr.slice(-2000)}`, { cause: err });
  }
}

/** Creates the E2E database (the app role has CREATEDB) via the sibling *_test database. */
async function ensureDatabase(databaseUrl: string) {
  const target = new URL(databaseUrl);
  const name = decodeURIComponent(target.pathname.slice(1));
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsafe database name: ${name}`);
  const maintenance = new URL(databaseUrl);
  maintenance.pathname = `/${name.replace(/_e2e_test$/, '_test')}`;
  const client = new pg.Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (!found.rowCount) await client.query(`CREATE DATABASE "${name}"`);
  } finally {
    await client.end();
  }
}

if (mode === 'setup') {
  await ensureDatabase(url);
  run('npx prisma generate');
  run('npx prisma migrate deploy');
}

// Imported after `prisma generate` so a fresh clone works.
const { prisma } = await import('../../src/db/prisma');
const { ensureSystemTemplates } = await import('../../src/db/systemTemplates');
try {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length) {
    const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  }
  if (mode === 'setup') {
    await ensureSystemTemplates(prisma);
    const password = process.env.E2E_PASSWORD;
    const platformEmail = process.env.E2E_PLATFORM_EMAIL;
    if (!password || !platformEmail)
      throw new Error('E2E_PASSWORD and E2E_PLATFORM_EMAIL are required');
    // The regular seed creates the platform admin and the approved demo institution + users.
    run('npx tsx prisma/seed.ts', {
      NODE_ENV: 'development',
      SEED_ADMIN_EMAIL: platformEmail,
      SEED_ADMIN_PASSWORD: password,
      SEED_DEMO: 'true',
      SEED_DEMO_PASSWORD: password,
    });
  }
} finally {
  await prisma.$disconnect();
}
