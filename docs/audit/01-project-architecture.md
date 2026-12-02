# 01 · Project architecture

**Audit date:** 30 Nov 2026 · **Baseline:** commit `4eb93d7` on `main`, plus uncommitted M5 Phase 1 work (public verification API; see below) · **Method:** source inspection plus executed checks. Nothing in the application was modified.

Evidence labels used in all audit documents:

- **[Code]**: verified by reading the implementation.
- **[Test]**: verified by an automated test that was run during this audit.
- **[Run]**: verified by executing a command during this audit.
- **[Assumption]**: not verified here; must be confirmed before relying on it.

## 1. Repository layout

npm workspaces monorepo (`package.json` → `workspaces: ["packages/*", "apps/*"]`) [Code].

| Package                 | Path                                               | Purpose                                                                                                                    |
| ----------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `@certichain/api`       | [apps/api](../../apps/api)                         | Express REST API, Prisma/PostgreSQL, PDF rendering, in-process background worker (PDF generation and blockchain anchoring) |
| `@certichain/web`       | [apps/web](../../apps/web)                         | React single-page app: institution console, platform admin console, public verification portal                             |
| `@certichain/shared`    | [packages/shared](../../packages/shared)           | zod schemas (used by both API and web), hashing spec, constants, generated contract ABI                                    |
| `@certichain/contracts` | [packages/contracts](../../packages/contracts)     | Solidity `CertiChainRegistry`, Hardhat 3 tests, Ignition deployment, ABI export                                            |
| scripts                 | [scripts/setup-db.ps1](../../scripts/setup-db.ps1) | Creates the PostgreSQL role and databases (run by the user; needs the postgres password)                                   |

## 2. Technology stack (versions from the manifests) [Code]

| Layer                | Technology                                                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime              | Node.js ≥ 22.12 (verified locally: v24.21.0 [Run]), TypeScript `~6.0.3` (pinned; see CLAUDE.md)                                                                       |
| API                  | Express 5.3, zod 4.6, pino 10 / pino-http, helmet 8, express-rate-limit 8.7, multer 2.5, csv-parse 7                                                                  |
| Database             | PostgreSQL (18 locally), Prisma 7.10.1 with `@prisma/adapter-pg`; the client is generated into `apps/api/src/generated/prisma` (git-ignored)                          |
| Documents            | `@react-pdf/renderer` 4.9 (server-side), `qrcode` 1.5                                                                                                                 |
| Blockchain (server)  | ethers 6.17 (JSON-RPC provider plus a `Wallet` signer)                                                                                                                |
| Blockchain (browser) | no web3 library; raw JSON-RPC `eth_call` plus `@noble/hashes`                                                                                                         |
| Contracts            | Solidity 0.8.28 (optimizer on, `evmVersion: cancun`), OpenZeppelin Contracts 5.6.1, Hardhat 3.23 with the toolbox-mocha-ethers, Ignition, keystore and verify plugins |
| Web                  | React 19.3, react-router 8.5, TanStack Query 5, react-hook-form, Tailwind CSS 4.3, shadcn/ui (Radix), recharts 3, sonner                                              |
| Testing              | Vitest 5 (API and web), Supertest, MSW 3, Testing Library, Hardhat/Mocha/Chai, Playwright 1.65                                                                        |

## 3. Runtime architecture

```mermaid
flowchart LR
  subgraph Browser
    W[React SPA<br/>institution + admin consoles]
    V[Public verify portal]
  end
  subgraph API["API process (Express)"]
    R[REST routes<br/>auth · RBAC · tenancy]
    WK[In-process worker<br/>PDF chunks + anchoring jobs]
  end
  DB[(PostgreSQL<br/>data · PDFs · jobs · audit)]
  CH[(EVM chain<br/>CertiChainRegistry)]
  W -- "cookie session, /api" --> R
  V -- "/api/public/verify (Phase 1)" --> R
  V -- "eth_call (read-only)" --> CH
  R --> DB
  WK --> DB
  WK -- "signs txs with the custodial issuer key" --> CH
```

Key properties [Code]:

