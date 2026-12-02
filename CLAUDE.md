# CertiChain: Project Rules

Blockchain-anchored certificate platform. npm workspaces monorepo:
`apps/api` (Express, Prisma 7.10.1, PostgreSQL) · `apps/web` (React 19, Vite, Tailwind 4, shadcn, TanStack Query) · `packages/shared` (zod, hashing, ABI, chains) · `packages/contracts` (Hardhat 3, Solidity 0.8.28, OpenZeppelin 5).
Follow the approved architecture and milestone order. Don't change the stack or architecture without explaining why.

## Token and workflow rules

- Read only files relevant to the task. Use Grep/Glob and line ranges, not whole directories or large files.
- Don't re-read finished audit reports (`docs/audit/*`) or `docs/implementation/archive/*`. Start from `docs/implementation/progress.md`.
- Reuse existing implementations and decisions. No repeated planning, no re-doing completed tasks.
- Keep terminal output short: no full source files, large diffs or successful command output. Open detailed logs only on failure.
- Skip generated files, `node_modules`, `dist`, coverage, `*.generated.ts` and lockfile contents when inspecting.
- Run focused tests while developing; the full `npm run check` (plus E2E when UI/API flows change) at integration milestones and phase ends.
- Debug the specific error. No unrelated refactoring or scope expansion.
- No parallel agents unless there is a clear benefit.
- Update `progress.md` before context compaction and at the end of every phase.
- Final reports contain only: completed work, modified files, test results, blockers, next step.

## Supervisor (user) gates

- Never commit, push, deploy publicly, send transactions, or touch mainnet without explicit approval.
- Stop at the phase boundary the user set. Don't start the next phase unasked.
- Preserve existing uncommitted work and functionality. Never delete, reset or overwrite dev DB records.
- Don't downgrade Prisma, skip, or weaken tests to make them pass. Report blockers honestly.
- Treat user info as private. Don't send it to outside services.

## Security invariants

- Never write personal data on-chain: only hashes, the issuer id hash and timestamps.
- Never read, print or commit private keys or `.env` files. Don't ask for seed phrases or keys. Contract secrets go in the Hardhat keystore.
- Testnet wallets only. The admin wallet stays separate from the API's relayer hot wallet.
- Scope every institution query by `institution_id`. Validate every input with zod.
- Wallet ownership alone never grants roles or permissions. The backend independently verifies chain transactions before changing certificate status.
- Skip no critical security test (auth, tenancy, replay, signature, contract access control).

## Quality

- No mock data, placeholders or half-finished features. Every UI handles loading, empty, error, success and validation states.
- A milestone is done only when `npm run check` (typecheck, lint, format, tests) passes.
- Design: premium, minimal, light theme, navy/teal, responsive.

## Environment gotchas

- Windows. In PowerShell quote `@scope/pkg` for `npm i`, or use Bash.
- TypeScript pinned `~6.0.3` (typescript-eslint). Prisma pinned `7.10.1` (npm latest is an 8.x RC). Don't upgrade either.
- Prisma client generates to `apps/api/src/generated/prisma` (git-ignored); run `prisma generate` after `migrate dev`. Schema changes go through `npm run db:migrate`. CHECK constraints, partial indexes and triggers live only in migration SQL. `npm run db:setup` needs the user's postgres password (user runs it).
- Raw SQL must not use `now()` against Prisma DateTime columns (UTC without tz); pass a JS `Date`.
- `packages/shared/src/contract/*.generated.ts` comes from `npm run export-abi -w @certichain/contracts`. Never hand-edit.
- API tests use the real `certichain_test` DB (refuses names not ending `_test`), run sequentially with `resetDb()`, and start a Hardhat node on :8547 (must be free).
- API build uses `apps/api/tsup.config.ts`. Dev script uses `node --watch-path=./src --import tsx`. Anchoring ethers provider uses `cacheTimeout: -1`.
- PDFs use built-in fonts: Latin-1 text only (`PDF_TEXT_REGEX`).
- Web tests: Vitest + jsdom + MSW v3 (`onUnhandledFrame`); jest-dom via `expect.extend` in `src/test/setup.ts`; code-split pages need the 5s `asyncUtilTimeout`.
- shadcn radix-nova `data-open:`/`data-checked:` variants are mapped to Radix `data-state` in `globals.css`; jsdom can't catch breakage. Use `grid-cols-1` (not bare `grid`) for long hashes/URLs.
- E2E (Playwright, `apps/web/e2e`): own stack on `certichain_e2e_test` DB, Hardhat :8549, API :4101, web :5181. Specs are `*.e2e.ts`. Headless PDFs download; assert the response. Not part of `check`.

## Architecture decisions

- Registries: `CertiChainRegistry` (v1, never modify) and `CertiChainRegistryV2` (current). Shared ABI is v2; constructor `(admin, relayer, issuerManager, attester)`.
- v2: `issue`/`issueBatch` are `RELAYER_ROLE`-only. Institution wallets (scoped to their `issuerId`) issue only via `issueBatchAttested` with an EIP-712 `ATTESTER_ROLE` signature (anti-squatting). `ISSUER_MANAGER_ROLE` manages wallets. Write signatures, read API and events match v1, so the worker and browser verifier work with both.
- MetaMask sign-in: EIP-4361 messages built and stored by the API (`apps/api/src/modules/wallet`). Signed text must match exactly; challenges are purpose-bound (LOGIN/SIGNUP/LINK) and single-use via one conditional UPDATE. Wallet-only accounts have NULL `password_hash`. Web uses raw EIP-1193 (`apps/web/src/lib/wallet.ts`); tests and E2E use a simulated provider.
- Auth: opaque DB sessions (`cc_session`, `__Host-` prefix in production); unsafe requests need an allowed `Origin`. Step-up actions need `RECENT_AUTH_MINUTES`.
- Chain metadata and explorer links come only from `packages/shared/src/chains.ts`.
- Public verification reads the registry from the browser (`apps/web/src/lib/chain.ts`; needs `VITE_CHAIN_RPC_URL`).

