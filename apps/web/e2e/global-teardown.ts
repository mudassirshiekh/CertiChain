import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isolatedEnv } from '../../api/test/isolation';
import { resolveE2eDatabaseUrl } from '../../api/test/testDb';

/**
 * Empties the E2E database after the run (the next run also starts from a clean, re-seeded
 * database). Set E2E_KEEP_DATA=1 to keep the data for debugging.
 */
export default function globalTeardown() {
  if (process.env.E2E_KEEP_DATA) return;
  execFileSync(process.execPath, ['--import', 'tsx', 'test/e2e/prepare.ts', 'reset'], {
    cwd: fileURLToPath(new URL('../../api/', import.meta.url)),
    env: isolatedEnv({ DATABASE_URL: resolveE2eDatabaseUrl() }),
    stdio: 'pipe',
  });
}
