# Implementation progress: MetaMask and BSC Testnet upgrade

**Last updated:** 30 Nov 2026 (W3) · **Baseline:** commit `4eb93d7` plus uncommitted M5 Phase 1 · **Plan:** [docs/audit/06-implementation-roadmap.md](../audit/06-implementation-roadmap.md) · **Next-phase design:** [wallet-integration-design.md](wallet-integration-design.md)

Nothing has been committed, pushed or deployed. No public-network transaction was sent, and no credential, seed phrase or `.env` file was read. All wallet tests use deterministic local test keys.

## Phase status

| Phase       | Scope                                                                                   | Status                                                                       |
| ----------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| W0          | Baseline, decisions                                                                     | **Done, except the commit:** decisions recorded; commits await your approval |
| W1          | BSC Testnet configuration, chain registry, explorer links                               | **Done**                                                                     |
| W2 (local)  | Registry v2, tests, deployment tooling, backend compatibility                           | **Done**, now including **attested issuance** (anti-squatting)               |
| **W3**      | **MetaMask connection, wallet sign-in, wallet sign-up, linking/unlinking, settings UI** | **Done** (this phase)                                                        |
| W2 (public) | Deploy v2 to BSC Testnet                                                                | **Blocked:** needs your wallets, funds and keys                              |
| W4–W7       | On-chain wallet authorisation, wallet-signed anchoring, batches, hardening              | **Not started**; design prepared                                             |

## Decisions

| #   | Decision           | Choice                                                                                                                                                                                       | Status                                  |
| --- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| D1  | Signing model      | Dual: custodial relayer plus institution MetaMask wallets                                                                                                                                    | Approved                                |
| D2  | Contract           | New `CertiChainRegistryV2` beside the untouched v1 (own Ignition module)                                                                                                                     | Local; public deployment needs approval |
| D3  | Gas in wallet mode | Institution wallets pay their own tBNB                                                                                                                                                       | **Confirmed by you** (applies from W5)  |
| D4  | Wallet login       | Additional method; password login unchanged                                                                                                                                                  | Approved; implemented                   |
| D5  | Who signs what     | Mirrors RBAC (Issuer issues; Admin issues and revokes; Platform Admin manages wallets)                                                                                                       | Approved                                |
| D6  | Public testnet     | BSC Testnet (97) added; Sepolia and local kept                                                                                                                                               | Approved                                |
| D7  | Web wallet library | **No library.** The web app uses the standard EIP-1193 provider directly (about 200 lines). **ethers** (already a dependency) verifies signatures on the server and signs in the E2E harness | Decided this phase                      |

**Why no web3 library in the browser (D7):** the browser only needs `eth_requestAccounts`, `eth_chainId`, `wallet_switchEthereumChain` / `wallet_addEthereumChain` and `personal_sign`. A direct EIP-1193 client adds no bundle weight or dependency, and all security-relevant verification happens server-side with ethers. `ethers` was added to the web app's **devDependencies** only, for the Playwright signer: the same version already in the lockfile, nothing new downloaded.

## W3: MetaMask authentication (this phase)

### Completed functionality

- **Connect and disconnect MetaMask:**
  - EIP-6963 discovery picks MetaMask even when several wallet extensions are installed, with a legacy `window.ethereum` fallback;
  - the connected address and network are displayed;
  - "Disconnect" forgets the account and asks MetaMask to revoke site access.
- **Detection and errors:**
  - "MetaMask isn't installed" with an install link;
  - account switches and disconnection inside MetaMask are followed live;
  - human-readable errors for rejected requests (4001), pending requests (-32002), missing access (4100), disconnection (4900/4901) and other provider errors.
- **Networks:**
  - supported: **BSC Testnet (97)** and **local Hardhat (31337)**. Production allows 97 only; the API refuses to start in production with 31337 configured;
  - an unsupported network triggers an automatic switch request, falling back to adding the network (EIP-3085) when MetaMask doesn't know it;
  - a declined switch shows a warning with switch buttons.
- **Sign in with MetaMask** (EIP-4361 / Sign-In with Ethereum): the human-readable message says it sends no transaction and costs no gas. It uses the existing session system, then redirects to the same home page or `next` URL as password sign-in.
- **Sign up with MetaMask:**
  - **institution registration:** same policy as password sign-up, giving a PENDING institution that can't issue until a platform admin approves it;
  - **invitation acceptance:** the role comes from the invitation only.
  - Wallet-only accounts have no password, and password sign-in for them always fails.
