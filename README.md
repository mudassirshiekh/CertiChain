# CertiChain

**Blockchain-anchored digital certificates that anyone can verify, without trusting the issuer's server.**

|                              Live app                              |                                        Live API                                         |                         Source                         |
| :----------------------------------------------------------------: | :-------------------------------------------------------------------------------------: | :----------------------------------------------------: |
| [certichain-three.vercel.app](https://certichain-three.vercel.app) | [certichain-api-y36t.onrender.com](https://certichain-api-y36t.onrender.com/api/health) | [GitHub](https://github.com/mudassirshiekh/CertiChain) |

|                        Public home                         |                           Verify a certificate                            |
| :--------------------------------------------------------: | :-----------------------------------------------------------------------: |
| ![Home](docs/implementation/w19-ui-redesign/home-dark.png) | ![Verification page](docs/implementation/w19-ui-redesign/verify-dark.png) |

|                     Institution dashboard (light)                     |                           Analytics (dark)                           |
| :-------------------------------------------------------------------: | :------------------------------------------------------------------: |
| ![Dashboard](docs/implementation/w19-ui-redesign/dashboard-light.png) | ![Analytics](docs/implementation/w19-ui-redesign/analytics-dark.png) |

_Screenshots use seeded test data only (fictional names, `.test` domains)._

## 1. Problem

Certificates are easy to forge, slow to verify, and usually depend on contacting the issuing institution. Employers cannot cheaply check a PDF, and putting personal data on a public ledger would be a privacy failure.

## 2. Solution and key features

CertiChain issues certificates as PDFs, computes cryptographic fingerprints and anchors **only the hashes and timestamps** on a public blockchain. Verification reads the blockchain directly from the browser.

- **Issuance:** single and bulk (CSV); PDF with QR code and SHA-256 fingerprint; server-signed (relayer) or wallet-signed (MetaMask) anchoring.
- **Designer and templates:** built-in designs, a visual designer, template import, frozen template history.
- **Public verification:** by certificate ID, QR or PDF upload. Revoked, expired, pending and **Demo** records are labelled honestly and never shown as valid.
- **Blockchain Proof Explorer, Blockchain Lab and employer bulk verification** (CSV) with shareable proofs.
- **Student wallet:** one-time claim links (verified email required), PDF download, proofs, skill badges.
- **Analytics:** institution statistics derived from real records only.
- **Security:** roles (platform admin, institution admin, issuer, student), opaque DB sessions with `__Host-` cookies, origin checks, rate limits, lockout, MetaMask sign-in (EIP-4361), email verification and password recovery.
- **Sharing:** LinkedIn (profile and share), WhatsApp, native share with clipboard fallback, achievement card, QR download. Personal details are opt-in; Demo, revoked, expired and pending certificates keep the actions visible but locked.
- **Design:** light and dark themes (system default, persisted), responsive, command palette (Ctrl/Cmd+K).

## 3. Technology and architecture

| Layer     | Stack                                                                                |
| --------- | ------------------------------------------------------------------------------------ |
| Web       | React 19, Vite, Tailwind CSS 4, shadcn/ui, TanStack Query, Recharts                  |
| API       | Node 22, Express, Prisma 7.10 (pg adapter), zod, PDF rendering, built-in SMTP client |
| Database  | PostgreSQL (PDFs are stored in the database)                                         |
| Contracts | Solidity 0.8.28, OpenZeppelin 5, Hardhat 3 (`CertiChainRegistryV2`)                  |
| Chain     | BNB Smart Chain Testnet (97); local Hardhat (31337) for development                  |
| Hosting   | Vercel (web), Render (API + worker), Render PostgreSQL, Brevo (SMTP)                 |
| Tests     | Vitest, MSW, Playwright                                                              |

```mermaid
flowchart LR
  B[Browser] -->|static app| V[Vercel: apps/web]
  B -->|/api/* same origin| V
  V -->|rewrite /api| A[API + worker on Render]
  A --> D[(PostgreSQL)]
  A -->|anchor / revoke| C[(Registries on BSC Testnet 97)]
  B -->|read-only verification| C
  A -->|SMTP| M[Brevo]
  W[MetaMask] -->|sign-in, signed transactions| B
```

The API is one long-running process (HTTP plus the anchoring worker), so it runs on Render, not as serverless functions. Vercel proxies `/api/*`, which keeps the session cookie same-origin.

```text
apps/api            Express API, Prisma schema + migrations, PDF, blockchain worker
apps/web            React app (+ vercel.json)
packages/shared     zod schemas, hashing, chain metadata, registry ABI
packages/contracts  Solidity registry, Hardhat tests, deployment modules and scripts
docs/implementation Milestone notes, setup guides, deployment report
```

## 4. Blockchain architecture and privacy

- **On-chain:** only the certificate's hashes, the issuer id hash and timestamps. **Never** names, emails, grades or PDFs.
- **Two registries (both on chain 97):** a **production-role** registry for real institutions (`0x6608CB3bee68cEc5dC21A04A5eAf89f3d90AFe42`) and a separate **sandbox** registry used only by Demo institutions (`0x51e3118aD088fd65FC8C43312D93552866D56a64`). Records are never routed across them, keys are distinct, and the API fails closed if the isolation check fails.
- **Roles:** admin (key kept offline), relayer (API hot wallet), issuer manager (a MetaMask wallet that approves institution wallets), attester (co-signs wallet-issued batches).
- **Trust model:** the backend independently verifies chain transactions (receipt, calldata, events, state) before changing any certificate status; wallet ownership alone never grants roles.
- **Demo Mode:** server-side only. New institutions are auto-approved and everything they create is labelled **Demo**; it never counts as a valid credential.
- **Testnet only.** Nothing here uses mainnet or real value.

## 5. Live project and evidence

| Item                  | Link                                                                                                                                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend              | https://certichain-three.vercel.app                                                                                                                                                                                              |
| Backend health        | https://certichain-api-y36t.onrender.com/api/health                                                                                                                                                                              |
| Sample verification   | https://certichain-three.vercel.app/verify/CC-S35X-GJRC-97BC-V86B                                                                                                                                                                |
| Sample BSC Testnet tx | [0x5d221c67…6680bd](https://testnet.bscscan.com/tx/0x5d221c67d6b7914e4fbe36e6cf7d91017d662b2093fd5abf05d1f4967a6680bd)                                                                                                           |
| Production registry   | [0x6608…Fe42](https://testnet.bscscan.com/address/0x6608CB3bee68cEc5dC21A04A5eAf89f3d90AFe42) (deploy tx [0x66e3d533…66e9c3](https://testnet.bscscan.com/tx/0x66e3d533e7a49946859eb6295c71b9a8a6d11b454b705b92cd445a49ff66e9c3)) |
| Sandbox registry      | [0x51e3…6a64](https://testnet.bscscan.com/address/0x51e3118aD088fd65FC8C43312D93552866D56a64)                                                                                                                                    |

The sample certificate is a **Demo (sandbox)** record issued from the hosted app: it verifies as registered, and by design is not presented as a real credential.

## 6. Local setup

Prerequisites: Node.js 22.12+, PostgreSQL 16+.

```bash
npm install
npm run db:setup        # creates apps/api/.env, roles and databases (asks for the postgres password)
npm run db:migrate
npm run db:seed         # system templates (+ platform admin when SEED_ADMIN_EMAIL/PASSWORD are set)
npm run dev             # API :4000, web :5173 (Vite proxies /api)
```

- Environment: [apps/api/.env.example](apps/api/.env.example) and [apps/web/.env.example](apps/web/.env.example). Real `.env` files are git-ignored; web `VITE_*` values are public.
- Optional local chain: run a Hardhat node and `npm run deploy:local -w @certichain/contracts`. Without chain settings, certificates stay _pending_ and the app says so.
- `npm run audit:secrets` scans exactly what git would stage and never prints values. Email: [email-setup.md](docs/implementation/email-setup.md) (`console` mode is simulated).
- Deployment (Vercel + Render + registries): [w20-deployment.md](docs/implementation/w20-deployment.md).

## 7. Hackathon demonstration walkthrough

1. Open the app (Render may need about a minute to wake: open `/api/health` first).
2. Show **public verification** of the sample certificate, then the BscScan transaction and the **Blockchain Proof Explorer**.
3. Register an institution (auto-approved as **Demo**), confirm the email (Brevo), link MetaMask.
4. Issue a certificate: it is anchored by the server-side relayer on BSC Testnet; download the PDF, scan the QR, verify publicly.
5. Open the share panel: the actions are locked for Demo records by design; copy the link and download the QR.
6. Toggle light/dark, open the command palette, show analytics.

## 8. Testing and results

| Check                               | Result                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts (Hardhat)                 | 76 passing                                                                                                                                                                                                                                                                                          |
| API (real `*_test` PostgreSQL)      | 417 passing at the W19.2 full run, plus 3 new config tests (focused run: 9/9 in that file)                                                                                                                                                                                                          |
| Web unit/integration                | 230 passing (W19.2 full run)                                                                                                                                                                                                                                                                        |
| End-to-end (Playwright, one worker) | 104 passing (W19.2 full run) on an isolated stack                                                                                                                                                                                                                                                   |
| Sharing                             | 13 unit + 8 isolated browser tests + 1 additional LinkedIn test: all passing                                                                                                                                                                                                                        |
| Hosted acceptance                   | Passed manually: admin sign-in, institution registration and Demo approval, Brevo SMTP delivery and email verification, MetaMask wallet linking, server-signed sandbox issuance, real BSC Testnet transaction with BscScan confirmation, Proof Explorer, PDF download, QR scan, public verification |
| Static checks                       | Typecheck, lint, format and production build pass; secret audit passes                                                                                                                                                                                                                              |

Full details: [progress.md](docs/implementation/progress.md), [w19-checklist.md](docs/implementation/w19-checklist.md), [w20-deployment.md](docs/implementation/w20-deployment.md).

## 9. Known limitations and manual checks

- **Render free tier:** the service sleeps after 15 idle minutes. The first request takes about a minute, and the anchoring worker only runs while the service is awake (queued jobs resume on wake).
- **Database expiry:** the free Render PostgreSQL **expires on 1 January 2027**; data and stored PDFs are lost after that unless it is upgraded or exported.
- **Testnet only:** BSC Testnet tokens have no value, public RPCs are rate-limited, no mainnet support is claimed.
- **Demo restrictions are intentional:** Demo certificates can be verified, but cannot be promoted as achievements.
- **Not tested:** real LinkedIn/WhatsApp posting, the mobile native share sheet, and sharing from a hosted **non-demo** institution (needs Demo Mode off and the sandbox settings removed). Real MetaMask extension and phone flows, Edge/Firefox/Safari and printing are manual checks. End-to-end tests use simulated wallets.
- **Email:** delivery verified with Brevo SMTP; SPF/DKIM/DMARC depend on the sender domain you configure.
- **Public URL:** certificate QR codes embed the deployment URL at issuance and PDFs are immutable once anchored; do not change the domain after issuing.
- Preview deployments on Vercel are rejected by the API origin check by design.
- The logo exists as the supplied raster artwork; very large uses would soften.

## Documentation

[Progress log](docs/implementation/progress.md) · [W19 checklist](docs/implementation/w19-checklist.md) · [UI redesign](docs/implementation/w19-ui-redesign.md) · [Email setup](docs/implementation/email-setup.md) · [Dependency audit](docs/implementation/dependency-audit.md) · [Deployment](docs/implementation/w20-deployment.md)