## Wallet and browser compatibility (permanent)

- Never select a wallet from `window.ethereum` or `isMetaMask` alone: Phantom, Brave Wallet, Coinbase and others set `isMetaMask`. Use `discoverWallets` / `selectMetaMask` in `apps/web/src/lib/wallet.ts`: EIP-6963 `io.metamask*` first, then a genuine legacy provider (`providers[]`, impersonator flags excluded). Other wallets are reported, never used.
- One provider per session. Every operation (connect, switch, sign, send) goes through the provider ref in `useMetaMask`; never re-read `window.ethereum` later.
- Don't assume injection. Safari (no MetaMask extension), phones and any browser without the extension use the MetaMask Connect fallback (`lib/metamaskConnect.ts`, lazy-loaded, analytics off): app deep link on mobile, QR on desktop. MetaMask's mobile in-app browser injects late (`ethereum#initialized`).
- SIWE domain/URI come from the request `Origin` if it is in `WEB_ORIGIN` (localhost or an authorised HTTPS dev tunnel), else `APP_URL`. Dev tunnels need the origin in `WEB_ORIGIN` and `DEV_ALLOWED_HOSTS` for Vite. MetaMask's own onboarding errors (e.g. Google OAuth `redirect_uri_mismatch` in Edge) are not ours to fix or bypass: offer Cancel and the MetaMask app route.
- A wallet attempt that is cancelled or replaced must be ignored if its prompt answers late (attempt id in `MetaMaskPanel`).
- Every wallet failure (missing, rejected, pending, wrong network, unavailable, other wallets only) shows a plain-language message and a way forward. Password sign-in must keep working everywhere.
- Tests: `wallet-discovery.test.tsx` (multi-wallet, fallback) and `npm run test:e2e:browsers` (Chromium, Edge, Firefox, WebKit, iPhone/Pixel emulation; one-time `npx playwright install firefox webkit`). All use **simulated** wallets. Real MetaMask/Phantom extensions and phones are manual checks. Never claim otherwise.
- Stop the dev API before `prisma generate` or the E2E suite (E2E runs it): Windows locks the Prisma engine and they hang. The API dev script uses `--watch-path`, not `--watch`: plain `--watch` restarted the API when a library loaded lazily, which dropped in-flight wallet requests (Vite showed 502).

## Demo Mode and wallet permissions

- Demo Mode is **server-side only** (`DEMO_MODE_ENABLED`, default false, requires CHAIN_ID 31337 or 97). Never let a client set `isDemo`, status or role. Demo records must stay labelled (banner, PDF, public verification `demo`), demo names cannot copy real institutions, and the worker must never anchor demo records off a test chain. Production registration stays PENDING.
- On-chain wallet permissions follow request → platform admin signs in MetaMask → API verifies receipt, decoded call, exact events and live chain state → then the mirror row changes (`apps/api/src/modules/wallet/permissions.service.ts`). Never update the mirror from client claims.

## Wallet-signed anchoring (W5)

- Wallet-mode jobs are `blockchain_jobs` with `signing_mode = WALLET`; the relayer's claim and reclaim queries must keep filtering on `signing_mode = 'CUSTODIAL'`. Never fall back to server signing without an explicit admin switch.
- Prepare builds the call from the database only; the browser never supplies hashes. Confirm only through `verifyWalletJob` (chain, contract, sender permission, calldata, events, on-chain state). `ATTESTER_PRIVATE_KEY` is a testnet key and never logged.
- Bulk batches (W6): one `ISSUE_BATCH` wallet job per chunk, one signature each. `prepareBatchChunk` measures gas on the node and splits oversized chunks; `confirmIssue` (shared with single issuance) accepts only calldata/events that equal database hashes of this institution's waiting certificates. Never let the browser pick certificates or hashes.
- Dev Hardhat node state is in-memory only (no dump/load in Hardhat 3): run `npm run chain:drift -w @certichain/api` (read-only) after restarting it.
- Registry routing: `institutions.registry_target` (fixed at creation; SANDBOX only for demo institutions). Every chain operation takes reader/keys from `getRegistryContext(institution.registryTarget)` in `blockchain/registries.ts`, never from globals, and fails closed. Never route a record to a registry other than the one it is recorded on. Sandbox and production keys must differ (startup + isolation check).
- The sandbox auto-authoriser (`DEMO_AUTO_AUTHORIZE_WALLETS`) runs only for demo institutions on the sandbox registry or the local chain (31337); never give a server a manager key for the production registry. Browser verifier reads only registries in `VITE_EXTRA_REGISTRIES`/`VITE_CHAIN_*`.

## Commands

`npm run dev` (API :4000, web :5173) · `npm run check` · `npm run build` · `npm test -w @certichain/contracts` · `npm run test:e2e`
Focused: `npm exec -w @certichain/api -- vitest run test/<file>.test.ts` (same for `@certichain/web`); add `-t "<name>"` for one test.
