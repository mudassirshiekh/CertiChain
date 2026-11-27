import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';

/**
 * Resolves the integration-test database URL: TEST_DATABASE_URL, or DATABASE_URL from
 * apps/api/.env with `_test` appended to the database name. Refuses anything else so the
 * test suite can never truncate a development or production database.
 */
export function resolveTestDatabaseUrl(): string {
  config({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
  const raw = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!raw) throw new Error('Set DATABASE_URL (apps/api/.env) or TEST_DATABASE_URL to run tests');

  const url = new URL(raw);
  if (!process.env.TEST_DATABASE_URL && !url.pathname.endsWith('_test')) {
    url.pathname = `${url.pathname}_test`;
  }
  if (!url.pathname.endsWith('_test')) {
    throw new Error(`Refusing to run tests against non-test database "${url.pathname.slice(1)}"`);
  }
  return url.toString();
}

/**
 * Browser E2E database: E2E_DATABASE_URL, or the integration-test database with `_e2e_test`
 * in place of `_test` (e.g. certichain_e2e_test). Kept separate so E2E runs never collide with
 * the API test suite. Refuses any name not ending in `_e2e_test`.
 */
export function resolveE2eDatabaseUrl(): string {
  const url = new URL(process.env.E2E_DATABASE_URL ?? resolveTestDatabaseUrl());
  if (!process.env.E2E_DATABASE_URL) url.pathname = url.pathname.replace(/_test$/, '_e2e_test');
  if (!url.pathname.endsWith('_e2e_test')) {
    throw new Error(`Refusing to run E2E tests against database "${url.pathname.slice(1)}"`);
  }
  return url.toString();
}
