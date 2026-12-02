import 'dotenv/config';
import { z } from 'zod';

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

/** Chains where demo (unverified sandbox) records may be anchored: local Hardhat and BSC Testnet. */
export const DEMO_CHAIN_IDS = [31337, 97];

/** Why this address cannot serve as the public verification link, or null when it can. */
export function publicUrlProblem(url: string | undefined): string | null {
  if (!url) return 'not set';
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return 'not https';
    if (/^(localhost|127.|0.0.0.0|[::1])/.test(u.hostname)) return 'local address';
    return null;
  } catch {
    return 'invalid';
  }
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    WEB_ORIGIN: z
      .string()
      .default('http://localhost:5173')
      .transform((value) => value.split(',').map((origin) => origin.trim()))
      .pipe(z.array(z.url()).min(1)),
    /** Public URL of the web app, used to build invitation links. Defaults to the first WEB_ORIGIN. */
    APP_URL: z.url().optional(),
    /**
     * How many reverse proxies sit in front of the API (Express `trust proxy`). 1 = one hop (the host's
     * load balancer). Behind Vercel's /api rewrite plus a host load balancer it is 2; a wrong value makes
     * every visitor share one rate-limit bucket (too low) or lets clients spoof their address (too high).
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),

    SESSION_TTL_HOURS: z.coerce.number().positive().default(168),
    SESSION_IDLE_TIMEOUT_HOURS: z.coerce.number().positive().default(24),
    INVITATION_TTL_HOURS: z.coerce.number().positive().default(168),

    // Email (verification and password recovery). See docs/implementation/email-setup.md
    /** smtp = real delivery; console = SIMULATED (logged, never sent); disabled = no email at all */
    MAIL_TRANSPORT: z.enum(['smtp', 'console', 'disabled']).default('console'),
    SMTP_HOST: optional(z.string().min(1)),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    /** true = TLS from the first byte (usually port 465); false = plain, upgraded by STARTTLS when offered */
    SMTP_SECURE: z.enum(['true', 'false']).default('false'),
    /** Refuse to send (and never send credentials) unless the connection is encrypted */
    SMTP_REQUIRE_TLS: z.enum(['true', 'false']).default('true'),
    SMTP_USER: optional(z.string().min(1)),
    SMTP_PASSWORD: optional(z.string().min(1)),
    MAIL_FROM: optional(z.string().min(3).max(200)),
    EMAIL_VERIFY_TTL_HOURS: z.coerce.number().positive().default(24),
    PASSWORD_RESET_TTL_MINUTES: z.coerce.number().positive().default(60),
    /** Minimum gap between two emails of the same kind to the same account */
    EMAIL_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(0).default(60),
    LOGIN_MAX_FAILED_ATTEMPTS: z.coerce.number().int().positive().default(5),
    LOGIN_LOCKOUT_MINUTES: z.coerce.number().positive().default(15),
    /** Unset: 10 in production, 200 in development (one localhost IP shares one budget). */
    AUTH_RATE_LIMIT_MAX: optional(z.coerce.number().int().positive()),
    /** Wallet sign-in has its own budget so wallet attempts and password attempts never starve each other. */
    WALLET_RATE_LIMIT_MAX: optional(z.coerce.number().int().positive()),
    /** Per signed-in user: transaction preparation (co-signatures), reporting and chain re-checks. */
    SIGNING_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
    AUTH_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().positive().default(15),
    API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),

    // Public verification
    /**
     * Dedicated key for HMAC-SHA256 of verifier IP addresses (never stored raw). Required in
     * production; elsewhere a random per-process key is used when unset. Rotating it unlinks old hashes.
     */
    VERIFICATION_IP_HMAC_SECRET: optional(
      z.string().min(32, 'Must be at least 32 characters (e.g. 64 random hex characters)'),
    ),
    REPORT_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(5),
    EMPLOYER_RATE_LIMIT_PER_10_MIN: z.coerce.number().int().positive().default(10),
    PUBLIC_VERIFY_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(30),

    // Wallet (MetaMask) authentication
    /**
     * Chain ids wallets may sign in from (comma-separated). Defaults: "97" in production,
     * "97,31337" elsewhere (BSC Testnet + local Hardhat). Signing in never sends a transaction.
     */
    WALLET_AUTH_CHAIN_IDS: optional(
      z
        .string()
        .transform((v) => v.split(',').map((id) => Number(id.trim())))
        .pipe(z.array(z.number().int().positive()).min(1)),
    ),
    /** Lifetime of a sign-in challenge. */
    WALLET_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    /** Sensitive account changes (linking wallets, setting a password) need a sign-in this recent. */
    RECENT_AUTH_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    /** Lets institutions switch to wallet signing. Off until wallet-signed issuance ships (W5). */
    /**
     * Sandbox mode: new institutions are approved automatically and labelled as unverified test
     * records. Off by default; only the server environment can turn it on. Needs a test chain.
     */
    DEMO_MODE_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    /** Platform co-signing key (registry ATTESTER_ROLE) for wallet-signed issuance. Testnet only, never logged. */
    ATTESTER_PRIVATE_KEY: optional(
      z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'Must be a 0x-prefixed 32-byte hex key'),
    ),
    /** How long a platform co-signature stays valid (the contract rejects it after this). */
    ATTESTATION_TTL_MINUTES: z.coerce.number().int().min(1).max(240).default(30),
    /**
     * Local sandbox only: lets demo institutions' wallet requests be authorised automatically by a
     * server-held manager key. Needs Demo Mode, chain 31337 (throwaway keys) and the key below.
     */
    DEMO_AUTO_AUTHORIZE_WALLETS: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    DEMO_AUTHORIZER_PRIVATE_KEY: optional(
      z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'Must be a 0x-prefixed 32-byte hex key'),
    ),
    WALLET_SIGNING_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),

    // Blockchain anchoring: enabled only when RPC URL, registry address and issuer key are all set
    CHAIN_ID: z.coerce.number().int().positive().default(11155111),
    CHAIN_RPC_URL: optional(z.url()),
    REGISTRY_ADDRESS: optional(
      z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'Must be a 0x-prefixed address'),
    ),
    /** Hot wallet holding ISSUER_ROLE. Testnet only. Never log or expose. */
    ISSUER_PRIVATE_KEY: optional(
      z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'Must be a 0x-prefixed 32-byte hex key'),
    ),
    /**
     * Prepared, not yet used for routing: a separate registry (own contract, own keys) that only demo
     * institutions will use, so a server-held manager key never touches the real registry.
     * See docs/implementation/sandbox-registry-design.md. All of these or none.
     */
    SANDBOX_CHAIN_ID: optional(z.coerce.number().int()),
    /** Optional RPC used only to search event logs (the official BNB nodes refuse eth_getLogs). */
    SANDBOX_LOGS_RPC_URL: optional(z.url()),
    LOGS_RPC_URL: optional(z.url()),
    SANDBOX_REGISTRY_DEPLOY_BLOCK: z.coerce.number().int().min(0).default(0),
    SANDBOX_RPC_URL: optional(z.url()),
    SANDBOX_REGISTRY_ADDRESS: optional(
      z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'Must be a 0x-prefixed address'),
    ),
    SANDBOX_ISSUER_PRIVATE_KEY: optional(
      z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'Must be a 0x-prefixed 32-byte hex key'),
    ),
    SANDBOX_ATTESTER_PRIVATE_KEY: optional(
      z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'Must be a 0x-prefixed 32-byte hex key'),
    ),
    REGISTRY_DEPLOY_BLOCK: z.coerce.number().int().min(0).default(0),
    CHAIN_CONFIRMATIONS: z.coerce.number().int().min(1).max(12).default(1),
    CHAIN_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(50),
    /** A wallet-signed chunk whose estimated gas exceeds this is split in two before signing. */
    WALLET_MAX_TX_GAS: z.coerce.number().int().min(500_000).default(8_000_000),
    CHAIN_TX_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(180),
    CHAIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    WORKER_INTERVAL_SECONDS: z.coerce.number().positive().default(5),
  })
  .superRefine((e, ctx) => {
    // QR codes and links in new PDFs use this address, and a PDF cannot be changed once anchored
    if (e.NODE_ENV === 'production' && publicUrlProblem(e.APP_URL ?? e.WEB_ORIGIN[0])) {
      ctx.addIssue({
        code: 'custom',
        path: ['APP_URL'],
        message:
          'APP_URL must be a public https:// address in production (it is printed in certificate PDFs)',
      });
    }
    // One key must never hold two roles: a leak of the relayer must not also be the platform co-signer
    const keys = {
      ISSUER_PRIVATE_KEY: e.ISSUER_PRIVATE_KEY,
      ATTESTER_PRIVATE_KEY: e.ATTESTER_PRIVATE_KEY,
      DEMO_AUTHORIZER_PRIVATE_KEY: e.DEMO_AUTHORIZER_PRIVATE_KEY,
    };
    const names = Object.keys(keys) as (keyof typeof keys)[];
    for (const [i, a] of names.entries()) {
      for (const b of names.slice(i + 1)) {
        const ka = keys[a];
        if (ka && ka.toLowerCase() === keys[b]?.toLowerCase()) {
          ctx.addIssue({
            code: 'custom',
            path: [b],
            message: `${a} and ${b} must be different keys`,
          });
        }
      }
    }
    const sandbox = [
      e.SANDBOX_CHAIN_ID,
      e.SANDBOX_RPC_URL,
      e.SANDBOX_REGISTRY_ADDRESS,
      e.SANDBOX_ISSUER_PRIVATE_KEY,
      e.SANDBOX_ATTESTER_PRIVATE_KEY,
    ];
    if (sandbox.some((v) => v !== undefined)) {
      const fail = (path: string, message: string) =>
        ctx.addIssue({ code: 'custom', path: [path], message });
      if (sandbox.some((v) => v === undefined) || !e.DEMO_AUTHORIZER_PRIVATE_KEY) {
        fail(
          'SANDBOX_REGISTRY_ADDRESS',
          'The sandbox registry needs every SANDBOX_* setting and DEMO_AUTHORIZER_PRIVATE_KEY, or none',
        );
      }
      if (e.SANDBOX_CHAIN_ID !== undefined && !DEMO_CHAIN_IDS.includes(e.SANDBOX_CHAIN_ID)) {
        fail(
          'SANDBOX_CHAIN_ID',
          `The sandbox registry must be on a test chain (${DEMO_CHAIN_IDS.join(', ')})`,
        );
      }
      if (!e.DEMO_MODE_ENABLED)
        fail('SANDBOX_REGISTRY_ADDRESS', 'The sandbox registry needs DEMO_MODE_ENABLED');
      if (
        e.SANDBOX_REGISTRY_ADDRESS &&
        e.SANDBOX_REGISTRY_ADDRESS.toLowerCase() === e.REGISTRY_ADDRESS?.toLowerCase()
      ) {
        fail(
          'SANDBOX_REGISTRY_ADDRESS',
          'The sandbox registry must be a different contract from REGISTRY_ADDRESS',
        );
      }
      const all = {
        ISSUER_PRIVATE_KEY: e.ISSUER_PRIVATE_KEY,
        ATTESTER_PRIVATE_KEY: e.ATTESTER_PRIVATE_KEY,
        SANDBOX_ISSUER_PRIVATE_KEY: e.SANDBOX_ISSUER_PRIVATE_KEY,
        SANDBOX_ATTESTER_PRIVATE_KEY: e.SANDBOX_ATTESTER_PRIVATE_KEY,
        DEMO_AUTHORIZER_PRIVATE_KEY: e.DEMO_AUTHORIZER_PRIVATE_KEY,
      };
      const keys = Object.entries(all);
      for (const [i, [a, ka]] of keys.entries()) {
        for (const [b, kb] of keys.slice(i + 1)) {
          if (ka && kb && ka.toLowerCase() === kb.toLowerCase())
            fail(b, `${a} and ${b} must be different keys`);
        }
      }
    }
    if (e.DEMO_AUTO_AUTHORIZE_WALLETS) {
      // Local chain (disposable) or the separate sandbox registry; never the real registry
      const sandboxReady = sandbox.every((v) => v !== undefined);
      const ok =
        e.DEMO_MODE_ENABLED &&
        !!e.DEMO_AUTHORIZER_PRIVATE_KEY &&
        (e.CHAIN_ID === 31337 || sandboxReady);
      if (!ok) {
        ctx.addIssue({
          code: 'custom',
          path: ['DEMO_AUTO_AUTHORIZE_WALLETS'],
          message:
            'Automatic demo wallet authorisation needs DEMO_MODE_ENABLED, DEMO_AUTHORIZER_PRIVATE_KEY and either the local chain (CHAIN_ID 31337) or a fully configured sandbox registry',
        });
      }
    }
    if (e.DEMO_MODE_ENABLED && !DEMO_CHAIN_IDS.includes(e.CHAIN_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['DEMO_MODE_ENABLED'],
        message: `Demo Mode only runs on a test chain (${DEMO_CHAIN_IDS.join(', ')}); CHAIN_ID is ${e.CHAIN_ID}`,
      });
    }
    if (e.NODE_ENV === 'production' && !e.VERIFICATION_IP_HMAC_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['VERIFICATION_IP_HMAC_SECRET'],
        message: 'Required in production',
      });
    }
    if (e.NODE_ENV === 'production' && e.WALLET_AUTH_CHAIN_IDS?.includes(31337)) {
      ctx.addIssue({
        code: 'custom',
        path: ['WALLET_AUTH_CHAIN_IDS'],
        message: 'The local development chain (31337) is not allowed in production',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment configuration:');
  console.error(z.prettifyError(parsed.error));
  process.exit(1);
}

export const env = {
  ...parsed.data,
  APP_URL: parsed.data.APP_URL ?? parsed.data.WEB_ORIGIN[0]!,
  WALLET_AUTH_CHAIN_IDS:
    parsed.data.WALLET_AUTH_CHAIN_IDS ??
    (parsed.data.NODE_ENV === 'production' ? [97] : [97, 31337]),
};
export const isProduction = env.NODE_ENV === 'production';
