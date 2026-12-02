# CertiChain

CertiChain lets institutions issue digital certificates as PDFs and anchor their cryptographic fingerprints on a public blockchain, so anyone can verify a certificate without trusting the issuer's server. Personal data never goes on-chain: only hashes and timestamps do.

|                        Public home                         |                           Verify a certificate                            |
| :--------------------------------------------------------: | :-----------------------------------------------------------------------: |
| ![Home](docs/implementation/w19-ui-redesign/home-dark.png) | ![Verification page](docs/implementation/w19-ui-redesign/verify-dark.png) |

|                     Institution dashboard (light)                     |                           Analytics (dark)                           |
| :-------------------------------------------------------------------: | :------------------------------------------------------------------: |
| ![Dashboard](docs/implementation/w19-ui-redesign/dashboard-light.png) | ![Analytics](docs/implementation/w19-ui-redesign/analytics-dark.png) |

_Screenshots use seeded test data only (fictional names, `.test` domains)._

## Features

- **Issuance:** single and bulk (CSV) certificates, rendered as PDFs with a QR code and a SHA-256 fingerprint; custodial (relayer) or wallet-signed (MetaMask) anchoring.
- **Certificate designer and templates:** built-in designs, a visual designer, template import, frozen template history.
- **Public verification:** by certificate ID, QR or PDF upload. The browser reads the registry contract directly. Revoked, expired, pending and demo records are labelled honestly.
- **Employer verification:** bulk checks (CSV) and a shareable proof.
- **Student wallet:** students claim certificates with a one-time link (verified email required), download PDFs and share proofs.
- **Skill badges and analytics:** off-chain badges with a snapshot at award time; institution analytics derived from real database records (no fabricated numbers).
- **Accounts and security:** roles (platform admin, institution admin, issuer, student), opaque DB sessions with `__Host-` cookies, origin checks, rate limits, lockout, MetaMask sign-in (EIP-4361), email verification and password recovery.
- **Blockchain Lab and Demo Mode:** a sandbox for trying the platform on a test chain without touching real records (see below).
- **Design system:** light and dark themes (system default, persisted), exact CertiChain brand assets, responsive layout, command palette (Ctrl/Cmd+K).

## Technology

