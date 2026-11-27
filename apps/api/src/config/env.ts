import 'dotenv/config';
import { z } from 'zod';

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z
    .string()
    .default('http://localhost:5173')
    .transform((value) => value.split(',').map((origin) => origin.trim()))
    .pipe(z.array(z.url()).min(1)),
  /** Public URL of the web app, used to build invitation links. Defaults to the first WEB_ORIGIN. */
  APP_URL: z.url().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),

  SESSION_TTL_HOURS: z.coerce.number().positive().default(168),
  SESSION_IDLE_TIMEOUT_HOURS: z.coerce.number().positive().default(24),
  INVITATION_TTL_HOURS: z.coerce.number().positive().default(168),
  LOGIN_MAX_FAILED_ATTEMPTS: z.coerce.number().int().positive().default(5),
  LOGIN_LOCKOUT_MINUTES: z.coerce.number().positive().default(15),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  AUTH_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().positive().default(15),
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(300),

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
  REGISTRY_DEPLOY_BLOCK: z.coerce.number().int().min(0).default(0),
  CHAIN_CONFIRMATIONS: z.coerce.number().int().min(1).max(12).default(1),
  CHAIN_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(50),
  CHAIN_TX_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(180),
  CHAIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  WORKER_INTERVAL_SECONDS: z.coerce.number().positive().default(5),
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
};
export const isProduction = env.NODE_ENV === 'production';
