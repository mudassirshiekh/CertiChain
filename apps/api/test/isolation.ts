/**
 * Safeguards shared by the API tests and the browser E2E stack. Automated tests may only use a local
 * `*_test` database, a local Hardhat chain and Hardhat's public development keys. Anything else
 * stops the run. Error messages name the variable, never its value.
 */
import { parse } from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TEST_CHAIN } from './chain';

export const LOCAL_CHAIN_ID = 31337;

/** `dotenv` is pointed here so `import 'dotenv/config'` loads nothing. The file must not exist. */
export const NO_ENV_FILE = fileURLToPath(new URL('./.no-env-file-for-tests', import.meta.url));

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Operating-system variables a child process needs. Application settings are never inherited. */
const OS_VARIABLES = new Set(
  [
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'OS', 'TEMP', 'TMP',
    'TMPDIR', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
    'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'USER', 'USERNAME', 'SHELL', 'LANG',
    'LC_ALL', 'TZ', 'CI', 'FORCE_COLOR', 'NO_COLOR', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
    'PLAYWRIGHT_BROWSERS_PATH',
  ], // prettier-ignore
);

/** Variables that could point a test at real keys, chains, databases or mail. */
const APPLICATION_VARIABLE =
  /PRIVATE_KEY|MNEMONIC|RPC_URL|CHAIN|REGISTR|SANDBOX|DEMO|SMTP|MAIL|SECRET|PASSWORD|API_KEY|TOKEN|DATABASE_URL|^DOTENV_|^VITE_|^SEED_|^WEB_ORIGIN$|^APP_URL$/i;

/** Hardhat's published development keys: deterministic, and worthless on every real network. */
const TEST_KEYS = new Set(
  Object.entries(TEST_CHAIN)
    .filter(([name]) => name.endsWith('Key'))
    .map(([, value]) => String(value).toLowerCase()),
);

function refuse(reason: string): never {
  throw new Error(`Test isolation refused: ${reason}`);
}

export function assertLocalRpcUrl(value: string, name = 'RPC URL') {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    refuse(`${name} is not a URL`);
  }
  if (url.protocol !== 'http:' || !LOCAL_HOSTS.has(url.hostname) || url.username || url.password) {
    refuse(`${name} must be a local http:// node (127.0.0.1 or localhost)`);
  }
}

export function assertLocalChainId(value: string | number, name = 'chain id') {
  if (String(value).trim() !== String(LOCAL_CHAIN_ID)) {
    refuse(`${name} must be the local chain ${LOCAL_CHAIN_ID}`);
  }
}

export function assertTestDatabaseUrl(value: string, suffix: '_test' | '_e2e_test' = '_test') {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    refuse('the database URL is not a URL');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) refuse('the database must be PostgreSQL');
  // `?host=` would silently replace the host name checked here
  if (
    !LOCAL_HOSTS.has(url.hostname) ||
    url.searchParams.has('host') ||
    url.searchParams.has('hostaddr')
  ) {
    refuse('the test database must be on this machine');
  }
  if (!url.pathname.endsWith(suffix)) refuse(`the database name must end in ${suffix}`);
}

/** Throws unless every chain, key, database and mail setting in `env` is local test material. */
export function assertIsolatedEnv(env: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue;
    if (/PRIVATE_KEY|MNEMONIC/i.test(name)) {
      if (!TEST_KEYS.has(value.toLowerCase())) refuse(`${name} is not a Hardhat test key`);
    } else if (/RPC_URL$/.test(name)) {
      assertLocalRpcUrl(value, name);
    } else if (/(^|_)CHAIN_ID$/.test(name)) {
      assertLocalChainId(value, name);
    } else if (name === 'WALLET_AUTH_CHAIN_IDS') {
      for (const id of value.split(',')) assertLocalChainId(id, name);
    } else if (name === 'VITE_EXTRA_REGISTRIES') {
      let list: { chainId?: number; rpcUrl?: string }[];
      try {
        list = JSON.parse(value) as typeof list;
      } catch {
        refuse(`${name} is not valid JSON`);
      }
      for (const entry of list) {
        assertLocalChainId(entry.chainId ?? '', name);
        assertLocalRpcUrl(entry.rpcUrl ?? '', name);
      }
    } else if (name === 'DATABASE_URL') {
      assertTestDatabaseUrl(value);
    } else if (name === 'MAIL_TRANSPORT') {
      if (value === 'smtp') refuse('MAIL_TRANSPORT would send real email in tests');
    } else if (/^SMTP_(HOST|USER|PASSWORD)$/.test(name)) {
      refuse(`${name} must not be set in tests`);
    }
  }
}

function assertNoEnvFile() {
  if (existsSync(NO_ENV_FILE)) refuse(`${NO_ENV_FILE} must not exist`);
}

/**
 * A complete child-process environment: operating-system variables, `extra`, and `dotenv` disabled.
 * The result is verified before it is returned.
 */
export function isolatedEnv(
  extra: Record<string, string> = {},
  source: Record<string, string | undefined> = process.env,
): Record<string, string> {
  assertNoEnvFile();
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && OS_VARIABLES.has(name.toUpperCase())) env[name] = value;
  }
  Object.assign(env, extra, { DOTENV_CONFIG_PATH: NO_ENV_FILE });
  assertIsolatedEnv(env);
  return env;
}

/** Removes application settings from this process (for Vitest, whose workers inherit it). */
export function scrubProcessEnv(env: Record<string, string | undefined> = process.env) {
  assertNoEnvFile();
  for (const name of Object.keys(env)) {
    if (APPLICATION_VARIABLE.test(name) && !/^(TEST|E2E)_DATABASE_URL$/.test(name))
      delete env[name];
  }
  env.DOTENV_CONFIG_PATH = NO_ENV_FILE;
}

/** Reads ONLY the two database settings from an env file. Nothing is added to `process.env`. */
export function databaseSettingsFrom(envFile: string) {
  if (!existsSync(envFile)) return {};
  const { TEST_DATABASE_URL, DATABASE_URL } = parse(readFileSync(envFile));
  return { TEST_DATABASE_URL, DATABASE_URL };
}

/** Confirms that the node behind `rpcUrl` is a local Hardhat chain before anything is signed. */
export async function assertLocalNode(rpcUrl: string) {
  assertLocalRpcUrl(rpcUrl);
  const call = async (method: string) => {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }),
      redirect: 'error',
    });
    return ((await res.json()) as { result?: string }).result ?? '';
  };
  assertLocalChainId(Number(await call('eth_chainId')), 'the node chain id');
  if (!/hardhat/i.test(await call('web3_clientVersion'))) refuse('the node is not Hardhat');
}
