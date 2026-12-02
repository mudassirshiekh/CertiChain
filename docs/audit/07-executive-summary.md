# 07 · Executive summary: CertiChain audit and MetaMask/BSC upgrade

**Date:** 30 Nov 2026 · **Codebase:** `E:\Projects-01\CertiChain`, commit `4eb93d7` plus uncommitted M5 Phase 1 (public verification API) · **Method:** read the implementation of every feature, and ran every test suite, lint, typecheck and build. No source code, environment file, database or blockchain was modified.

## Bottom line

CertiChain is a **working, well-tested certificate platform**: issuance, batch issuance, revocation, reissue and public verification all work, are anchored on an EVM blockchain, and **every automated test passes**. It currently uses **server-side (custodial) signing on a local test chain**. Nothing is deployed to a public network yet, and there is **no MetaMask or BSC support**.

The supervisor's upgrade is **feasible without rebuilding**. Most of the system is reused. The one unavoidable structural change is the **smart contract's permission model**: today any authorised signing wallet can act for any institution. That is safe with one server wallet, but unsafe once institutions sign with their own MetaMask wallets.

## What is already implemented (verified)

- Email/password authentication with secure sessions, CSRF protection, lockout and rate limits; three roles enforced in the database, API and UI.
- Institution registration and approval, and **tenant isolation**, tested across certificates, recipients, templates, users, batches and audit.
- Certificate issuance: PDF with QR code, salted data hash, file hash, duplicate protection.
- **Batch CSV issuance:** row-level validation, explicit consent to skip invalid rows, atomic confirmation, chunked PDF generation, one on-chain batch transaction per 50 certificates.
- Revocation (database immediately, then on-chain), reissue with corrections, retry and automatic recovery of failed or interrupted transactions.
- Smart contract `CertiChainRegistry`: hashes and timestamps only (no personal data), immutable records, pausable; **100% line coverage**.
- Public verification in the browser, directly against the contract (by ID, QR or PDF upload, including tamper detection).
- Append-only audit log, recipients, three PDF templates, team invitations, platform admin console.

## What is partially implemented

- **Public verification metadata API:** built and tested (M5 Phase 1) but **not committed** and not yet used by the verify page.
- **Dashboard analytics:** counts only; no "verified over time" statistics.
- **Blockchain explorer links:** Sepolia and Ethereum mainnet only.
- **Templates and PDFs:** footer text and institution logo are stored or accepted but never rendered; there's no logo upload.

## What is missing

- **MetaMask connection, wallet-based login, wallet-to-user mapping:** no wallet code exists.
- **BSC Testnet support:** no network configuration or explorer mapping; the default chain is Sepolia.
- **User-controlled transaction signing:** all transactions are signed by one server key.
- **A per-institution on-chain permission model** (required for user signing).
- Any public-network deployment, CI pipeline, password reset, MFA and email delivery.

## What was successfully tested (during this audit)

| Check                                                                | Result                                  |
| -------------------------------------------------------------------- | --------------------------------------- |
| Typecheck, lint, format (all 4 packages)                             | Pass                                    |
| Smart contract tests                                                 | 31/31, 100% line and statement coverage |
| API integration tests (real PostgreSQL plus a real local blockchain) | 142/142                                 |
| Web unit tests                                                       | 30/30                                   |
| Browser end-to-end tests (desktop and mobile)                        | 52/52                                   |
| Production builds                                                    | Pass                                    |

**No failures** of any kind: none pre-existing and none caused by the environment.

## What could not be verified

- **Behaviour on any public blockchain** (Sepolia or BSC Testnet): nothing is deployed, and live transactions were not permitted.
- **Anchoring in your local development environment:** your dev API and chain were stopped during the audit. Anchoring is verified by the automated tests on a local chain.
- **BSC Testnet specifics** (EVM version compatibility, RPC limits, explorer verification API, finality), marked as assumptions in document 04 §7.
- **Production secret handling and hosting** (no production environment exists).
- **One dependency advisory** (a ReDoS in a Prisma CLI sub-dependency): likely not reachable at runtime, but unconfirmed.

## Major technical risks

1. **Contract permission model (critical).** Any wallet with the issuer role can write under, or revoke, any institution's certificates. This must be fixed (registry v2) **before** institution wallets can sign.
2. **On-chain and off-chain permission drift.** Deactivating a user in the app doesn't stop their wallet calling the contract directly; on-chain de-authorisation must be part of the workflow.
3. **Never run on a public network:** RPC limits, gas and reliability on BSC Testnet are untested.
4. **Batch UX with user signing:** 1,000 rows means 10–20 MetaMask approvals; abandoned signatures leave certificates pending.
5. **Gas funding:** every signing wallet needs testnet BNB.
6. **The uncommitted Phase 1 work** should be committed before the upgrade starts.

## What to implement first

1. **Commit the M5 Phase 1 work and confirm the key decisions:**
   - keep server signing alongside MetaMask as a per-institution mode (**recommended**);
   - BSC Testnet replaces Sepolia;
   - wallet login as an additional sign-in method.
2. **Add BSC Testnet configuration and redesign the contract (registry v2)** with per-institution wallet permissions, fully tested on a local chain.
3. **Then:**
   - MetaMask connection and wallet login;
   - on-chain wallet authorisation by the platform admin;
   - wallet-signed issue and revoke;
   - wallet-signed batches;
   - end-to-end and live testnet acceptance.

The full plan, with acceptance criteria per phase, is in [06-implementation-roadmap.md](06-implementation-roadmap.md).

## Existing features that must remain unchanged

- **Certificates:** issuance, batch issuance, revocation and reissue behaviour, including atomic batch confirmation and duplicate protection.
- **Hashing and documents:** the hashing specification (v1), and PDFs that are immutable once issued.
- **Data protection:** no personal data on-chain; tenant isolation; role-based permissions; the append-only audit log.
- **Verification:** public verification semantics (the blockchain stays authoritative, PDFs are checked locally) and the Phase 1 privacy rules.
- **Existing sign-in:** password login and sessions. Wallet login is added, not substituted.
- **Tests:** every existing automated test must keep passing through each phase.

## Report index

| Document                                                                           | Contents                                                                     |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [01-project-architecture.md](01-project-architecture.md)                           | Repository, stack, runtime architecture, commands, Git state                 |
| [02-existing-feature-audit.md](02-existing-feature-audit.md)                       | All 20 feature areas with status, evidence, limitations, risks               |
| [03-blockchain-architecture-audit.md](03-blockchain-architecture-audit.md)         | Network, signing, keys, storage, confirmation, recovery, revocation, batches |
| [04-metamask-bsc-integration-analysis.md](04-metamask-bsc-integration-analysis.md) | Custodial vs user signing, contract v2, capability-by-capability plan        |
| [05-security-and-testing-audit.md](05-security-and-testing-audit.md)               | Test results, security review, wallet security requirements, coverage gaps   |
| [06-implementation-roadmap.md](06-implementation-roadmap.md)                       | Phases W0–W7, schema/env changes, migration, acceptance criteria             |
