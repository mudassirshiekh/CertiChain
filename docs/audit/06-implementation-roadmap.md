# 06 · Implementation roadmap: MetaMask and BSC Testnet

**Principles:**

- **Additive and backward-compatible.** Every database change is a new migration with defaults that preserve today's behaviour, and existing endpoints keep their contracts.
- **The custodial path keeps working throughout.** All 142 API tests, 30 web tests, 31 contract tests and 52 E2E tests must stay green in every phase.
- **No personal data on-chain.** Hashing spec v1 is unchanged.

Classification tags:

- **[Reuse]**: existing functionality used as-is.
- **[Modify]**: existing functionality requiring modification.
- **[New]**: completely new functionality.
- **[Optional]**: enhancement, not required.

## Phase overview and dependencies

```mermaid
flowchart LR
  W0[W0 Baseline and decisions] --> W1[W1 Chain configuration and BSC network]
  W1 --> W2[W2 Registry v2 contract and BSC Testnet deployment]
  W1 --> W3[W3 MetaMask connection and wallet authentication]
  W2 --> W4[W4 On-chain wallet authorisation and signing mode]
  W3 --> W4
  W4 --> W5[W5 Wallet-signed issue, revoke, reissue]
  W5 --> W6[W6 Wallet-signed batch issuance]
  W6 --> W7[W7 Hardening, E2E harness, live testnet acceptance]
```

Relation to the approved **M5** plan:

- M5 **Phase 2** (verification UI and analytics) is independent and can run in parallel.
- M5 **Phase 3** (Sepolia go-live) should be **retargeted to BSC Testnet**; W2 covers it.
- M5 **Phase 4** (live acceptance) becomes W7.

## W0: Baseline and decisions (prerequisite)

| Item                                                                                                                 | Class                 |
| -------------------------------------------------------------------------------------------------------------------- | --------------------- |
| Commit the uncommitted M5 Phase 1 work (public verification API) so the upgrade starts from a clean, tested baseline | [Reuse]               |
| Record the decisions below                                                                                           | [New] (documentation) |

**Decisions needed (supervisor and owner):**

| #   | Decision                                                                                      | Recommendation                                                                                                           |
| --- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| D1  | Keep custodial signing alongside MetaMask (per-institution `signing_mode`), or MetaMask only? | **Hybrid.** Default `CUSTODIAL`; `WALLET` per institution                                                                |
| D2  | Accept a v2 registry redeployment (required for safe multi-wallet signing)                    | Yes. Nothing is deployed publicly, so there's no migration                                                               |
| D3  | Who funds gas in wallet mode?                                                                 | Each institution's signing wallets hold tBNB; document the faucet process                                                |
| D4  | Wallet login as an **additional** method, or a password replacement?                          | Additional; wallet-only accounts optional later                                                                          |
| D5  | Who can sign what on-chain?                                                                   | Mirror today's RBAC: Issuer can issue; Institution Admin can issue and revoke; Platform Admin manages wallet permissions |
| D6  | Target network                                                                                | BSC Testnet (chain 97) replaces Sepolia as the public testnet                                                            |
| D7  | Web wallet library                                                                            | `viem` (typed from the existing `as const` ABI); `ethers` v6 as the alternative                                          |

**Acceptance:** the Phase 1 commit is on `main` with `npm run check` green; decisions recorded in `docs/`.

## W1: Chain configuration and BSC Testnet network

| Change                                                                                                                                                 | Class    | Details                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | ------------------------------------------------------------------------------------------ |
| One shared chain registry in `packages/shared` (id, name, native symbol, explorer base URL, RPC hints) for 31337, 97 and 11155111                      | [New]    | Replaces the duplicated explorer maps in `blockchain/client.ts` and `web/src/lib/chain.ts` |
| Explorer links for tx and address on chain 97                                                                                                          | [Modify] | `explorerTxUrl()` and web `EXPLORERS` read from the registry                               |
| Neutral default chain (stop defaulting the web app to Sepolia)                                                                                         | [Modify] | `chainSettings()`                                                                          |
| Hardhat `bscTestnet` network (chain 97) with `configVariable('BSC_TESTNET_RPC_URL')` and a deployer key from the keystore; BscScan verification config | [Modify] | `hardhat.config.ts`                                                                        |
| `ignition/parameters/bscTestnet.example.json` (public addresses only)                                                                                  | [New]    |                                                                                            |
| Env docs: `CHAIN_ID=97`, `CHAIN_RPC_URL`, `CHAIN_CONFIRMATIONS` (measure; e.g. 3), `REGISTRY_DEPLOY_BLOCK`                                             | [Modify] | `.env.example` files only                                                                  |
| Paged `eth_getLogs` in `findIssuedEvent` (public RPC range caps)                                                                                       | [Modify] | Reconciliation robustness                                                                  |