- **Wallet linking:**
  - signed-in users link up to 3 wallets after a fresh signature from the wallet **and** a recent sign-in (step-up);
  - unlinking ends every other session signed in with that wallet;
  - removing the last sign-in method is refused;
  - wallet-only users can add a password (also step-up), after which the "Set password" panel becomes "Change password".
- **UI:**
  - Login, Register and Accept-invite pages have MetaMask options, built from the existing components and design tokens;
  - Settings has a "MetaMask wallets" panel and a "Set password" panel for wallet-only accounts;
  - loading, connecting, switching, signing, verifying, error and success states are all handled;
  - the activity log has readable labels for the new events.
- No dashboard or unrelated page was redesigned.

### Database changes (additive migration `20261130120000_wallet_authentication`)

| Change                                                                                                                                | Purpose                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `users.password_hash` → nullable                                                                                                      | Wallet-only accounts (password sign-in refused when NULL)                                                                            |
| `sessions.authenticated_at`, `auth_method` (`PASSWORD` / `WALLET`), `wallet_address`                                                  | Step-up checks; ending a wallet's sessions when it's unlinked. Existing sessions are backfilled with `authenticated_at = created_at` |
| New `user_wallets` (address unique globally, lower-case CHECK)                                                                        | Wallet ↔ user mapping (identity only)                                                                                                |
| New `wallet_challenges` (hashed nonce unique, purpose, chain ID, exact message, expiry, used-at; `user_id` required exactly for LINK) | Single-use EIP-4361 challenges                                                                                                       |
| CHECK constraints                                                                                                                     | Address format; session method/address consistency; LINK challenges bound to a user                                                  |

Applied to the test, E2E and **your dev database** (`prisma migrate deploy`: only pending migrations, no reset). Verified afterwards: 2 users, 1 institution and 5 certificates intact.

### API endpoints added

| Endpoint                                          | Auth                     | Purpose                                                                |
| ------------------------------------------------- | ------------------------ | ---------------------------------------------------------------------- |
| `GET /api/auth/wallet/config`                     | public                   | Supported chain IDs, default chain, challenge TTL, step-up window      |
| `POST /api/auth/wallet/challenge`                 | public (LINK: session)   | Issues a single-use EIP-4361 message for `{address, chainId, purpose}` |
| `POST /api/auth/wallet/login`                     | public                   | Verifies the signed challenge and starts a session                     |
| `POST /api/auth/wallet/register`                  | public                   | Institution sign-up secured by a wallet                                |
| `POST /api/auth/invitations/:token/accept-wallet` | public                   | Invitation acceptance secured by a wallet                              |
| `GET /api/wallets`                                | session                  | The user's wallets, `hasPassword`, limit, step-up expiry               |
| `POST /api/wallets`                               | session + recent sign-in | Link a wallet (fresh LINK signature)                                   |
| `DELETE /api/wallets/:id`                         | session + recent sign-in | Unlink (refuses the last sign-in method)                               |
| `POST /api/auth/set-password`                     | session + recent sign-in | First password for a wallet-only account                               |

`/api/auth/me`, `/login` and `/register` now also return `authMethods: { password, wallets }`. All endpoints are behind the existing auth rate limiter, the CSRF `Origin` check and zod validation.

### Security protections

