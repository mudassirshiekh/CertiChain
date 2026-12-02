/**
 * Starts the isolated E2E stack. Playwright runs this as its `webServer` and stops it after the run.
 *
 *   1. *_e2e_test database: created if missing, migrated, truncated, seeded (apps/api/test/e2e)
 *   2. local Hardhat chain + the real CertiChainRegistry (Hardhat's public dev keys only)
 *   3. API (real anchoring worker) and the Vite web app, on dedicated ports
 *
 * Services get a built environment (see env.ts and api/test/isolation.ts): no `.env` file is loaded,
 * no shell setting is inherited, and the run stops if the chain or database is not local.
 * Service logs: apps/web/e2e/.logs/*.log
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { assertLocalNode, isolatedEnv } from '../../api/test/isolation';
import { resolveE2eDatabaseUrl } from '../../api/test/testDb';
import { E2E } from './config';
import { apiEnv, webEnv } from './env';

const dir = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const ROOT = dir('../../../');
const API_DIR = dir('../../api/');
const WEB_DIR = dir('../');
const CONTRACTS_DIR = dir('../../../packages/contracts/');
const LOG_DIR = dir('./.logs/');
mkdirSync(LOG_DIR, { recursive: true });

const children: ChildProcess[] = [];
let stopping = false;

function stopAll() {
  stopping = true;
  for (const child of children) {
    if (child.exitCode !== null || !child.pid) continue;
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        // already gone
      }
    } else {
      child.kill('SIGTERM');
    }
  }
}
process.on('exit', stopAll);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    stopAll();
    process.exit(0);
  });
}

function fail(message: string): never {
  console.error(`[e2e] ${message}`);
  stopAll();
  process.exit(1);
}

/** Long-running service; its output goes to e2e/.logs/<name>.log. */
function start(name: string, args: string[], cwd: string, env: Record<string, string>) {
  const log = createWriteStream(`${LOG_DIR}${name}.log`);
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout!.pipe(log);
  child.stderr!.pipe(log);
  child.on('exit', (code) => {
    if (!stopping) fail(`${name} exited unexpectedly (code ${code}). See e2e/.logs/${name}.log`);
  });
  children.push(child);
}

/** One-shot API-side script (tsx), returning its stdout. */
function runApiScript(script: string, args: string[], env: Record<string, string>) {
  try {
    return execFileSync(process.execPath, ['--import', 'tsx', script, ...args], {
      cwd: API_DIR,
      env: isolatedEnv(env),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    fail(`${script} failed:\n${(err as { stderr?: string }).stderr ?? err}`);
  }
}

async function waitFor(name: string, check: () => Promise<boolean>, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  fail(`${name} did not become ready within ${timeoutMs / 1000}s. See e2e/.logs/`);
}

/** A node already listening on the chain port could be a fork or a proxy to a public network. */
function assertPortFree(port: number) {
  return new Promise<void>((resolve) => {
    const probe = createServer()
      .once('error', () => fail(`port ${port} is already in use; stop that process first`))
      .listen(port, '127.0.0.1', () => probe.close(() => resolve()));
  });
}

const databaseUrl = resolveE2eDatabaseUrl();
await assertPortFree(E2E.chainPort);

console.log('[e2e] preparing database');
runApiScript('test/e2e/prepare.ts', ['setup'], {
  DATABASE_URL: databaseUrl,
  E2E_PASSWORD: E2E.password,
  E2E_PLATFORM_EMAIL: E2E.users.platform,
});

console.log('[e2e] starting local chain');
start(
  'chain',
  [`${ROOT}node_modules/hardhat/dist/src/cli.js`, 'node', '--port', String(E2E.chainPort)],
  CONTRACTS_DIR,
  isolatedEnv(),
);
await waitFor('Hardhat node', async () => {
  const res = await fetch(E2E.rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
  });
  return res.ok;
});
await assertLocalNode(E2E.rpcUrl);
const registry = runApiScript('test/e2e/deploy.ts', [E2E.rpcUrl], {}).trim();

console.log('[e2e] starting API');
start(
  'api',
  ['--import', 'tsx', 'src/server.ts'],
  API_DIR,
  apiEnv(databaseUrl, registry, randomBytes(32).toString('hex')),
);
await waitFor('API', async () => (await fetch(`${E2E.apiUrl}/api/health`)).ok);

// E2E_WEB_BUILD=1 serves the production bundle instead of the dev server (checks the real chunks)
const vite = `${ROOT}node_modules/vite/bin/vite.js`;
const built = process.env.E2E_WEB_BUILD === '1' ? ['--outDir', 'e2e/.logs/dist'] : null;
if (built) {
  console.log('[e2e] building web');
  execFileSync(process.execPath, [vite, 'build', ...built, '--emptyOutDir'], {
    cwd: WEB_DIR,
    env: webEnv(registry),
    stdio: 'pipe',
  });
}
console.log('[e2e] starting web');
start(
  'web',
  [vite, ...(built ? ['preview', ...built] : []), '--port', String(E2E.webPort), '--strictPort'],
  WEB_DIR,
  webEnv(registry),
);
await waitFor('web', async () => (await fetch(E2E.webUrl)).ok);
console.log(`[e2e] ready at ${E2E.webUrl}`);