- **One deployable API process.** `server.ts` starts HTTP, the worker (`startWorker()`) and hourly housekeeping (expired sessions, and, uncommitted, retention of verifier IP hashes).
- **Custodial signing.** One server-held issuer key signs every on-chain transaction (`blockchain/client.ts`, `new Wallet(config.issuerPrivateKey, provider)`).
- **The database is the system of record; the chain is the public trust anchor.** Only hashes, the issuer ID hash and timestamps go on-chain.
- **Independent verification.** The verify page reads the registry directly from the browser (`apps/web/src/lib/chain.ts`) and hashes PDFs locally.
- **PDFs are stored in PostgreSQL** (`certificate_files.content` bytea) and never regenerated after issuance.

## 4. Configuration

| File                                                                                                                             | Purpose                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [apps/api/.env.example](../../apps/api/.env.example)                                                                             | Every API setting, validated at startup by zod ([config/env.ts](../../apps/api/src/config/env.ts)); the process exits on invalid config [Code] |
| [apps/web/.env.example](../../apps/web/.env.example)                                                                             | `VITE_API_URL`, `VITE_CHAIN_ID`, `VITE_CHAIN_RPC_URL`, `VITE_REGISTRY_ADDRESS` (all public by design)                                          |
| [packages/contracts/hardhat.config.ts](../../packages/contracts/hardhat.config.ts)                                               | Networks `localhost` and `sepolia`; secrets come from the Hardhat keystore through `configVariable()`                                          |
| [packages/contracts/ignition/parameters/sepolia.example.json](../../packages/contracts/ignition/parameters/sepolia.example.json) | Admin and issuer **addresses** (public) for deployment                                                                                         |

Blockchain anchoring is enabled only when `CHAIN_RPC_URL`, `REGISTRY_ADDRESS` and `ISSUER_PRIVATE_KEY` are all set (`chainConfigFromEnv()`); otherwise certificates stay `PENDING` by design [Code]. The local `.env` files were **not** read during this audit.

## 5. Commands [Code, Run]

| Command                                       | What it does                                                                           | Result in this audit                 |
| --------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------ |
| `npm run dev`                                 | API on :4000 (`node --watch --import tsx`) and web on :5173 (Vite proxies `/api`)      | Not run (your dev stack was stopped) |
| `npm run check`                               | typecheck, ESLint, Prettier check, all unit/integration tests                          | **Pass** [Run]                       |
| `npm run build`                               | tsup (API) and Vite (web) production builds                                            | **Pass** [Run]                       |
| `npm run test:e2e`                            | Playwright on an isolated stack (`*_e2e_test` DB, Hardhat :8549, API :4101, web :5181) | **52/52 pass** [Run]                 |
| `npm run coverage -w @certichain/contracts`   | Solidity coverage                                                                      | **100% lines/statements** [Run]      |
| `npm run db:setup` / `db:migrate` / `db:seed` | Database role creation, migrations, idempotent seed                                    | Not run (would modify the database)  |
| `npm run deploy:local` / `deploy:sepolia`     | Ignition deployment                                                                    | Not run (not permitted)              |

## 6. Documentation and recorded decisions

- [README.md](../../README.md), [CLAUDE.md](../../CLAUDE.md): project rules, security invariants, environment gotchas.
- [packages/contracts/README.md](../../packages/contracts/README.md): hash definitions, roles, gas figures, Sepolia deployment procedure.
- [apps/web/e2e/README.md](../../apps/web/e2e/README.md): E2E stack, projects, troubleshooting.
- **Approved architecture decisions** (from the original plan, verified in code):
  - custodial issuer wallet;
  - a separate admin wallet;
  - Postgres job queue with an in-process worker;
  - PDFs stored in Postgres;
  - immutable certificates (corrections by revoke and reissue);
  - configuration-driven single chain (Sepolia intended);
  - no personal data on-chain.

## 7. Git state at audit time [Run]

- Branch `main`, one commit (`4eb93d7`).
- **Uncommitted, preserved:** M5 Phase 1 (public verification API, verification events, HMAC IP hashing, 90-day retention). That is 9 modified files plus 4 new ones: `apps/api/src/lib/privacy.ts`, `apps/api/src/modules/verification/`, `apps/api/test/verification.test.ts` and `packages/shared/src/schemas/verification.ts`. These files are included in all test runs reported here.
- The only files this audit added are the seven documents in `docs/audit/`. The contract coverage command also regenerates git-ignored output (`packages/contracts/coverage/`).