**Acceptance:**

- unit tests for the chain registry and explorer URLs (chain 97 produces testnet.bscscan.com links);
- existing suites green;
- `hardhat build` passes with the new network defined (no deploy).
- **Confirm the [Assumption] items** in document 04 §7 (EVM version, RPC limits, verification API).

## W2: Registry v2 and BSC Testnet deployment

| Change                                                                                                                                                                                                           | Class    | Details                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `CertiChainRegistry` v2: per-`issuerId` wallet permissions (`CAN_ISSUE`, `CAN_REVOKE`), `issuerActive`, `ISSUER_MANAGER_ROLE`, the existing issuer role kept as **relayer** for custodial mode; signer in events | [Modify] | Same storage, read API and hashes (document 04 §3)                                                                                      |
| Contract tests: permission matrix, cross-issuer denial (issue, batch, revoke), inactive issuer, relayer path, events, pause, batch limits                                                                        | [Modify] | Keep **100% coverage**                                                                                                                  |
| API anchoring client: v2 ABI (the relayer path is unchanged for callers); `npm run export-abi`                                                                                                                   | [Modify] | Generated files only through the script                                                                                                 |
| Deploy v2 to BSC Testnet with Ignition plus `--verify`; export the address to `registryDeployments[97]`                                                                                                          | [New]    | **Needs user-provided:** admin wallet, relayer wallet, issuer-manager wallet addresses, tBNB, RPC and explorer API keys in the keystore |
| Custodial anchoring on BSC Testnet (the existing flow, new chain)                                                                                                                                                | [Reuse]  | Admin sets `issuerActive` for each institution's `issuerId` on approval (W4 automates this)                                             |

**Acceptance:**

- contract coverage at 100%;
- 142 API tests green against the v2 contract on the local chain;
- on BSC Testnet: the contract is verified on BscScan, one custodial certificate goes PENDING → ISSUED, and the verify page shows it valid with a working testnet.bscscan.com link.

**Security:**

- admin, relayer and issuer-manager are **separate testnet wallets**;
- keys only in the keystore or `.env`;
- run Slither before deploying.

## W3: MetaMask connection and wallet authentication

| Change                                                                                                                                                                          | Class      | Details                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DB: `user_wallets` (address unique, lower-case CHECK, `user_id`, `verified_at`, `last_used_at`, `revoked_at`)                                                                   | [New]      | Additive migration                                                                                                                                         |
| DB: `wallet_challenges` (hashed nonce unique, address, purpose `LOGIN`/`LINK`, the exact message, `user_id` for LINK, `expires_at`, `used_at`)                                  | [New]      | Single use, 5-minute TTL; hourly cleanup with the existing housekeeping                                                                                    |
| API: `POST /api/auth/wallet/challenge`, `POST /api/auth/wallet/login`, `POST /api/wallets` (link, needs a session), `GET /api/wallets`, `DELETE /api/wallets/:id`               | [New]      | `ethers.verifyMessage` against the **stored** EIP-4361 message; auth rate limiter; audit actions `WALLET_LINKED`, `WALLET_UNLINKED`, `AUTH_WALLET_LOGIN_*` |
| Sessions, cookies, CSRF, lockout, audit                                                                                                                                         | [Reuse]    | Wallet login calls the existing `createSession`                                                                                                            |
| Web: EIP-6963 provider discovery, connect and disconnect, `accountsChanged` and `chainChanged`, network check and `wallet_switchEthereumChain` / `wallet_addEthereumChain` (97) | [New]      | One `wallet` feature module; shadcn UI in the existing design system                                                                                       |
| Web: "Sign in with MetaMask" on `/login`; Settings → Wallets (link, unlink, status)                                                                                             | [Modify]   | Loading, empty, error, success and validation states                                                                                                       |
| Wallet-only account creation                                                                                                                                                    | [Optional] | Needs a nullable password and a recovery design                                                                                                            |