| Layer     | Stack                                                                                   |
| --------- | --------------------------------------------------------------------------------------- |
| Web       | React 19, Vite, Tailwind CSS 4, shadcn/ui, TanStack Query, Recharts                     |
| API       | Node 22, Express, Prisma 7.10 (pg adapter), zod, PDF rendering, built-in SMTP client    |
| Database  | PostgreSQL 16+ (PDFs are stored in the database)                                        |
| Contracts | Solidity 0.8.28, OpenZeppelin 5, Hardhat 3 (`CertiChainRegistryV2`)                     |
| Chains    | BNB Smart Chain Testnet (97) for the public demo, local Hardhat (31337) for development |
| Tests     | Vitest, MSW, Playwright (Chromium; Edge/Firefox/WebKit/mobile profiles on demand)       |

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|static app| V[Vercel: apps/web]
  B -->|/api/* same origin| V
  V -->|rewrite /api| A[API + worker: apps/api]
  A --> D[(PostgreSQL)]
  A -->|anchor / revoke| C[(Registry contracts\nBSC Testnet 97)]
  B -->|read-only verification| C
  A -->|SMTP| M[Email provider]
  W[MetaMask] -->|sign-in and signed transactions| B
```

The API is one long-running process: it serves HTTP and runs the anchoring worker and housekeeping in-process, so it cannot run as serverless functions. Vercel hosts the static web app and proxies `/api/*`, which keeps the session cookie same-origin. Two registries exist: a **production** registry for real institutions and a separate **sandbox** registry used only by demo institutions. Records are never routed across them.

```text
apps/api            Express API, Prisma schema + migrations, PDF, blockchain worker
apps/web            React app (+ vercel.json for Vercel)
packages/shared     zod schemas, hashing, chain metadata, registry ABI (shared by web and API)
packages/contracts  Solidity registry contracts, Hardhat tests, deployment modules
docs/implementation Milestone notes, setup guides, deployment plan
```

## Local setup

Prerequisites: Node.js 22.12+, PostgreSQL 16+.

```bash
npm install
npm run db:setup        # creates apps/api/.env, the roles and databases (asks for the postgres password)
npm run db:migrate      # applies Prisma migrations
npm run db:seed         # system templates (+ platform admin when SEED_ADMIN_EMAIL/PASSWORD are set)
npm run dev             # API on :4000, web on :5173 (Vite proxies /api)
```

Optional local chain for anchoring: run a Hardhat node, deploy `npm run deploy:local -w @certichain/contracts`, then set the chain variables below. Without them, certificates stay _pending_ and the app says so.

### Environment configuration

Real values live in git-ignored `.env` files. Only the `*.env.example` files are tracked and they contain no secrets.

- API: [apps/api/.env.example](apps/api/.env.example): database, sessions, rate limits, wallet sign-in, blockchain (`CHAIN_*`, `REGISTRY_ADDRESS`, `ISSUER_PRIVATE_KEY`, `ATTESTER_PRIVATE_KEY`), sandbox (`SANDBOX_*`), Demo Mode, email (`MAIL_TRANSPORT`, `SMTP_*`).
- Web: [apps/web/.env.example](apps/web/.env.example): public `VITE_*` values only (chain id, RPC, registry addresses). Never put secrets in them.
- Email: [docs/implementation/email-setup.md](docs/implementation/email-setup.md). `console` delivery is **simulated** (nothing is sent) and is treated as disabled in production.

### Database migrations

```bash
npm run db:migrate                          # development (prisma migrate dev)
npm run db:deploy -w @certichain/api        # production (prisma migrate deploy)
```

Schema changes always go through migrations (CHECK constraints, partial indexes and triggers live in migration SQL).

### Blockchain configuration

| Role                 | Variables                                                                                                                                                      |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production registry  | `CHAIN_ID`, `CHAIN_RPC_URL`, `REGISTRY_ADDRESS`, `ISSUER_PRIVATE_KEY` (relayer), `ATTESTER_PRIVATE_KEY`                                                        |
| Sandbox registry     | `SANDBOX_CHAIN_ID`, `SANDBOX_RPC_URL`, `SANDBOX_REGISTRY_ADDRESS`, `SANDBOX_ISSUER_PRIVATE_KEY`, `SANDBOX_ATTESTER_PRIVATE_KEY`, `DEMO_AUTHORIZER_PRIVATE_KEY` |
| Browser verification | `VITE_CHAIN_ID`, `VITE_CHAIN_RPC_URL`, `VITE_REGISTRY_ADDRESS`, `VITE_EXTRA_REGISTRIES`                                                                        |

Keys must be testnet-only, distinct from each other, and never committed. Contract deployment is documented in [docs/implementation/bsc-testnet-sandbox-guide.md](docs/implementation/bsc-testnet-sandbox-guide.md).

## Demo Mode

Demo Mode is server-side only (`DEMO_MODE_ENABLED`, default `false`; requires a test chain). New institutions are approved automatically and everything they create is labelled **Demo** (banner, PDF, public verification). Demo records live on the sandbox registry, demo names cannot copy real institutions, and clients can never set the demo flag. With it off, registrations stay pending until a platform admin approves them.

## Testing

```bash
npm run check                       # typecheck + lint + format + unit/integration tests
npm test -w @certichain/contracts   # contract tests
npm run test:e2e                    # Playwright (own stack: ports 4101/5181/8549, certichain_e2e_test DB)
```

Last full run (W19.2): contracts 76, API 417, web 230, end-to-end 104, all passing. End-to-end tests use simulated wallets; real MetaMask, other browsers and phones are manual checks. API tests use a real `*_test` PostgreSQL database and a local Hardhat node on :8547.

## Deployment

The web app deploys to Vercel; the API and its worker need an always-on host (Vercel functions cannot run them). The full plan, exact settings, variable checklist, costs and approval gates are in [docs/implementation/w20-deployment.md](docs/implementation/w20-deployment.md). Files: [apps/web/vercel.json](apps/web/vercel.json), [render.yaml](render.yaml).

## Known limitations

- Blockchain: testnet only. No mainnet support is claimed; the production-role registry on BSC Testnet must be deployed before a public demo (see the deployment doc).
- Email: real SMTP delivery and DNS authentication (SPF/DKIM/DMARC) depend on the provider you configure and must be tested after deployment.
- Wallets: only MetaMask is supported by design. Real-extension, Safari/Firefox/Edge and phone behaviour is checked manually.
- The logo exists as the supplied raster artwork; very large uses would soften.
- Certificate QR codes embed the deployment's public URL at issuance time and PDFs are immutable once anchored, so fix the public domain before issuing certificates people will scan.
- Local Hardhat state is in memory; restarting the node loses its certificates unless they are re-anchored.

## Documentation

[Progress log](docs/implementation/progress.md) · [W19 checklist](docs/implementation/w19-checklist.md) · [UI redesign](docs/implementation/w19-ui-redesign.md) · [Email setup](docs/implementation/email-setup.md) · [Dependency audit](docs/implementation/dependency-audit.md) · [Deployment](docs/implementation/w20-deployment.md)