| Threat                                                 | Protection                                                                                                                                                                                     | Test                                                                   |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Signature replay / reused nonce                        | Nonce stored only as SHA-256; consumed by one conditional `UPDATE … WHERE used_at IS NULL AND expires_at > now`                                                                                | Replay → `WALLET_CHALLENGE_USED`                                       |
| Concurrent consumption                                 | Same atomic update                                                                                                                                                                             | 6 parallel submissions → exactly 1 session                             |
| Expired challenges                                     | 5-minute TTL, checked atomically                                                                                                                                                               | `WALLET_CHALLENGE_EXPIRED`                                             |
| Invalid signatures / wrong wallet                      | `ethers.verifyMessage` recovered address must equal the challenge address                                                                                                                      | Other wallet, malformed and garbage signatures rejected                |
| Wrong domain, origin, URI, chain ID, statement, expiry | The **server builds and stores the exact message**; the signed text must match it byte for byte. The domain and URI come from `APP_URL`; unsafe requests also pass the existing `Origin` check | 6 tampered variants rejected, and the untouched original still works   |
| Unsupported chain IDs                                  | Allowlist (`WALLET_AUTH_CHAIN_IDS`), re-checked on consumption; 31337 is forbidden in production                                                                                               | 1, 56, 11155111 rejected; production config refused                    |
| Purpose confusion                                      | Challenges are purpose-bound (LOGIN / SIGNUP / LINK) with distinct statements                                                                                                                  | SIGNUP proof can't log in; LOGIN proof can't register                  |
| Account takeover via linking                           | LINK challenges are bound to the requesting user; linking needs a recent sign-in plus a signature from the wallet                                                                              | Another user's LINK challenge → 403                                    |
| Account enumeration                                    | Account existence is checked only **after** the signature is verified (only the key holder learns it); password errors are generic for wallet-only accounts                                    | –                                                                      |
| Wallet grants authority                                | Never: role and institution come from the user record; wallets grant no contract permissions                                                                                                   | Wallet-signed-in issuer is still an issuer of its own institution only |
| Cross-institution access                               | Unchanged tenant scoping                                                                                                                                                                       | Other institution's certificate → 404; admin and platform routes → 403 |
| Suspended or disabled accounts                         | Shared `assertAccountUsable` for password **and** wallet sign-in                                                                                                                               | Disabled user, suspended and rejected institutions refused             |
| Password fallback for wallet-only accounts             | `password_hash` NULL means always "invalid credentials" (same timing as a wrong password)                                                                                                      | Several passwords tried; none succeed                                  |
| Duplicate wallets                                      | Global unique index; races mapped to `WALLET_IN_USE`                                                                                                                                           | Concurrent sign-ups with the same wallet: one 201, one 409             |
| Losing access                                          | Last sign-in method can't be removed; per-user lock serialises changes                                                                                                                         | `LAST_SIGN_IN_METHOD`                                                  |
| Stale sessions after unlinking                         | Sessions signed in with that wallet are deleted                                                                                                                                                | The wallet session gets 401 immediately                                |
| Gas or transactions during sign-in                     | Only `personal_sign`; the UI never calls `eth_sendTransaction`                                                                                                                                 | Asserted in web tests                                                  |

## Certificate-ID squatting: analysis and resolution

**Risk** (found in W2): an authorised wallet of institution B could register institution A's **unanchored** certificate ID (or PDF hash) under B's own issuer. With user-signed transactions this includes **mempool front-running**: B sees A's pending transaction and submits first. A's anchoring would then fail, and a by-ID check would show "registered" with B's record. Prompt anchoring doesn't prevent front-running.

**Options evaluated:**

| Option                                                                                | Verdict                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Institution-scoped IDs (`keccak256(issuerId, code)`) or records keyed by (issuer, ID) | Prevents collisions, but verification by code then needs the issuer: it breaks existing QR codes and typed-ID verification (by-ID lookups become ambiguous), and changes hash spec v1                                                  |
| Putting the plain code on-chain so the contract can bind it                           | Rejected: makes every code enumerable, which, with the public metadata API, would leak recipient names                                                                                                                                 |
| Platform pre-registration ("reservation") transactions                                | Works, but adds a platform-paid transaction per certificate and reintroduces custodial dependency                                                                                                                                      |
| **Platform attestation (implemented)**                                                | Institution-wallet issuance requires an EIP-712 signature from the platform's `ATTESTER_ROLE` key over `(wallet, issuerId, keccak256(abi.encode(items)), deadline)`, in the domain (CertiChainRegistry, version 2, chain ID, contract) |

**Why attestation works:**