**Acceptance:**

- tests prove nonce reuse, expiry, wrong signer, tampered message, wrong domain or chain, concurrent double use and LINK/LOGIN purpose confusion are all rejected;
- an unlinked wallet can't log in, and an address linked to another user can't be linked;
- web units: rejection (4001), wrong network, account switch;
- existing auth tests green.

## W4: On-chain wallet authorisation and signing mode

| Change                                                                                                                                                                                               | Class    | Details                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------- |
| DB: `institutions.signing_mode` enum (`CUSTODIAL` default, `WALLET`)                                                                                                                                 | [New]    | Existing institutions stay custodial    |
| DB: `wallet_permissions` (institution, address, permissions, status `PENDING_GRANT`, `ACTIVE`, `PENDING_REVOKE` or `REVOKED`, tx hash, `confirmed_at`)                                               | [New]    | Off-chain mirror of on-chain state      |
| Platform admin UI: grant or revoke wallet permissions and issuer activation, **signed in MetaMask** by the issuer-manager wallet; the server verifies the emitted events before changing state       | [New]    |                                         |
| Institution admin UI: request signing permission for a team member's linked wallet; mode switch (needs at least one active wallet)                                                                   | [New]    |                                         |
| Hooks: deactivating a user, changing a role, or suspending or rejecting an institution create **pending on-chain de-authorisation** tasks; the API refuses submissions from such wallets immediately | [Modify] | `users.service`, `institutions.service` |

**Acceptance:**

- permission state only changes after the matching on-chain event is verified;
- the de-authorisation hooks are tested;
- custodial institutions are unaffected.

## W5: Wallet-signed issue, revoke and reissue

| Change                                                                                                                                                                                                        | Class              | Details                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------- |
| Issuance, PDF, hashing, duplicate protection                                                                                                                                                                  | [Reuse]            | Unchanged                                                            |
| `blockchain_jobs`: new status `AWAITING_SIGNATURE`; columns `signing_mode` and `signer_address`; the worker **skips signing** for wallet-mode jobs                                                            | [Modify]           | Additive enum value and columns                                      |
| API: `GET /api/anchoring/jobs/:id/transaction` (prepared call: chain, registry, function, server-computed args), `POST /api/anchoring/jobs/:id/submitted {txHash}`                                            | [New]              | Tenant-scoped; role-checked; the wallet must be linked and permitted |
| Transaction verifier: chain, `to`, `from`, status, confirmations, decoded events equal DB hashes, same tenant (document 04 §5)                                                                                | [New]              | Reuses `waitForConfirmations` and `markAnchored`                     |
| Reconciler for wallet-mode jobs (replaced, sped-up or abandoned transactions)                                                                                                                                 | [Modify]           | Reuses `getCertificate` and `findIssuedEvent` reconciliation         |
| Web: "Sign and anchor" on certificate detail; gas estimate in tBNB; balance check; rejection keeps the item awaiting signature; revoke and reissue dialogs gain the signing step for wallet-mode institutions | [Modify]           | Existing polling reused                                              |
| Explorer links (tx and address)                                                                                                                                                                               | [Reuse] (after W1) |                                                                      |

**Acceptance:** integration tests on the local chain cover:

- the happy path;
- a reverted transaction;
- the wrong contract;
- the wrong chain;
- an unlinked or unpermitted sender;
- another institution's certificates;
- mismatched hashes;
- a replaced transaction (reconciled by state);
- an abandoned signature (stays pending, can be signed later).

Custodial tests stay green.

## W6: Wallet-signed batch issuance

| Change                                                                                                                                                                                          | Class    | Details                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------- |
| CSV validate, confirm (atomic) and chunked PDF rendering                                                                                                                                        | [Reuse]  | Unchanged                  |
| Chunk jobs for wallet-mode institutions become `AWAITING_SIGNATURE`; configurable chunk size (≤ 100, contract limit)                                                                            | [Modify] | `generatePendingDocuments` |
| Batch detail: a "Sign chunk n of m" queue, sequential, resumable after reload, continuable by another permitted wallet of the same institution; progress uses the existing `refreshBatchStatus` | [Modify] |                            |

**Acceptance:**

- a 1,000-row batch completes with ⌈1000 / chunk⌉ signatures on the local chain (E2E with the injected provider);
- rejection mid-batch leaves the remaining chunks resumable;
- no duplicate anchoring.

