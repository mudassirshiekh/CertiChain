import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { apiEnv, webEnv } from '../../web/e2e/env';
import { TEST_CHAIN } from './chain';
import {
  assertIsolatedEnv,
  assertLocalChainId,
  assertLocalNode,
  assertLocalRpcUrl,
  assertTestDatabaseUrl,
  isolatedEnv,
  scrubProcessEnv,
} from './isolation';
import { resolveE2eDatabaseUrl, resolveTestDatabaseUrl } from './testDb';

/** Safeguards that keep automated tests away from real keys, chains and databases. Fake values only. */
const path = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const FOREIGN_KEY = `0x${'7'.repeat(64)}`;
const DB = 'postgresql://app:pw@localhost:5432/certichain_e2e_test';
const REGISTRY = TEST_CHAIN.registryAddress;
const dir = mkdtempSync(join(tmpdir(), 'cc-isolation-'));
const envFile = join(dir, '.env');
writeFileSync(
  envFile,
  [
    'DATABASE_URL=postgresql://app:pw@localhost:5432/certichain',
    `ISOLATION_PROBE_PRIVATE_KEY=${FOREIGN_KEY}`,
    'ISOLATION_PROBE_RPC_URL=https://public-rpc.example.test',
  ].join('\n'),
);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const hostileShell = {
  PATH: process.env.PATH,
  ISSUER_PRIVATE_KEY: FOREIGN_KEY,
  SANDBOX_PRIVATE_KEY: FOREIGN_KEY,
  CHAIN_RPC_URL: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  CHAIN_ID: '97',
  DATABASE_URL: 'postgresql://db.example.test/certichain',
  DEMO_MODE_ENABLED: 'true',
  SMTP_PASSWORD: 'fake',
  NODE_OPTIONS: '--require dotenv/config',
  DOTENV_PATH: envFile,
};