- The attestation binds the **exact items and the submitting wallet**. A front-runner can't copy it (wrong wallet), re-label it (items hash changes), or use it on another chain or registry (domain).
- The platform only attests the caller's own `PENDING` database certificates. Codes and PDF hashes are **globally unique in the database**, so no institution can obtain an attestation covering another institution's ID or file hash.
- The institution still signs and pays (user-controlled); the attester key alone can issue nothing.
- **Bonus:** wallets can no longer anchor "orphan" records the platform never created (audit risk #2).

**Compatibility kept:**

- storage layout, `getCertificate` / `getCertificateByFileHash` / `exists` / `isActive`, and the `CertificateIssued` / `CertificateRevoked` events are unchanged;
- QR codes, the browser verifier and hash spec v1 are unchanged;
- the custodial worker uses `issue` / `issueBatch` (now relayer-only), so all 181 API tests run unchanged against it;
- v1 compatibility is still tested.
- v2 has never been deployed publicly, so changing it now is safe.

**Contract tests added (9):** custodial functions closed to wallets; EIP-712 digest equals standard typed-data hashing; copied front-run fails; re-labelled squat fails; own-attestation squat of an ID or PDF hash fails; attestation bound to the wallet (even within one institution); tampered items, wrong signers, revoked attester and expired deadline fail; cross-registry replay fails; high-s (malleable) signatures rejected; attester key alone can't issue or become a wallet.

**Status:** the **contract-level fix is implemented** (coverage 100%). The server-side attester signer is part of W5, because wallet-signed issuance doesn't exist yet. The issue is therefore **no longer a deployment blocker** for v2, provided W5 implements attestation as specified ([design §5](wallet-integration-design.md)).

## Files (this phase)

**Created**

- API:
  - `prisma/migrations/20261130120000_wallet_authentication/migration.sql`
  - `src/modules/wallet/wallet.service.ts`
  - `src/modules/wallet/wallet.routes.ts`
  - `test/wallet-auth.test.ts` (32 tests)
- Shared: `src/siwe.ts` (EIP-4361 builder, EIP-55 checksum, statements).
- Web:
  - `src/lib/wallet.ts`
  - `src/features/wallet/{api.ts, useMetaMask.ts, MetaMaskPanel.tsx, SignInMethodChoice.tsx, SignInMethodsPanels.tsx, OrDivider.tsx, wallet.test.tsx}` (12 tests)
  - `e2e/wallet.e2e.ts` (2 tests)

**Modified**

- API:
  - `prisma/schema.prisma`
  - `src/config/env.ts` (wallet settings)
  - `src/modules/auth/{auth.service.ts, auth.routes.ts, session.ts}`
  - `src/modules/users/invitations.service.ts` (shared account-creation cores)
  - `src/app.ts`
  - `src/server.ts` (challenge housekeeping)
  - `.env.example`
  - `test/{chain.ts, registry.ts, registry-compat.test.ts, users.test.ts}`
- Shared:
  - `src/schemas/auth.ts` (wallet schemas)
  - `src/constants.ts` (5 audit actions)
  - `src/index.ts`
  - `src/contract/*.generated.ts` (regenerated by script)
- Web:
  - `src/features/auth/{LoginPage, RegisterPage, AcceptInvitePage}.tsx`
  - `src/features/admin/SettingsPage.tsx`
  - `src/features/activity/describe.ts`
  - `src/lib/types.ts`
  - `src/test/server.ts`
  - `package.json` (dev dependency `ethers`)
- Contracts:
  - `contracts/CertiChainRegistryV2.sol` (attestation)
  - `test/CertiChainRegistryV2.test.ts`
  - `ignition/modules/CertiChainRegistryV2.ts`
  - `ignition/parameters/*.example.json`
  - `README.md`
- Docs: `CLAUDE.md`, `docs/implementation/wallet-integration-design.md`, this file.

**One existing test changed:** `users.test.ts` "never leaves an institution without an active admin, even under concurrency".

- **What happened:** after this phase's changes it consistently got `[200, 403]` instead of `[200, 409]`. Under the new request timing, the losing request's sender was already demoted when it authenticated.
- **Why that's correct:** both outcomes are correct and keep exactly one admin.
- **The fix:** the test now asserts that invariant and accepts either correct refusal. A **new deterministic test** drives the 409 last-admin guard directly, which was previously only covered by timing luck. Net coverage increased; nothing was weakened.

## Test results (before → after)

| Suite                                              | After W2 (baseline) | After W3                                                                                            |
| -------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------- |
| Contract tests (Hardhat)                           | 67                  | **76** (31 v1 + 45 v2); coverage **100%** lines and statements on both                              |
| API integration (real PostgreSQL plus local chain) | 148                 | **181** (+32 wallet auth, +1 deterministic last-admin)                                              |
| Web unit (jsdom, simulated wallet)                 | 31                  | **43** (+12 wallet)                                                                                 |
| Browser E2E (Playwright, simulated wallet)         | 52                  | **54** (+2 wallet: wallet sign-up then MetaMask sign-in; password account links, signs in, unlinks) |
| **Total**                                          | **298**             | **354**                                                                                             |
| Typecheck, lint, format, production builds         | Pass                | **Pass**                                                                                            |

**Simulated versus real wallet testing:**

- **Simulated:**
  - **API tests** sign with deterministic ethers test keys; signatures are real secp256k1 and verified by the API.
  - **Web unit tests** use an in-test fake EIP-1193 provider.
  - **E2E tests** inject a page-level EIP-1193 provider whose signatures come from a test key held by Playwright.
- **Not tested here:** none of this exercises the real MetaMask extension UI. Real-extension testing is manual (below).

## Manual browser testing still required (real MetaMask extension)

1. **Test account:** install MetaMask and create a **new test-only** account (never one holding real funds).
2. **Networks:** with the API's default config, sign in on **BSC Testnet** (MetaMask offers to add it) or on a local Hardhat node (`npm run node -w @certichain/contracts`, then add network 31337 at `http://127.0.0.1:8545`).
3. **Each flow:**
   - sign in, sign up (registration and invitation), and link or unlink in Settings;
   - reject each MetaMask prompt once;
   - switch accounts and networks mid-flow;
   - lock MetaMask;
   - try with a second wallet extension installed (EIP-6963 selection).
4. **Message check:** confirm MetaMask shows the sign-in message as readable text with **no transaction or gas prompt**. MetaMask's own SIWE domain check should show no warning on `localhost:5173`.

## Unresolved risks

- **Platform admin has no MFA,** and there's no password reset (pre-existing). Recommended before production.
- **The attester key** (W5) will be a server-held signing key. It can't issue anything by itself, but it should be managed like the relayer key (testnet only, never logged, rotatable via `revokeRole` / `grantRole`).
- **Smart-contract wallets (EIP-1271)** can't sign in yet (EOAs only). That's a documented limitation.
- **The rate limiter is in-memory per process** (pre-existing): multiple API replicas each count separately.

## Remaining implementation tasks

1. **Commits** (your approval): M5 Phase 1, then W1/W2, then W3. Suggested as three commits.
2. **W4:** institution `signing_mode`; wallet permission mirror; platform-admin MetaMask UI for `authorizeWallet` / `deauthorizeWallet` / `rotateWallet` / `setIssuerSuspended`, with server verification of the events; deactivation and suspension hooks.
3. **W5:** wallet-signed issue, revoke and reissue: attester service (`ATTESTER_PRIVATE_KEY`), prepare and submit endpoints, server-side transaction verifier, reconciler.
4. **W6:** wallet-signed batch chunks.
5. **W7:** opt-in live BSC Testnet smoke test, runbook. Recommended: CI, password reset, MFA.
6. **W2 (public):** BSC Testnet deployment once the blockers are resolved.
7. M5 Phase 2 (verification UI and analytics) remains independent.

## Blockers requiring you

| Blocker                    | Needed for     | What you provide                                                                                                       |
| -------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Commit approval            | All phases     | Permission to commit (pending since M5 Phase 1)                                                                        |
| Public deployment approval | W2 (public)    | Go-ahead to deploy v2 to BSC Testnet (irreversible, public, spends tBNB)                                               |
| Testnet wallets            | W2 (public)    | **Four** new testnet-only wallets: admin, relayer, issuer manager, attester. You keep the keys and enter them yourself |
| Testnet funds              | W2 (public)    | tBNB for the admin (deployment) and relayer (custodial anchoring)                                                      |
| Provider keys              | W2 (public)    | `BSC_TESTNET_RPC_URL` and `ETHERSCAN_API_KEY` in the Hardhat keystore                                                  |
| Real-extension check       | Sign-off of W3 | The manual MetaMask test above                                                                                         |

None of these block **W4**, which can be built and tested on the local chain.

## Earlier phases (W1, W2): reference

- **Verified facts:**
  - BSC Testnet: chain 97, tBNB, `testnet.bscscan.com`, public RPC `data-seed-prebsc-1-s1.bnbchain.org:8545` ([wallet configuration](https://docs.bnbchain.org/bnb-smart-chain/developers/wallet-configuration/));
  - Cancun EVM active since Tycho (April 2024) ([Tycho FAQ](https://forum.bnbchain.org/t/faq-about-tycho-hard-fork-cancun-on-bsc/2620));
  - block gas limit at least 35M ([BEP-520](https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-520.md));
  - BscScan verification through Etherscan V2 ([migration](https://docs.etherscan.io/v2-migration));
  - sub-second blocks, so measure `CHAIN_CONFIRMATIONS` on testnet.
- **v2 contract rules:**
  - wallets bound to exactly one issuer;
  - per-item authorisation;
  - REVOKE limited to the wallet's own issuer;
  - rotation, de-authorisation and suspension;
  - roles strictly separated (institution wallets hold no roles; the relayer is never admin or manager; the attester is never a wallet);
  - pause keeps wallet management available;
  - no `string` or `bytes` in the ABI.
- **Gas** (`--gas-stats`):
  - relayer `issue` 143,968 (v1 141,790);
  - wallet `issueBatchAttested` 155,345 for 1 item, 11,655,135 for 100;
  - `revoke` ≤ 42,430.
- **Tooling:**
  - `deploy:local` / `deploy:sepolia` / `deploy:bsc-testnet` deploy v2 with `(admin, relayer, issuerManager, attester)`;
  - `deploy:local:v1` keeps v1;
  - `export-abi` exports v2 as `certiChainRegistryAbi`, plus `certiChainRegistryV1Abi`.
