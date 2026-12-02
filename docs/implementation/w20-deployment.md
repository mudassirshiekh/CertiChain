# W20: Vercel deployment and GitHub delivery (preparation)

Status (final, 2 Dec 2026): **W20 deployment complete**. Frontend, API, database, both registries and email are live; essential acceptance tests passed (section 18). Sections 1-17 are the preparation record.

## 1. Verdict

| Question                                                        | Answer                                                                                                                                                |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can the **web app** run on Vercel without losing functionality? | Yes. Static Vite build; deep links via a rewrite; `/api/*` proxied to the API.                                                                        |
| Can the **whole app** (API + worker) run on Vercel?             | **No.** Not without removing or re-architecting the background worker, which was explicitly ruled out.                                                |
| Recommended hosting                                             | **Vercel** (web) + **Render** paid web service (API + worker, one always-on instance) + **Render Postgres** (same region). About $13/month (confirm). |
| Blocker for a working public BSC Testnet demo                   | A **production-role registry** does not exist on chain 97 yet (only the sandbox one does). Needs your approval to deploy (section 8).                 |

## 2. Assessment against the actual code

| Concern                         | Finding (evidence)                                                                                                                                                                                                                                                | Consequence                                                                                                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Background blockchain worker    | `apps/api/src/server.ts` calls `startWorker()`; `worker/index.ts` runs a `setInterval` tick every `WORKER_INTERVAL_SECONDS` (5 s) to anchor, confirm and reclaim jobs; hourly housekeeping runs in the same process.                                              | Needs a persistent process. Vercel Functions are request-scoped and end after their duration limit (Hobby 300 s max; docs steer long work to Vercel Workflows, which would be a rewrite). |
| Certificate generation / PDFs   | PDFs are rendered in-process and stored in PostgreSQL (`CertificateFile.content Bytes`, template assets too). No local disk storage.                                                                                                                              | No object-storage service is needed. Database size grows with PDFs (about 50-300 KB each).                                                                                                |
| Express compatibility           | One `createApp()` Express app; could be wrapped as a function, but see worker above. Also uses in-memory rate limiters and a hot relayer key with nonce sequencing, which assume a single long-lived instance.                                                    | Run **exactly one** API instance. Do not scale horizontally.                                                                                                                              |
| Database pooling                | `PrismaPg` with a `pg` pool (default max 10) in a long-lived process; migrations use `prisma migrate deploy`. No extensions are required (no `CREATE EXTENSION` in any of the 19 migrations).                                                                     | Any plain PostgreSQL 16+ works. A serverless pooler is not needed for a single long-lived API.                                                                                            |
| Sessions and cookies            | Opaque DB sessions; cookie `__Host-cc_session` (`Secure`, `HttpOnly`, `SameSite=Lax`, no `Domain`) in production; unsafe requests need an allowed `Origin` (`WEB_ORIGIN`).                                                                                        | The browser must see **one origin**. A cross-site API domain would never receive the cookie. Solution: Vercel rewrite `/api/*` to the API host (section 4).                               |
| API routing and CORS            | Web uses relative `/api` when `VITE_API_URL` is empty. CORS is `origin: WEB_ORIGIN, credentials: true`.                                                                                                                                                           | Leave `VITE_API_URL` empty on Vercel. Same-origin means CORS is not exercised.                                                                                                            |
| Proxy trust (found and fixed)   | `app.set('trust proxy', 1)` was hard-coded. Behind Vercel plus the host's load balancer there are two proxies, so `req.ip` would be Vercel's address for **every** visitor: shared rate-limit buckets (login lockouts for everyone) and wrong verifier-IP hashes. | New env `TRUST_PROXY_HOPS` (default 1, unchanged behaviour). Set `2` in this topology.                                                                                                    |
| Email                           | Built-in SMTP client (no HTTP-API providers). Many hosts block SMTP ports: Render **free** web services have blocked 25/465/587 since 26 Sep 2025 (paid instances regain 465/587); Railway restricts them on lower plans; Fly.io allows them.                     | Use a paid Render instance (or Fly.io) and an SMTP provider reachable on 587/465.                                                                                                         |
| Wallet auth and tx confirmation | SIWE challenges are stored in the DB and bound to the request `Origin`/`APP_URL`; wallet-signed jobs are confirmed by the API reading the chain (receipt, calldata, events, state). Neither depends on the serving platform.                                      | Works behind the proxy once `WEB_ORIGIN`/`APP_URL` equal the Vercel production domain.                                                                                                    |
| Proxy limits                    | Vercel waits up to 120 s for the first byte from an external origin. Longest API calls here (PDF render, receipt checks) are seconds.                                                                                                                             | No known issue. The request-body limit of proxied rewrites was not documented in what I found; the API caps JSON bodies at 1 MB; test one PDF upload and one bulk CSV after deploy.       |

