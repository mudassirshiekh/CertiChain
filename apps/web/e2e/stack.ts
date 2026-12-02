/**
 * Starts the isolated E2E stack. Playwright runs this as its `webServer` and stops it after the run.
 *
 *   1. *_e2e_test database: created if missing, migrated, truncated, seeded (apps/api/test/e2e)
 *   2. local Hardhat chain + the real CertiChainRegistry (Hardhat's public dev keys only)
 *   3. API (real anchoring worker) and the Vite web app, on dedicated ports
 *
 * Never touches the development database, `.env` chain settings or any real network.
 * Service logs: apps/web/e2e/.logs/*.log
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TEST_CHAIN } from '../../api/test/chain';
import { resolveE2eDatabaseUrl } from '../../api/test/testDb';
import { E2E } from './config';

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
function start(name: string, args: string[], cwd: string, env: Record<string, string> = {}) {
  const log = createWriteStream(`${LOG_DIR}${name}.log`);
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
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
      env: { ...process.env, ...env },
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

const databaseUrl = resolveE2eDatabaseUrl();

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
);
await waitFor('Hardhat node', async () => {
  const res = await fetch(E2E.rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
  });
  return res.ok;
});
const registry = runApiScript('test/e2e/deploy.ts', [E2E.rpcUrl], {}).trim();

console.log('[e2e] starting API');
start('api', ['--import', 'tsx', 'src/server.ts'], API_DIR, {
  NODE_ENV: 'development',
  PORT: String(E2E.apiPort),
  WEB_ORIGIN: E2E.webUrl,
  APP_URL: E2E.webUrl,
  LOG_LEVEL: 'warn',
  DATABASE_URL: databaseUrl,
  CHAIN_ID: String(TEST_CHAIN.chainId),
  CHAIN_RPC_URL: E2E.rpcUrl,
  REGISTRY_ADDRESS: registry,
  REGISTRY_DEPLOY_BLOCK: '0',
  ISSUER_PRIVATE_KEY: TEST_CHAIN.issuerKey,
  CHAIN_CONFIRMATIONS: '1',
  CHAIN_TX_TIMEOUT_SECONDS: '30',
  WORKER_INTERVAL_SECONDS: '1',
  AUTH_RATE_LIMIT_MAX: '10000',
  WALLET_RATE_LIMIT_MAX: '10000',
  SIGNING_RATE_LIMIT_PER_MINUTE: '100000',
  API_RATE_LIMIT_PER_MINUTE: '100000',
  PUBLIC_VERIFY_RATE_LIMIT_PER_MINUTE: '100000',
  VERIFICATION_IP_HMAC_SECRET: randomBytes(32).toString('hex'),
});
await waitFor('API', async () => (await fetch(`${E2E.apiUrl}/api/health`)).ok);

console.log('[e2e] starting web');
start(
  'web',
  [`${ROOT}node_modules/vite/bin/vite.js`, '--port', String(E2E.webPort), '--strictPort'],
  WEB_DIR,
  {
    API_PROXY_TARGET: E2E.apiUrl,
    VITE_API_URL: '',
    VITE_CHAIN_ID: String(TEST_CHAIN.chainId),
    VITE_CHAIN_RPC_URL: E2E.rpcUrl,
    VITE_REGISTRY_ADDRESS: registry,
    VITE_EXTRA_REGISTRIES: '', // never read the developer's real sandbox registry in E2E
  },
);
await waitFor('web', async () => (await fetch(E2E.webUrl)).ok);
console.log(`[e2e] ready at ${E2E.webUrl}`);