## W7: Hardening, E2E harness, live testnet acceptance

| Change                                                                                                                                                                                           | Class                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| Playwright **test-only injected EIP-1193 provider** (backed by a Hardhat development account on the isolated E2E chain) plus wallet E2E specs (login, link, sign, reject, switch network, batch) | [New]                                     |
| Opt-in live smoke on BSC Testnet (`test:e2e:live`; never in the default suite)                                                                                                                   | [New]                                     |
| Runbook: wallet funding, permission management, relayer key rotation, pause/unpause, incident response                                                                                           | [New]                                     |
| CI pipeline running `npm run check`, plus E2E on demand                                                                                                                                          | [Optional], strongly recommended          |
| Password reset; MFA for platform admins                                                                                                                                                          | [Optional], recommended before production |
| WalletConnect (mobile wallets), EIP-1271 smart-contract wallets, sponsored gas or meta-transactions                                                                                              | [Optional]                                |

**Acceptance:**

- the wallet E2E suite passes alongside the existing 52;
- the live smoke passes once on BSC Testnet;
- a security review checklist (document 05 §4) is signed off.

## Environment configuration changes (summary)

| Where               | New or changed settings                                                                                                                                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API `.env`          | `CHAIN_ID=97`, `CHAIN_RPC_URL` (provider key), `REGISTRY_ADDRESS` (v2), `REGISTRY_DEPLOY_BLOCK`, `CHAIN_CONFIRMATIONS`, `ISSUER_PRIVATE_KEY` (custodial relayer only), `WALLET_CHALLENGE_TTL_SECONDS` (default 300), `DEFAULT_SIGNING_MODE` (`CUSTODIAL`) |
| Web `.env`          | `VITE_CHAIN_ID=97`, `VITE_CHAIN_RPC_URL` (public or restricted), `VITE_REGISTRY_ADDRESS` (or from `registryDeployments`)                                                                                                                                  |
| Hardhat keystore    | `BSC_TESTNET_RPC_URL`, `BSC_TESTNET_DEPLOYER_PRIVATE_KEY`, explorer API key                                                                                                                                                                               |
| Ignition parameters | `bscTestnet.json`: admin, relayer and issuer-manager **addresses**                                                                                                                                                                                        |

## Migration strategy and backward compatibility

- **Database:** additive migrations only, with new enums and columns defaulting to current behaviour (`signing_mode = CUSTODIAL`). No destructive changes; rollback means switching institutions back to `CUSTODIAL`.
- **Contract:** v2 is a fresh deployment (no public v1 exists). Local development databases with v1-anchored certificates can be reset or left as local data. Each certificate already stores `chain_id` and `contract_address`, so mixed history stays explainable.
- **API:** existing endpoints and response shapes unchanged; all wallet features are new endpoints. The certificate response gains optional fields only (signing mode, signer).
- **Web:** wallet features appear only when a wallet is relevant (a wallet-mode institution, or the login option). Custodial UX is unchanged.
- **Must remain unchanged:**
  - hashing spec v1;
  - immutable PDFs;
  - no personal data on-chain;
  - tenant scoping;
  - RBAC;
  - append-only audit;
  - public verification semantics;
  - the Phase 1 privacy rules.

## Security requirements (cross-phase)

1. The server verifies every wallet-submitted transaction independently (document 04 §5); never trust client-reported success.
2. Signature challenges are single-use, short-lived and purpose- and domain-bound; signatures are never stored or logged.
3. Wallets are linked only from authenticated sessions; there's no auto-provisioning.
4. On-chain authority is scoped per institution (v2), and de-authorisation follows every off-chain removal.
5. Separate testnet wallets for admin, relayer and issuer-manager; no real funds; secrets only in the keystore or `.env`.
6. Rate-limit and audit every wallet endpoint; addresses are logged in audit entries, never private data.

## What to implement first

**W0, then W1, then the local part of W2.** Commit Phase 1, record decisions D1–D7, add the shared chain registry and BSC network config, and implement **registry v2 with its full test suite on the local Hardhat chain**.

- **Why the contract comes first:** it's the security-critical foundation that every wallet-signed flow depends on, and it's cheapest to change now, before any public deployment.
- **Parallel work:** W3 (wallet login) can start once W1 is merged. It doesn't touch anchoring.
