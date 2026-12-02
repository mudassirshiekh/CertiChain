import { describe, expect, it } from 'vitest';
import { envSchema } from '../src/config/env';

/** Startup guards for keys and the prepared sandbox registry. Messages never contain key values. */
const key = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const addr = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const base = {
  ...process.env,
  DEMO_MODE_ENABLED: 'true',
  CHAIN_ID: '31337',
  REGISTRY_ADDRESS: addr(1),
  ISSUER_PRIVATE_KEY: key(1),
  ATTESTER_PRIVATE_KEY: key(2),
  DEMO_AUTHORIZER_PRIVATE_KEY: key(3),
  DEMO_AUTO_AUTHORIZE_WALLETS: 'false',
};
const sandbox = {
  SANDBOX_CHAIN_ID: '97',
  SANDBOX_RPC_URL: 'https://rpc.example.test',
  SANDBOX_REGISTRY_ADDRESS: addr(9),
  SANDBOX_ISSUER_PRIVATE_KEY: key(4),
  SANDBOX_ATTESTER_PRIVATE_KEY: key(5),
};
const parse = (extra: Record<string, string>) => envSchema.safeParse({ ...base, ...extra });
const messages = (extra: Record<string, string>) => {
  const r = parse(extra);
  return r.success ? [] : r.error.issues.map((i) => i.message);
};

describe('configuration guards', () => {
  it('accepts distinct keys and no sandbox', () => {
    expect(parse({}).success).toBe(true);
  });
  it('refuses one key holding two roles, without printing the key', () => {
    const m = messages({ ATTESTER_PRIVATE_KEY: key(1) });
    expect(m.join()).toMatch(/ISSUER_PRIVATE_KEY and ATTESTER_PRIVATE_KEY must be different keys/);
    expect(m.join()).not.toContain(key(1));
  });
  it('accepts a complete sandbox registry on a test chain', () => {
    expect(parse(sandbox).success).toBe(true);
  });
  it('refuses a partial sandbox, a mainnet-like chain, the production registry and reused keys', () => {
    expect(messages({ SANDBOX_CHAIN_ID: '97' }).join()).toMatch(/every SANDBOX_\* setting/);
    expect(messages({ ...sandbox, SANDBOX_CHAIN_ID: '56' }).join()).toMatch(/test chain/);
    expect(messages({ ...sandbox, SANDBOX_REGISTRY_ADDRESS: addr(1) }).join()).toMatch(
      /different contract/,
    );
    expect(messages({ ...sandbox, SANDBOX_ISSUER_PRIVATE_KEY: key(1) }).join()).toMatch(
      /must be different keys/,
    );
    expect(messages({ ...sandbox, DEMO_MODE_ENABLED: 'false' }).join()).toMatch(
      /DEMO_MODE_ENABLED/,
    );
  });
});

describe('rate limit defaults', () => {
  it('is strict in production and relaxed in development, and explicit settings always win', async () => {
    const { env } = await import('../src/config/env');
    const { effectiveAuthLimits } = await import('../src/middleware/security');
    const cfg = env as unknown as Record<string, unknown>;
    const saved = { a: cfg.AUTH_RATE_LIMIT_MAX, w: cfg.WALLET_RATE_LIMIT_MAX };
    try {
      cfg.AUTH_RATE_LIMIT_MAX = undefined;
      cfg.WALLET_RATE_LIMIT_MAX = undefined;
      expect(effectiveAuthLimits('production')).toEqual({ auth: 10, wallet: 20 });
      expect(effectiveAuthLimits('development')).toEqual({ auth: 200, wallet: 200 });
      cfg.AUTH_RATE_LIMIT_MAX = 5;
      expect(effectiveAuthLimits('development').auth).toBe(5);
    } finally {
      cfg.AUTH_RATE_LIMIT_MAX = saved.a;
      cfg.WALLET_RATE_LIMIT_MAX = saved.w;
    }
  });
});

describe('public verification address', () => {
  it('is required to be public https in production, and only warned about in development', () => {
    expect(messages({ NODE_ENV: 'production', APP_URL: 'http://localhost:5173' }).join()).toMatch(
      /APP_URL must be a public https/,
    );
    expect(parse({ NODE_ENV: 'production', APP_URL: 'https://verify.example.org' }).success).toBe(
      true,
    );
    expect(parse({ NODE_ENV: 'development', APP_URL: 'http://localhost:5173' }).success).toBe(true);
  });
});

describe('public deployment (BSC Testnet, Vercel in front of the API)', () => {
  // The variable set docs/implementation/w20-deployment.md and render.yaml ask for, with dummy values
  const deployment = {
    NODE_ENV: 'production',
    WEB_ORIGIN: 'https://certichain.example.org',
    APP_URL: 'https://certichain.example.org',
    TRUST_PROXY_HOPS: '2',
    VERIFICATION_IP_HMAC_SECRET: 'a'.repeat(64),
    MAIL_TRANSPORT: 'smtp',
    SMTP_HOST: 'smtp.example.org',
    MAIL_FROM: 'CertiChain <no-reply@example.org>',
    DEMO_MODE_ENABLED: 'true',
    WALLET_SIGNING_ENABLED: 'true',
    CHAIN_ID: '97',
    DEMO_AUTO_AUTHORIZE_WALLETS: 'false',
    ...sandbox,
  };

  it('accepts the documented production variable set', () => {
    expect(messages(deployment)).toEqual([]);
  });
  it('trusts one proxy unless told otherwise, and bounds the setting', () => {
    expect(parse({}).success && envSchema.parse({ ...base }).TRUST_PROXY_HOPS).toBe(1);
    expect(envSchema.parse({ ...base, TRUST_PROXY_HOPS: '2' }).TRUST_PROXY_HOPS).toBe(2);
    expect(parse({ TRUST_PROXY_HOPS: '9' }).success).toBe(false);
    expect(parse({ TRUST_PROXY_HOPS: '-1' }).success).toBe(false);
  });
  it('refuses the local chain and a missing HMAC secret in production', () => {
    expect(messages({ ...deployment, WALLET_AUTH_CHAIN_IDS: '97,31337' }).join()).toMatch(
      /31337\) is not allowed in production/,
    );
    expect(messages({ ...deployment, VERIFICATION_IP_HMAC_SECRET: '' }).join()).toMatch(
      /Required in production/,
    );
  });
});