Sources checked on 2 Dec 2026: Vercel [rewrites to external origins](https://vercel.com/docs/routing/rewrites), [CDN origin timeout](https://vercel.com/changelog/cdn-origin-timeout-increased-to-two-minutes), [function limits](https://vercel.com/docs/functions/limitations), [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite), [monorepos](https://vercel.com/docs/monorepos); Render [SMTP change](https://render.com/changelog/free-web-services-will-no-longer-allow-outbound-traffic-to-smtp-ports) and [free tier](https://render.com/docs/free); [Neon free plan](https://neon.com/faqs/free-plan-limits-and-quotas); Supabase [pooling](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits); [Fly.io pricing](https://fly.io/docs/about/pricing/); [Railway plans](https://docs.railway.com/pricing/plans).

## 3. Recommended architecture

```mermaid
flowchart LR
  U[Browser] -->|https://your-project.vercel.app| V[Vercel static: apps/web]
  U -->|/api/*| V
  V -->|rewrite| R[Render web service: API + worker x1]
  R -->|private network| P[(Render Postgres)]
  R -->|anchor / revoke / confirm| C[(BSC Testnet 97: production + sandbox registries)]
  U -->|read-only verify| C
  R -->|SMTP 587| E[SMTP provider]
```

Alternatives considered:

| Option                                            | Cost (approx.)                | Verdict                                                                                                                                                                                                                       |
| ------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Recommended:** Render Starter + Render Postgres | about $7 + about $6 per month | Simplest (Blueprint from GitHub, no Docker), always-on, SMTP allowed, private DB network, no TLS surprises.                                                                                                                   |
| Render **free** web service                       | $0                            | Rejected: sleeps after 15 idle minutes (worker stops) and blocks SMTP ports.                                                                                                                                                  |
| Fly.io Machine (1 GB) + Supabase free DB          | about $4-8 + $0               | Cheapest viable, but needs a Dockerfile (not prepared), CLI deploys, Supabase's pooler needs TLS tuning, 500 MB cap, and the free project pauses after a week of low activity.                                                |
| Neon **free** as the database                     | $0                            | Not recommended: the worker polls every 5 s, so the compute never suspends; 0.25 CU x about 730 h is about 180 CU-hours (my estimate) against the 100 CU-hour free allowance, so it would run out mid-month. Paid Neon works. |
| Railway Hobby                                     | about $5 + usage              | SMTP is blocked below Pro, so email would need a different mechanism. Not recommended.                                                                                                                                        |

## 4. Exact Vercel configuration

Prepared in [apps/web/vercel.json](../../apps/web/vercel.json) and [apps/web/scripts/vercel-config.mjs](../../apps/web/scripts/vercel-config.mjs).

| Setting                                            | Value                                                                                                                        | Where                                        |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Framework preset                                   | Vite                                                                                                                         | vercel.json                                  |
| Root Directory                                     | `apps/web`                                                                                                                   | **Dashboard** (cannot be set in vercel.json) |
| Include source files outside of the Root Directory | **Enabled** (needed for `packages/shared` and the root lockfile)                                                             | **Dashboard**                                |
| Node.js version                                    | 22.x                                                                                                                         | **Dashboard** (Settings, General)            |
| Install command                                    | `cd ../.. && npm ci`                                                                                                         | vercel.json                                  |
| Build command                                      | `node scripts/vercel-config.mjs check && npm run build` (runs `tsc --noEmit && vite build`)                                  | vercel.json                                  |
| Output directory                                   | `dist`                                                                                                                       | vercel.json                                  |
| Rewrites (in order)                                | `/api/:path*` to `https://<api-origin>/api/:path*`, then `/(.*)` to `/index.html` (deep links)                               | vercel.json                                  |
| Headers                                            | nosniff, `X-Frame-Options: DENY`, strict-origin referrer, camera/microphone/geolocation off; immutable cache for `/assets/*` | vercel.json                                  |
| Environment variables (Production **and** Preview) | section 6.2                                                                                                                  | **Dashboard**                                |

**One value must be filled in before the first deploy:** `vercel.json` cannot read environment variables, so the API origin is written once with `node apps/web/scripts/vercel-config.mjs set https://<your-render-service>.onrender.com` and committed. Until then the build fails on purpose ("still has the API origin placeholder") so a broken proxy can never go live. Vercel serves real files (`/assets/*`, `/brand/*`, favicons) before applying the SPA rewrite, so a browser refresh on `/certificates`, `/verify/...`, `/claim/...` etc. loads `index.html` and the router takes over.

Preview deployments get different domains that are not in `WEB_ORIGIN`, so their API calls are rejected by the origin check by design. Demo only from the **production** domain.

## 5. External accounts you need

| Account                                                      | Purpose                       | Cost                                | Card?      |
| ------------------------------------------------------------ | ----------------------------- | ----------------------------------- | ---------- |
| GitHub                                                       | repository for the supervisor | free                                | no         |
| Vercel (Hobby)                                               | web app                       | free (personal, non-commercial use) | no         |
| Render                                                       | API + worker + Postgres       | about $13/month                     | yes        |
| SMTP provider (Brevo, Mailjet, SES, Gmail app password, ...) | real email                    | free tiers exist (confirm limits)   | usually no |
| BNB Chain testnet faucet                                     | test BNB for the new registry | free                                | no         |
| Optional: BscScan (etherscan.io) key                         | contract verification         | free                                | no         |

## 6. Environment variables

Names come from [apps/api/src/config/env.ts](../../apps/api/src/config/env.ts). Secrets go only into the host's secret store, never into git. Values below are guidance, not real values.

### 6.1 API (Render)

| Variable                                                                                                                   | Req.           | Secret                      | Value / note                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------- | -------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                                                                                 | yes            | no                          | `production`                                                                                                                                                                     |
| `NODE_VERSION`                                                                                                             | yes            | no                          | `22`                                                                                                                                                                             |
| `DATABASE_URL`                                                                                                             | yes            | yes                         | Render injects the internal connection string (render.yaml `fromDatabase`).                                                                                                      |
| `WEB_ORIGIN`                                                                                                               | yes            | no                          | The Vercel **production** URL, e.g. `https://<project>.vercel.app` (comma-separate extra origins).                                                                               |
| `APP_URL`                                                                                                                  | yes            | no                          | Same URL. Printed in PDFs, QR codes and emails; must be public https.                                                                                                            |
| `TRUST_PROXY_HOPS`                                                                                                         | yes            | no                          | `2` (Vercel plus Render).                                                                                                                                                        |
| `VERIFICATION_IP_HMAC_SECRET`                                                                                              | yes            | yes                         | 32+ chars: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Rotating it unlinks old hashes.                                                           |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`                                                                                  | yes            | yes                         | First platform administrator (the seed also installs the system templates). Strong password (10+ chars).                                                                         |
| `MAIL_TRANSPORT`                                                                                                           | yes            | no                          | `smtp` (`console` is simulated and treated as disabled in production)                                                                                                            |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`                                                        | yes            | `SMTP_USER`/`SMTP_PASSWORD` | Port 587 with `SMTP_SECURE=false` (STARTTLS) or 465 with `SMTP_SECURE=true`; `SMTP_REQUIRE_TLS=true` (default). `MAIL_FROM` must be a sender the provider has verified.          |
| `CHAIN_ID`                                                                                                                 | yes            | no                          | `97`                                                                                                                                                                             |
| `CHAIN_RPC_URL`                                                                                                            | yes            | no                          | BSC Testnet RPC (e.g. the official `data-seed-prebsc-1-s1.bnbchain.org:8545`)                                                                                                    |
| `REGISTRY_ADDRESS`, `REGISTRY_DEPLOY_BLOCK`                                                                                | yes            | no                          | **Production-role registry** on chain 97 (section 8)                                                                                                                             |
| `ISSUER_PRIVATE_KEY`                                                                                                       | yes            | **yes**                     | Relayer hot wallet, `RELAYER_ROLE` on the production registry. Testnet only.                                                                                                     |
| `ATTESTER_PRIVATE_KEY`                                                                                                     | yes            | **yes**                     | Platform co-signer (`ATTESTER_ROLE`). Different key.                                                                                                                             |
| `LOGS_RPC_URL`                                                                                                             | optional       | no                          | An RPC that allows `eth_getLogs` (official BNB nodes refuse it); chain 97 defaults to publicnode.                                                                                |
| `WALLET_SIGNING_ENABLED`, `WALLET_AUTH_CHAIN_IDS`                                                                          | yes            | no                          | `true`, `97` (31337 is refused in production)                                                                                                                                    |
| `DEMO_MODE_ENABLED`                                                                                                        | yes            | no                          | `true` for the supervisor demo (labelled sandbox records); `false` makes registrations wait for admin approval.                                                                  |
| `SANDBOX_CHAIN_ID`, `SANDBOX_RPC_URL`, `SANDBOX_REGISTRY_ADDRESS`, `SANDBOX_REGISTRY_DEPLOY_BLOCK`, `SANDBOX_LOGS_RPC_URL` | with Demo Mode | no                          | Existing sandbox registry `0x51e3...6a64` on chain 97 (address is public; deploy block is in `ignition/deployments/sandbox-bsc-testnet/journal.jsonl`).                          |
| `SANDBOX_ISSUER_PRIVATE_KEY`, `SANDBOX_ATTESTER_PRIVATE_KEY`, `DEMO_AUTHORIZER_PRIVATE_KEY`                                | with Demo Mode | **yes**                     | The sandbox relayer, attester and **manager** keys from your git-ignored `.sandbox-wallets.local.json`. You paste them into Render yourself; I never read that file.             |
| `DEMO_AUTO_AUTHORIZE_WALLETS`                                                                                              | optional       | no                          | `false` by default. `true` lets demo institutions' wallet requests be authorised automatically on the sandbox registry (needed to demo wallet issuance without a human manager). |
| Defaults worth knowing                                                                                                     |                |                             | `SESSION_TTL_HOURS=168`, `LOGIN_MAX_FAILED_ATTEMPTS=5`, rate limits on, `CHAIN_CONFIRMATIONS=1`, `WORKER_INTERVAL_SECONDS=5`.                                                    |

Startup refuses unsafe combinations (same key in two roles, sandbox equal to production, Demo Mode off a test chain, non-https `APP_URL`, local chain in production, missing HMAC secret). `apps/api/test/env-guards.test.ts` now includes a test that the documented production set above is accepted.

### 6.2 Web (Vercel, Production and Preview)

| Variable                | Value                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_API_URL`          | **leave unset** (same-origin `/api`)                                                                                           |
| `VITE_CHAIN_ID`         | `97`                                                                                                                           |
| `VITE_CHAIN_RPC_URL`    | public BSC Testnet RPC (visible to everyone; never a keyed private URL)                                                        |
| `VITE_REGISTRY_ADDRESS` | production-role registry address                                                                                               |
| `VITE_EXTRA_REGISTRIES` | `[{"chainId":97,"rpcUrl":"<public RPC>","registryAddress":"<sandbox registry>"}]` so public verification can read demo records |

No secret may ever use a `VITE_` prefix.

## 7. Database setup (isolated cloud database)

1. Create the database through the Blueprint (`certichain-db`, Postgres 16, same region as the API, private network only). It is **new and empty**: no local data is copied.
2. On every deploy Render runs the pre-deploy command from [render.yaml](../../render.yaml): `prisma migrate deploy` (all 19 migrations, including the CHECK constraints, partial indexes and triggers) and the idempotent seed (system templates, the platform admin from `SEED_ADMIN_*`). `SEED_DEMO` is not set and the seed refuses demo data in production.
3. `prisma generate` runs in the build (`prebuild`); `DATABASE_URL` must therefore exist at build time (Render provides it).
4. Safe demo data: after sign-in as platform admin, register a demo institution in the UI (Demo Mode labels everything). Nothing from the local database is migrated.
5. Backups: Render Postgres paid plans keep point-in-time backups; confirm retention on your plan. Never run `migrate reset` against this database.

## 8. Blockchain configuration (BNB Smart Chain Testnet, 97)

What exists today (read from the repository, not from the chain):

- **Sandbox registry** `CertiChainRegistryV2` at `0x51e3118aD088fd65FC8C43312D93552866D56a64` on chain 97, deployed with four dedicated sandbox wallets (admin, relayer, manager, attester) whose keys are only in your git-ignored `.sandbox-wallets.local.json`. Existing on-chain records stay valid and untouched.
- **No production-role registry on chain 97.** The "production" registry used in development is the local Hardhat chain 31337, which cannot be used publicly.

Why this blocks the demo: demo institutions route to the sandbox registry, but the API's isolation check (`registries.ts`) **fails closed (503)** unless a distinct production registry is also configured and readable, and the sandbox must not share a contract or keys with it. I did not weaken this, and the sandbox is not used as the production registry.

Required before a working public demo (**needs your approval; I have not done any of it**):

| Item                    | Detail                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New registry deployment | One `CertiChainRegistryV2` on chain 97 via `npm run deploy:bsc-testnet -w @certichain/contracts` with `ignition/parameters/bscTestnet.json` (copy of the `.example`, git-ignored). Cost: a few cents of free tBNB.                                                                                                                                         |
| Four **new** wallets    | `admin` (deployer; key stays on your machine, in the Hardhat keystore), `relayer` (`ISSUER_PRIVATE_KEY` on the server), `issuerManager` (your own MetaMask test wallet: the platform admin approves institution wallets in MetaMask, so the server never holds it), `attester` (`ATTESTER_PRIVATE_KEY`). None may equal a sandbox wallet or a Hardhat key. |
| Funding                 | Faucet tBNB for admin, relayer and your manager wallet (about 0.05 each).                                                                                                                                                                                                                                                                                  |
| Record the result       | Contract address and deploy block into `REGISTRY_ADDRESS` / `REGISTRY_DEPLOY_BLOCK` and the `VITE_*` values.                                                                                                                                                                                                                                               |
| Historical records      | **Not re-anchored.** The old on-chain sandbox records (for example the revoked CC-5P33...) remain verifiable on-chain, but the new database has no rows for them, so they will not appear in the app. Restoring them would need an explicit decision (re-anchoring or a targeted import); I will not do either unasked.                                    |

Alternative that avoids a second contract: a "demo-only" API mode that skips the production registry. That means changing the isolation design, so I did not do it. Say so if you want it.

Run a single API instance only (relayer nonce sequencing and in-memory rate limiters assume it).

## 9. Email and public URL

- Delivery is real only when `MAIL_TRANSPORT=smtp` and the SMTP variables are set. `console` writes the message to the log and is **simulated** (the app's health reports `email: "console"` and production treats it as disabled). `GET /api/health` after deploy must show `"email":"smtp"`.
- Links in verification, recovery and claim emails, certificate QR codes and public share links all use `APP_URL`. QR codes are embedded in each PDF at issuance and a PDF cannot change once anchored: **decide the final public domain first, then issue**. Use the stable production alias (or a custom domain), never a preview URL. Existing PDFs and fingerprints are never modified by this work.
- Provider choice for a demo: a free-tier SMTP service with a verified single sender is enough to deliver to the supervisor's inbox. For reliable inbox placement configure SPF/DKIM/DMARC on a domain you own (not testable from here). Gmail app-password SMTP also works but sends from a personal address.
- After deploy test: register, confirm email, forgot/reset password, claim a certificate, open a QR link on a phone.

## 10. Git repository status

| Item        | State                                                                                                                                                                                                                                                                                                |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Branch      | `main`, one commit (`4eb93d7`, "Initial commit ... M4"). Everything from M5 to W19.2 is **uncommitted** (about 246 changed/untracked paths).                                                                                                                                                         |
| Remote      | **None configured.** No URL was invented; nothing to overwrite.                                                                                                                                                                                                                                      |
| Author      | Commits will carry the Git identity configured here (name and e-mail). A GitHub push publishes that e-mail; consider a GitHub no-reply address before the first push. The existing initial commit already contains the configured e-mail; rewriting it is possible (no remote yet) but is your call. |
| Git history | Scanned: only `.env.example` files were ever tracked; no keys, credentials or `.env` files.                                                                                                                                                                                                          |

### Secret and sensitive-file audit (before staging anything)

- Scope: all 482 files git would stage (483 with this document) (tracked + untracked, minus `.gitignore`), plus the committed history.
- Ignored and **not** staged: `apps/api/.env`, `apps/web/.env`, `apps/web/.env.local`, `.sandbox-wallets.local.json`, `packages/contracts/ignition/parameters/bscTestnetSandbox.json`, `ignition/deployments/chain-31337/`, `apps/web/e2e/.auth`, `.logs`, `test-results`, `dist`, `coverage`, generated Prisma client.
- Findings: no private keys, database passwords, SMTP credentials or tokens in stageable files. Eight 64-hex keys appear in `apps/api/test/chain.ts` and `vitest.config.ts`; each was derived to its address and is one of the public Hardhat development accounts (#0-#7). Hex strings in docs and the sandbox deployment journal are transaction hashes. E-mail addresses are `example.*`, `.test` or `.edu` fixtures. The only personal path is the repo location in one audit doc (no user name).
- Screenshots (`docs/implementation/w19-ui-redesign/`) were reviewed: seeded test data only (`@demo-university.test`, fictional names). Logs and private certificate data are not tracked.
- New safeguard: `npm run audit:secrets` ([scripts/audit-secrets.mjs](../../scripts/audit-secrets.mjs)) repeats this scan on demand, never prints values, and exits 1 on a finding (checked against a planted fake secret). Run it before every commit and push. `.gitignore` additionally blocks `.vercel/`, `*.pem`, `*.key` and `.env*.local`.
- Tracked project instructions (`CLAUDE.md`) contain engineering rules only, no secrets. Remove them from the commit if you prefer not to share them.

Suggested commit plan (when you approve): `git add -A`, run `npm run audit:secrets` and `npm run check`, then commit in a few logical commits or one "W5-W20" commit, then `git remote add origin <your URL>` and `git push -u origin main`.

## 11. README

[README.md](../../README.md) rewritten: overview, features, stack, Mermaid architecture, local setup, environment, migrations, blockchain, tests, deployment, Demo Mode, screenshots (test data only), known limitations.

## 12. Files prepared

New: `apps/web/vercel.json`, `apps/web/scripts/vercel-config.mjs`, `render.yaml`, `scripts/audit-secrets.mjs`, this document.
Changed: `README.md`, `.gitignore`, `eslint.config.js` (Node globals for the two scripts), `package.json` (`audit:secrets`), `apps/api/src/config/env.ts` and `apps/api/src/app.ts` (`TRUST_PROXY_HOPS`, default behaviour unchanged), `apps/api/test/env-guards.test.ts` (+3 tests), `apps/api/.env.example`, `apps/web/.env.example`, `docs/implementation/progress.md`.
No change to the schema, migrations, contracts, PDFs, fingerprints, routes, roles, UI or branding.

## 13. Validation performed

- Clean-tree build: copied exactly the 481 files git would stage into an empty folder, `npm ci` (lockfile) succeeded, web build produced `dist` with `index.html`, 103 assets, brand files and favicons; API build (`tsup`, includes `prisma generate`) succeeded. This proves nothing depends on ignored or local-only files.
- API production smoke boot of the built bundle (dummy unreachable DB, production env incl. `TRUST_PROXY_HOPS=2`): starts, `/api/health` returns 503 `degraded` (so Render's health check protects bad deploys), unsafe POST without `Origin` is 400 and with a foreign `Origin` 403.
- `vercel-config.mjs`: refuses the placeholder, http, local addresses and paths; accepts a valid origin (restored to the placeholder afterwards).
- Env guards: 9 tests pass (new: documented production set accepted, `TRUST_PROXY_HOPS` bounds, local chain and missing HMAC refused).
- Lint passes for the touched files. The full regression (827 tests) was not re-run: no application logic changed other than the proxy-hop setting.
- **Not verifiable locally** (first deploy will show): the Vercel proxy and deep links on a live domain, cookie issuance through the rewrite, real SMTP delivery, Render pre-deploy migration, BSC Testnet transactions from the cloud.

## 14. Remaining blockers

1. Production-role registry on chain 97 is missing (deployment and wallets need your approval).
2. External accounts and the API origin value (`vercel-config.mjs set`).
3. SMTP provider account and sender verification (DNS records optional but recommended).
4. Final public domain decision before issuing any certificate.
5. Historical sandbox certificates are not in the new database (by design, unless you choose otherwise).
6. W19.1 items unchanged: real SMTP delivery proof, fee backfill `--apply` (not run), local Hardhat state unrecoverable.

## 15. Costs and free-tier limits (approximate, confirm at checkout)

| Item               | Cost                                | Limits / notes                                                                                        |
| ------------------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Vercel Hobby       | $0                                  | Personal, non-commercial use; fair-use bandwidth; preview domains do not work with the API by design. |
| Render web Starter | about $7/month                      | 512 MB RAM, always on, SMTP 465/587 allowed. Free tier is unsuitable (sleeps, SMTP blocked).          |
| Render Postgres    | about $6/month (smallest paid plan) | Free Postgres expires after 30 days. Prices change: check render.com/pricing.                         |
| SMTP               | $0 on a free tier                   | Daily send caps apply.                                                                                |
| BSC Testnet        | $0                                  | Faucet tBNB has no value; public RPCs are rate-limited.                                               |
| GitHub             | $0                                  |                                                                                                       |
| **Total**          | **about $13/month**                 | Cheaper path: Fly.io plus Supabase free (about $4-8/month), with the caveats in section 3.            |

## 16. Exact next actions (each needs your explicit approval before I touch anything external)

1. Tell me whether to **commit** locally (and the commit style) and which e-mail identity to use. Then create an empty GitHub repository yourself and give me its URL; I will add the remote and push only after you say so.
2. Decide the **registry route**: deploy a production-role registry on chain 97 (recommended) or choose the demo-only alternative. For the deployment I will generate three new testnet wallets locally (git-ignored), tell you which addresses to fund from the faucet, and run the deployment only after your go-ahead.
3. Create the accounts in section 5. Send me nothing secret; paste secrets into the Render and Vercel dashboards yourself.
4. Choose the SMTP provider and the sender address.
5. After step 1-4: I run `vercel-config.mjs set <render url>`, you create the Render Blueprint from `render.yaml` and the Vercel project with the settings in section 4, set `APP_URL`/`WEB_ORIGIN` to the Vercel production URL, and I run a post-deploy checklist (health shows `email: smtp` and chain reachable, sign-up and email confirmation, wallet sign-in on chain 97, issue and anchor a demo certificate, public verification and QR on a phone, deep-link refresh).

## 17. W20.3: BSC Testnet production-role registry preparation (2 Dec 2026)

Prepared only. **No transaction was broadcast**, the sandbox registry, wallets, certificates and records were not touched (read-only balance queries only), no database was changed.

### 17.1 What was prepared

- [packages/contracts/scripts/production.mjs](../../packages/contracts/scripts/production.mjs), mirroring the sandbox helper. Commands (from `packages/contracts`): `npm run prod:wallets` (generate), `prod:params`, `prod:preflight` (read-only), `prod:simulate`, `deploy:bsc-testnet-production` (refuses without `--i-approve-broadcast`; checked).
- Wallets generated locally in `.production-wallets.local.json` at the repo root (**git-ignored**, keys never printed, `git check-ignore` confirmed; the secret audit still passes). They are random, not Hardhat development wallets, and not any sandbox wallet (checked).
- Deployment uses the existing `CertiChainRegistryV2` Ignition module with deployment id `production-bsc-testnet` (a record folder is created next to `sandbox-bsc-testnet`; public data only). `.gitignore` also covers `bscTestnet.json` (parameters).
- Local simulation: the real module deployed successfully on Hardhat's in-process network with throwaway addresses; the 76 contract tests already cover the role model (constructor refuses a relayer that is also admin or manager).

### 17.2 Gas (read from the live BSC Testnet RPC, 0.1 gwei)

Deployment: about 2.11 million gas = **0.00021 tBNB**. The constructor assigns all four roles, so there are **no extra role-configuration transactions**. Costs are small; the funding below is mostly headroom.

### 17.3 Wallets and funding (public addresses only)

| Role             | Address                                      | Purpose                                                                                        | Balance | Fund with                        |
| ---------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------- | -------------------------------- |
| admin (deployer) | `0xBa22d467Ba31E6a0BcB70706E7e80C0359cC57f9` | Deploys; `DEFAULT_ADMIN_ROLE`. Key stays on this PC only.                                      | 0       | **0.006 tBNB** (fee x2 + margin) |
| relayer          | `0x5aa5C53fbC6FBA985B733888147D0Fb4cebFf0B4` | `RELAYER_ROLE`; API hot wallet that pays anchoring gas (cloud secret `ISSUER_PRIVATE_KEY`).    | 0       | **0.03 tBNB**                    |
| attester         | `0xbA9537737269C8695397AcDa445Fe06020f835f9` | `ATTESTER_ROLE`; signs only, never sends (cloud secret `ATTESTER_PRIVATE_KEY`).                | 0       | none                             |
| manager (yours)  | **not set: your MetaMask test wallet**       | `ISSUER_MANAGER_ROLE`; you approve institution wallets in MetaMask. The server never holds it. | n/a     | 0.01 tBNB if it has less         |

Total from the faucet: about **0.046 tBNB**.

### 17.4 Are the existing testnet funds enough?

Existing sandbox balances (read-only): admin 0.0298, relayer 0.0300, manager 0.0300, attester 0 tBNB. They cover the sandbox's own needs and are **not** needed for production. The sandbox admin could technically lend 0.006 tBNB for the deployment, but I recommend the free faucet instead: it needs no transaction from the sandbox wallets and keeps the sandbox untouched. (If the faucet is unavailable, moving 0.006 from the sandbox admin leaves it 0.0238, still enough for its role.)

### 17.5 Cloud environment checklist for the registry

| Variable                                    | Source after deployment                                            |
| ------------------------------------------- | ------------------------------------------------------------------ |
| `REGISTRY_ADDRESS`, `REGISTRY_DEPLOY_BLOCK` | new registry address and its block (from the deployment record)    |
| `ISSUER_PRIVATE_KEY`                        | relayer key from `.production-wallets.local.json` (paste yourself) |
| `ATTESTER_PRIVATE_KEY`                      | attester key from the same file (paste yourself)                   |
| `CHAIN_ID`, `CHAIN_RPC_URL`, `LOGS_RPC_URL` | `97`, public BSC Testnet RPC, a log-capable RPC                    |
| `SANDBOX_*`, `DEMO_AUTHORIZER_PRIVATE_KEY`  | unchanged: existing sandbox registry `0x51e3...6a64` and its keys  |
| `VITE_CHAIN_ID`, `VITE_CHAIN_RPC_URL`       | `97`, public RPC                                                   |
| `VITE_REGISTRY_ADDRESS`                     | new production registry                                            |
| `VITE_EXTRA_REGISTRIES`                     | JSON with the sandbox registry                                     |

The complete list of all other variables is in section 6. The startup isolation check will confirm that no sandbox key holds a role on the new registry. Admin and manager keys are never given to the server.

### 17.6 Email: Brevo (free SMTP relay) option

- Eligibility: Brevo's current free plan advertises an SMTP relay with **300 emails/day and no credit card** ([Brevo free SMTP](https://www.brevo.com/free-smtp-server)). Plenty for a supervisor demo (verification, reset and claim emails).
- Hosting compatibility: CertiChain's built-in client speaks SMTP with STARTTLS (587) or implicit TLS (465), which a **paid** Render instance allows (free Render blocks them). No code change is needed.
- Settings (from Brevo's usual SMTP setup; confirm in your Brevo dashboard, SMTP & API page, because I could not confirm them in this session): `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`, `SMTP_REQUIRE_TLS=true`, `SMTP_USER=<your Brevo SMTP login>`, `SMTP_PASSWORD=<an SMTP key you create in Brevo>` (not your account password), `MAIL_FROM="CertiChain <your verified sender>"`, `MAIL_TRANSPORT=smtp`.
- You do: create the account, verify one sender address (Brevo only sends from verified senders), create the SMTP key, and paste the values into Render. I will not see them. Authenticating a domain (SPF/DKIM/DMARC) is optional but improves inbox placement.

### 17.7 Next action (needs you)

1. Send me the **public address of your MetaMask test wallet** (the manager).
2. Fund the three addresses above from the BNB Chain testnet faucet (admin 0.006, relayer 0.03, and your manager wallet if under 0.01).
3. Tell me when done. I then run `prod:preflight` (read-only), `prod:params`, and, **only after you say "deploy"**, `deploy:bsc-testnet-production -- --i-approve-broadcast` (one transaction, about 0.0002 tBNB), then record the address and block in this document and the checklist.

### 17.8 Funding executed (approved, 2 Dec 2026): READY TO DEPLOY

Faucets were unavailable, so three plain transfers on chain 97 were made from sandbox wallets (addresses, balances, chain id and absence of pending transactions revalidated first; sequential, each receipt confirmed; fee 0.0000021 tBNB each). No role, registry or certificate record changed.

| From                            | To                                 | Amount | Tx (BscScan Testnet)                                                                                                   |
| ------------------------------- | ---------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| sandbox admin `0x2ff3...Da7`    | production admin `0xBa22...57f9`   | 0.006  | [0x28a67a55...2f89](https://testnet.bscscan.com/tx/0x28a67a5525ee2445d5b407043ab179c1269cc4ac2d9f83be2fe1a5858b9f2f89) |
| sandbox relayer `0xd61a...0CA7` | production relayer `0x5aa5...f0B4` | 0.015  | [0x6eb19290...e41b](https://testnet.bscscan.com/tx/0x6eb192903047efdbc9814ed3b272ed2c708bdf452a811dd18c77c49befbce41b) |
| sandbox manager `0x5DF2...79C7` | production relayer `0x5aa5...f0B4` | 0.015  | [0x526136ab...9f95](https://testnet.bscscan.com/tx/0x526136ab922a7e6ef603b068e61009376c76864a0008fb02d8778474c4c19f95) |

Balances now: production admin 0.006, relayer 0.030, attester 0, manager (MetaMask) 0.0094. Sandbox reserves: admin 0.02378, relayer 0.01500, manager 0.01499, attester 0 (about 1,000 anchorings or approvals each; sufficient). Preflight: all checks pass, nothing sent. **READY TO DEPLOY**, awaiting separate explicit approval.

### 17.9 Production-role registry DEPLOYED (approved, 2 Dec 2026)

| Item                | Value                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Registry (chain 97) | [`0x6608CB3bee68cEc5dC21A04A5eAf89f3d90AFe42`](https://testnet.bscscan.com/address/0x6608CB3bee68cEc5dC21A04A5eAf89f3d90AFe42) |
| Deployment tx       | [`0x66e3d533...66e9c3`](https://testnet.bscscan.com/tx/0x66e3d533e7a49946859eb6295c71b9a8a6d11b454b705b92cd445a49ff66e9c3)     |
| Block / gas / fee   | 146071233 / 2,091,185 gas / 0.0002091185 tBNB (status success)                                                                 |
| Deployment id       | `production-bsc-testnet` (record in `ignition/deployments/`, public data only)                                                 |
| Sandbox registry    | `0x51e3118aD088fd65FC8C43312D93552866D56a64`, unchanged and distinct                                                           |

Verified read-only: contract code present (8,745 bytes); each of the four roles is held by exactly its intended wallet (admin `0xBa22...57f9`, relayer `0x5aa5...f0B4`, manager `0x76a8...4599`, attester `0xbA95...35f9`) and by no other production wallet; none of these wallets holds any role on the sandbox registry. The sandbox registry's code and its four certificates are unchanged (verdicts below). Only one transaction was sent (the deployment).

Note: the first deployment attempt failed Ignition validation before any transaction (the generic module defaults roles to extra deployer accounts). A dedicated module `CertiChainRegistryV2Production.ts` (no defaults, same contract and constructor, like the sandbox module) is now used by `production.mjs`.

Local configuration (git-ignored files; backups `apps/api/.env.bak-w20`, `apps/web/.env.local.bak-w20` hold the previous 31337 setup): API `CHAIN_ID=97`, official testnet RPC, `REGISTRY_ADDRESS`, `REGISTRY_DEPLOY_BLOCK=146071233`, relayer and attester keys from `.production-wallets.local.json` (never printed); sandbox variables unchanged; web `VITE_CHAIN_ID/RPC/REGISTRY` set. Dev services restarted: `/api/health` = ok, chain 97, registry `0x6608...Fe42`, `reachable: true`, no isolation errors. Side effect: the 7 dev-database certificates recorded on the local chain 31337 can no longer be routed while the API points at chain 97 (restore the `.bak-w20` files to work with them again).

Read-only verification of existing sandbox certificates (employer-portal path, official RPC): CC-5P33-62YH-3CNS-R2NH = **REVOKED**; CC-APNP-CXGS-9GUB-HS6V, CC-FNCS-ZX88-X3Y6-E22Z, CC-EXWC-Q9WY-Q4ZK-APT9 = **DEMO** (registered, never "valid").

### 17.10 Cloud environment configuration (no secret values)

Public values to enter (from this deployment): `CHAIN_ID=97`, `REGISTRY_ADDRESS=0x6608CB3bee68cEc5dC21A04A5eAf89f3d90AFe42`, `REGISTRY_DEPLOY_BLOCK=146071233`, `SANDBOX_CHAIN_ID=97`, `SANDBOX_REGISTRY_ADDRESS=0x51e3118aD088fd65FC8C43312D93552866D56a64`, `SANDBOX_REGISTRY_DEPLOY_BLOCK` (from the sandbox journal), `CHAIN_RPC_URL`/`SANDBOX_RPC_URL=https://data-seed-prebsc-1-s1.bnbchain.org:8545`, `VITE_CHAIN_ID=97`, `VITE_REGISTRY_ADDRESS=0x6608...Fe42`, `VITE_EXTRA_REGISTRIES=[{"chainId":97,"rpcUrl":"<public RPC>","registryAddress":"0x51e3...6a64"}]`.

Secrets you paste yourself (Render, never into git or chat): `ISSUER_PRIVATE_KEY` (production relayer), `ATTESTER_PRIVATE_KEY` (production attester), `SANDBOX_ISSUER_PRIVATE_KEY`, `SANDBOX_ATTESTER_PRIVATE_KEY`, `DEMO_AUTHORIZER_PRIVATE_KEY` (sandbox keys from `.sandbox-wallets.local.json`), `VERIFICATION_IP_HMAC_SECRET`, `SEED_ADMIN_PASSWORD`, `SMTP_USER`, `SMTP_PASSWORD`. Never given to any server: production admin key and your MetaMask manager wallet. All other variables: section 6.

Remaining blockers: Render, Vercel and Brevo accounts and credentials; final public domain; real SMTP delivery proof; fee backfill `--apply` still not run; the new production registry has no certificates yet (issue demo ones after deploy); changes are uncommitted.

### 17.11 Render API live; Vercel configuration prepared (2 Dec 2026)

API origin `https://certichain-api-y36t.onrender.com` (health: ok, database ok, chain 97, reachable, email smtp). `apps/web/vercel.json` now proxies `/api/*` there (set with `vercel-config.mjs set`; `check` passes; the build guard no longer fails). Frontend production build passes with the BSC Testnet variables; the bundle contains both registry addresses and no localhost API reference.

Vercel dashboard: Root Directory `apps/web`; **Include source files outside of the Root Directory: enabled**; Node.js 22.x; Framework Vite (install/build/output come from vercel.json); environment variables (Production, and Preview if wanted): `VITE_CHAIN_ID=97`, `VITE_CHAIN_RPC_URL=https://data-seed-prebsc-1-s1.bnbchain.org:8545`, `VITE_REGISTRY_ADDRESS=0x6608CB3bee68cEc5dC21A04A5eAf89f3d90AFe42`, `VITE_EXTRA_REGISTRIES=[{"chainId":97,"rpcUrl":"https://data-seed-prebsc-1-s1.bnbchain.org:8545","registryAddress":"0x51e3118aD088fd65FC8C43312D93552866D56a64"}]`; leave `VITE_API_URL` unset. After the first deploy, confirm the real production URL equals Render's `WEB_ORIGIN`/`APP_URL`; if not, update those two variables and redeploy Render before issuing any certificate.

## 18. Final deployment and acceptance (2 Dec 2026)

Live: frontend https://certichain-three.vercel.app, API https://certichain-api-y36t.onrender.com, repository https://github.com/mudassirshiekh/CertiChain. Sample verification https://certichain-three.vercel.app/verify/CC-S35X-GJRC-97BC-V86B; sample BSC Testnet transaction [0x5d221c67...6680bd](https://testnet.bscscan.com/tx/0x5d221c67d6b7914e4fbe36e6cf7d91017d662b2093fd5abf05d1f4967a6680bd).

| Acceptance test (hosted)                                                                                 | Result                                                         |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Admin authentication                                                                                     | PASS                                                           |
| Institution registration and automatic Demo approval                                                     | PASS                                                           |
| Brevo SMTP delivery and email verification                                                               | PASS                                                           |
| MetaMask wallet linking                                                                                  | PASS                                                           |
| Server-signed sandbox certificate issuance                                                               | PASS                                                           |
| Real BSC Testnet transaction and BscScan confirmation                                                    | PASS                                                           |
| Blockchain Proof Explorer                                                                                | PASS                                                           |
| PDF download, QR scan, public verification                                                               | PASS                                                           |
| Social sharing logic (13 unit, 8 isolated E2E, 1 extra LinkedIn test; simulated, external sites blocked) | PASS                                                           |
| Real LinkedIn/WhatsApp posting, mobile native share sheet                                                | NOT TESTED                                                     |
| Sharing from a hosted non-demo institution                                                               | NOT TESTED (needs Demo Mode off and sandbox variables removed) |

Operating notes: Render free tier sleeps after 15 idle minutes (first request about a minute; the worker runs only while awake); the free PostgreSQL **expires on 1 January 2027**; everything is testnet; the sample certificate is a Demo (sandbox) record. Demo sharing restrictions are an intentional security control. Remaining manual checks: real wallet extension and phone, other browsers, printing, SPF/DKIM/DMARC. Hosting, environment variables, databases, contracts and wallet permissions were not changed by this documentation update.