describe('test environment isolation', () => {
  it('accepts only local RPC nodes and the local chain', () => {
    expect(() => assertLocalRpcUrl('http://127.0.0.1:8549')).not.toThrow();
    for (const url of [
      'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
      'http://rpc.example.test',
      'http://127.0.0.1.example.test:8545',
      'http://localhost@rpc.example.test',
      'https://127.0.0.1:8545',
      'nonsense',
    ]) {
      expect(() => assertLocalRpcUrl(url), url).toThrow(/Test isolation refused/);
    }
    expect(() => assertLocalChainId(31337)).not.toThrow();
    for (const id of [1, 56, 97, 11155111, '']) {
      expect(() => assertLocalChainId(id), String(id)).toThrow(/local chain/);
    }
  });

  it('accepts only a test database on this machine', () => {
    expect(() => assertTestDatabaseUrl(DB, '_e2e_test')).not.toThrow();
    for (const url of [
      'postgresql://db.example.test/certichain_e2e_test',
      'postgresql://a:b@localhost/certichain',
      `${DB}?host=db.example.test`,
      'mysql://a:b@localhost/certichain_e2e_test',
    ]) {
      expect(() => assertTestDatabaseUrl(url, '_e2e_test'), url).toThrow(/refused/);
    }
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://db.example.test/x_test' }),
    ).toThrow(/this machine/);
    expect(() =>
      resolveE2eDatabaseUrl({ E2E_DATABASE_URL: 'postgresql://a:b@localhost/x' }),
    ).toThrow(/_e2e_test/);
  });

  it('derives the database from an env file without loading anything else from it', () => {
    expect(resolveE2eDatabaseUrl({}, envFile)).toBe(DB);
    expect(process.env.ISOLATION_PROBE_PRIVATE_KEY).toBeUndefined();
    expect(process.env.ISOLATION_PROBE_RPC_URL).toBeUndefined();
  });

  it('rejects foreign keys, public chains and real mail without printing values', () => {
    for (const bad of [
      { ISSUER_PRIVATE_KEY: FOREIGN_KEY },
      { WALLET_MNEMONIC: 'fake words' },
      { SANDBOX_RPC_URL: 'https://rpc.example.test' },
      { LOGS_RPC_URL: 'https://rpc.example.test' },
      { SANDBOX_CHAIN_ID: '97' },
      { WALLET_AUTH_CHAIN_IDS: '31337,97' },
      { VITE_EXTRA_REGISTRIES: '[{"chainId":97,"rpcUrl":"https://rpc.example.test"}]' },
      { MAIL_TRANSPORT: 'smtp' },
      { SMTP_HOST: 'smtp.example.test' },
    ] as Record<string, string>[]) {
      const name = Object.keys(bad)[0]!;
      expect(() => assertIsolatedEnv(bad), name).toThrow(name);
      try {
        assertIsolatedEnv(bad);
      } catch (err) {
        expect(String(err)).not.toContain(Object.values(bad)[0]);
      }
    }
    expect(() => assertIsolatedEnv({ ISSUER_PRIVATE_KEY: TEST_CHAIN.issuerKey })).not.toThrow();
  });

  it('builds child environments that inherit no application setting', () => {
    const env = isolatedEnv({}, hostileShell);
    expect(Object.keys(env).sort()).toEqual(['DOTENV_CONFIG_PATH', 'PATH']);
    expect(() => isolatedEnv({ CHAIN_ID: '97' }, {})).toThrow(/refused/);
    const scrubbed: Record<string, string | undefined> = { ...hostileShell, KEEP_ME: '1' };
    scrubProcessEnv(scrubbed);
    expect(Object.keys(scrubbed).sort()).toEqual([
      'DOTENV_CONFIG_PATH',
      'KEEP_ME',
      'NODE_OPTIONS',
      'PATH',
    ]);
  });

  it('stops `dotenv/config` from loading a developer .env in a service process', () => {
    const out = execFileSync(
      process.execPath,
      [
        '-e',
        `process.chdir(${JSON.stringify(dir)});require(${JSON.stringify(
          path('../../../node_modules/dotenv/dist/config.cjs'),
        )});process.stdout.write(String(process.env.ISOLATION_PROBE_PRIVATE_KEY))`,
      ],
      { env: isolatedEnv() },
    ).toString();
    expect(out).toBe('undefined');
  });

  it('gives the E2E services only local chains and Hardhat keys', () => {
    for (const env of [apiEnv(DB, REGISTRY, 'x'.repeat(64)), webEnv(REGISTRY)]) {
      expect(() => assertIsolatedEnv(env)).not.toThrow();
      expect(env.DOTENV_CONFIG_PATH).toBeTruthy();
    }
    expect(() => apiEnv('postgresql://db.example.test/certichain_e2e_test', REGISTRY, 'x')).toThrow(
      /this machine/,
    );
  });

  it('pins every VITE_ variable the web app reads, so .env.local cannot supply one', () => {
    const src = path('../../web/src');
    const used = new Set(
      (readdirSync(src, { recursive: true }) as string[])
        .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
        .flatMap((f) => [...readFileSync(join(src, f), 'utf8').matchAll(/env\.(VITE_\w+)/g)])
        .map((m) => m[1]!),
    );
    expect(used.size).toBeGreaterThan(3);
    const pinned = Object.keys(webEnv(REGISTRY));
    for (const name of used) expect(pinned, name).toContain(name);
  });

  it('never passes the inherited environment to an E2E service', () => {
    for (const file of ['stack.ts', 'global-teardown.ts']) {
      expect(readFileSync(path(`../../web/e2e/${file}`), 'utf8'), file).not.toMatch(
        /\.\.\.process\.env/,
      );
    }
  });

  it('stops the E2E stack before starting anything when the database is not local', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'e2e/stack.ts'], {
      cwd: path('../../web'),
      env: {
        ...isolatedEnv(),
        E2E_DATABASE_URL: 'postgresql://db.example.test/certichain_e2e_test',
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/Test isolation refused/);
    expect(run.stdout).not.toMatch(/preparing database/);
  });

  it('confirms the test node is a local Hardhat chain', async () => {
    await expect(assertLocalNode(TEST_CHAIN.rpcUrl)).resolves.toBeUndefined();
    await expect(assertLocalNode('https://rpc.example.test')).rejects.toThrow(/refused/);
  });

  it('runs this suite itself in an isolated environment', () => {
    expect(() => assertIsolatedEnv(process.env)).not.toThrow();
    expect(process.env.DOTENV_CONFIG_PATH).toBeTruthy();
  });
});
