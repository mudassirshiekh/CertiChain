import { fileURLToPath } from 'node:url';
import { assertTestDatabaseUrl, databaseSettingsFrom } from './isolation';

const ENV_FILE = fileURLToPath(new URL('../.env', import.meta.url));

/**
 * Resolves the integration-test database URL: TEST_DATABASE_URL, or DATABASE_URL with `_test`
 * appended to the database name (from the shell, else apps/api/.env, of which only the database
 * settings are read). Refuses anything but a local `*_test` database, so a test run can never
 * truncate a development or production database.
 */
export function resolveTestDatabaseUrl(
  shell: Record<string, string | undefined> = process.env,
  envFile = ENV_FILE,
): string {
  const file = shell.TEST_DATABASE_URL ? {} : databaseSettingsFrom(envFile);
  const explicit = shell.TEST_DATABASE_URL ?? file.TEST_DATABASE_URL;
  const raw = explicit ?? shell.DATABASE_URL ?? file.DATABASE_URL;
  if (!raw) throw new Error('Set DATABASE_URL (apps/api/.env) or TEST_DATABASE_URL to run tests');

  const url = new URL(raw);
  if (!explicit && !url.pathname.endsWith('_test')) url.pathname = `${url.pathname}_test`;
  assertTestDatabaseUrl(url.toString());
  return url.toString();
}

/**
 * Browser E2E database: E2E_DATABASE_URL, or the integration-test database with `_e2e_test`
 * in place of `_test` (e.g. certichain_e2e_test). Kept separate so E2E runs never collide with
 * the API test suite. Refuses anything but a local `*_e2e_test` database.
 */
export function resolveE2eDatabaseUrl(
  shell: Record<string, string | undefined> = process.env,
  envFile = ENV_FILE,
): string {
  const url = new URL(shell.E2E_DATABASE_URL ?? resolveTestDatabaseUrl(shell, envFile));
  if (!shell.E2E_DATABASE_URL) url.pathname = url.pathname.replace(/_test$/, '_e2e_test');
  assertTestDatabaseUrl(url.toString(), '_e2e_test');
  return url.toString();
}
