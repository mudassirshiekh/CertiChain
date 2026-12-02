# Wallet integration design (phases W3–W6)

**Status:**

- **W3 (wallet authentication) is implemented.** See [progress.md](progress.md) for what was built. Two choices differ from the original sketch here:
  - the table is `user_wallets` without `label`/`revoked_at`: unlinking deletes the row, and the audit log keeps the history;
  - challenges carry a `SIGNUP` purpose for wallet sign-up and invitation acceptance.
- **W4–W6 remain prepared, not implemented.**
- **W5 must use `issueBatchAttested`** (registry v2 attestation, §5): the original plain `issueBatch` path for institution wallets was replaced to close the certificate-ID squatting risk.

Two rules underlie everything here:

1. **A wallet is an identity proof, never an authority.** Wallet ownership never grants a role, an institution or a permission. Those still come only from the user record (`users.role`, `users.institution_id`) and, on-chain, from `ISSUER_MANAGER_ROLE` grants.
2. **The server never trusts the browser about the chain.** Every wallet-submitted transaction is fetched and verified by the API from its own RPC before any certificate status changes.

## 1. Integration points in the existing code

| Concern                           | Existing code (reused)                                                                                            | Change                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Sessions after wallet login       | `createSession()` / `resolveSession()` in `apps/api/src/modules/auth/session.ts`                                  | None: wallet login calls `createSession` exactly like password login                             |
| CSRF, rate limits                 | `originCheck`, `createRateLimiters().auth` in `middleware/security.ts`                                            | Wallet endpoints sit behind the existing auth limiter                                            |
| Audit                             | `recordAudit()` plus `AUDIT_ACTIONS` in `packages/shared/src/constants.ts`                                        | New actions (§6)                                                                                 |
| Job queue                         | `blockchain_jobs` (types `ISSUE`, `ISSUE_BATCH`, `REVOKE`; statuses `QUEUED`, `SUBMITTED`, `CONFIRMED`, `FAILED`) | New status `AWAITING_SIGNATURE`; `signer_address`, `signing_mode` columns                        |
| Worker                            | `processNextBlockchainJob()` claims `status = 'QUEUED'` only                                                      | Wallet-mode jobs are created as `AWAITING_SIGNATURE`, so the custodial worker never touches them |
| Reconciliation                    | `runIssue` / `runRevoke`: on-chain state first, `findIssuedEvent`, `markAnchored`                                 | Reused by the wallet transaction verifier and reconciler                                         |
| User deactivation and role change | `updateUser()` in `modules/users/users.service.ts` (transaction plus audit)                                       | Hook: mark the user's wallet permissions `PENDING_REVOKE`                                        |
| Institution suspension            | `changeInstitutionStatus()` in `modules/institutions/institutions.service.ts`                                     | Hook: create a pending `setIssuerSuspended` task                                                 |
| Chain metadata                    | `packages/shared/src/chains.ts` (done in W1)                                                                      | Used by the web network switch (`wallet_addEthereumChain` params)                                |
| Contract                          | `CertiChainRegistryV2` (done in W2-local)                                                                         | Already enforces per-institution scope on-chain                                                  |

## 2. Database (additive migration)

```prisma
enum SigningMode { CUSTODIAL WALLET }
enum WalletChallengePurpose { LOGIN LINK }
enum WalletPermissionStatus { PENDING_GRANT ACTIVE PENDING_REVOKE REVOKED }

model Institution { signingMode SigningMode @default(CUSTODIAL) @map("signing_mode") /* … */ }

model UserWallet {               // @@map("user_wallets")
  id         String    @id @default(uuid()) @db.Uuid
  userId     String    @map("user_id") @db.Uuid
  address    String    @unique @db.Char(42)   // lower-case, CHECK (address ~ '^0x[0-9a-f]{40}$')
  label      String?   @db.VarChar(60)
  verifiedAt DateTime  @map("verified_at")
  lastUsedAt DateTime? @map("last_used_at")
  revokedAt  DateTime? @map("revoked_at")
}

model WalletChallenge {          // @@map("wallet_challenges")
  id        String                 @id @default(uuid()) @db.Uuid
  nonceHash String                 @unique @map("nonce_hash") @db.Char(64) // SHA-256 of the nonce
  address   String                 @db.Char(42)
  purpose   WalletChallengePurpose
  userId    String?                @map("user_id") @db.Uuid // LINK only: the signed-in user
  message   String                 @db.VarChar(2000)        // the exact text the user signs
  expiresAt DateTime               @map("expires_at")
  usedAt    DateTime?              @map("used_at")
}

model WalletPermission {         // @@map("wallet_permissions"): mirror of on-chain state
  id            String                 @id @default(uuid()) @db.Uuid
  institutionId String                 @map("institution_id") @db.Uuid
  walletId      String                 @map("wallet_id") @db.Uuid
  permissions   Int                    // 1 = ISSUE, 2 = REVOKE (WALLET_PERMISSION_* in shared)
  status        WalletPermissionStatus
  txHash        String?                @map("tx_hash") @db.Char(66)
  confirmedAt   DateTime?              @map("confirmed_at")
}
```

`blockchain_jobs`: add enum value `AWAITING_SIGNATURE`, plus nullable `signer_address` and `signing_mode` (default `CUSTODIAL`). Every existing row and every existing code path stays valid.

## 3. Wallet ownership and authentication (W3)

**Challenge**: `POST /api/auth/wallet/challenge { address, purpose }`

- `LINK` requires a session; `LOGIN` doesn't.
- The server generates a 128-bit nonce and builds an **EIP-4361** message:
  - domain = `APP_URL` host;
  - URI = `APP_URL`;
  - version 1;
  - chain ID = the configured `CHAIN_ID`;
  - a purpose-specific statement;
  - issued-at, and expiration = now + 5 minutes.
- It stores `sha256(nonce)` plus the exact message, and returns only the message.

**Verify**: `POST /api/auth/wallet/login { message, signature }` (or `POST /api/wallets` for LINK).

1. Find the challenge by the hash of the nonce parsed from the stored record (look it up by the message's nonce, then compare the **whole message string** with the stored one; no field-by-field trust).
2. **Consume atomically:** `UPDATE wallet_challenges SET used_at = $now WHERE id = $id AND used_at IS NULL AND expires_at > $now` must affect exactly 1 row. Otherwise reject: replay, expired or concurrent use. Pass `$now` as a JS `Date` (CLAUDE.md gotcha).
3. `ethers.verifyMessage(message, signature)` must equal the challenge address (checksum-insensitive). EOAs only; EIP-1271 isn't supported.
4. The purpose must match the endpoint.
5. **LOGIN:** the address must belong to a non-revoked `user_wallets` row whose user is `ACTIVE` and whose institution isn't blocked. Then `createSession()` and audit `AUTH_WALLET_LOGIN_SUCCEEDED`. Failures give a generic error, audit `AUTH_WALLET_LOGIN_FAILED`, and count toward the auth limiter.
6. **LINK:** `userId` must equal the current session's user, and the address must not be linked to anyone (unique index). Insert `user_wallets` and audit `WALLET_LINKED`.

Signatures are never stored or logged. Addresses are logged lower-case.

## 4. On-chain wallet authorisation (W4)

- **Request:** an institution admin requests permissions for a team member's linked wallet: ISSUER gets `ISSUE`, INSTITUTION_ADMIN gets `ISSUE | REVOKE`, mirroring today's RBAC. This creates a `PENDING_GRANT` row.
- **Approval:** the platform admin's UI prepares `authorizeWallet(wallet, issuerId, perms)`, `deauthorizeWallet`, `rotateWallet` or `setIssuerSuspended`. They sign it in MetaMask with the `ISSUER_MANAGER_ROLE` wallet. The API verifies the receipt and the `WalletAuthorizationChanged` / `IssuerSuspensionChanged` event, then sets the mirror row `ACTIVE` or `REVOKED`.
- **Off-chain removal triggers:**
  - a user deactivated, a role downgraded, or a wallet unlinked sets their wallet permissions to `PENDING_REVOKE`;
  - an institution suspended or rejected creates a pending suspension.
  - The API **immediately** refuses transactions from those wallets, and the platform admin sees a "de-authorise on-chain" task until it's confirmed.
- **Signing mode:** an institution may switch to `WALLET` only when at least one wallet is `ACTIVE`.

## 5. Wallet-signed anchoring (W5, W6)

**Prepare:** `GET /api/anchoring/jobs/:id/transaction`

- Tenant-scoped and role-checked (revoke needs an admin).
- The job must be `AWAITING_SIGNATURE` and belong to the caller's institution.
- Returns chain ID, registry address, function name and **server-computed** args from the database: `certIdHash`, `dataHash`, `fileHash` and the institution's `onchainIssuerId`.
- The browser never computes or edits hashes.
- **Issuance attestation (required by registry v2):**
  - The prepare step also returns the platform's EIP-712 `IssueAuthorization` signature for `issueBatchAttested(items, deadline, v, r, s)`, signed with the `ATTESTER_ROLE` key. That needs a new `ATTESTER_PRIVATE_KEY` in the API environment: testnet only, never logged, never the relayer or a funded key.
  - The attestation binds `wallet` (the user's linked, permitted wallet), `issuerId`, `itemsHash = keccak256(abi.encode(items))` and a short `deadline` (e.g. 1 hour).
  - The server only attests certificates of the caller's institution that are `PENDING` in its own database. Codes and PDF hashes are globally unique in the database, so no institution can obtain an attestation for another institution's records.

**Browser:**

1. EIP-6963 provider discovery (MetaMask).
2. `eth_chainId` check, then `wallet_switchEthereumChain(0x61)`, falling back to `wallet_addEthereumChain(getChain(97))` on error 4902.
3. `eth_estimateGas` and a balance check, showing the cost in tBNB.
4. `eth_sendTransaction`.
5. Rejection (4001) leaves the job `AWAITING_SIGNATURE` with a "Sign again" button.

**Submit:** `POST /api/anchoring/jobs/:id/submitted { txHash }` stores `txHash` and `signer_address` and sets the job to `SUBMITTED`. **Nothing is marked issued yet.**

**Verifier (server, independent RPC):** a job becomes `CONFIRMED` only if **all** of these hold.

1. The transaction exists with `chainId == CHAIN_ID` and `to == REGISTRY_ADDRESS`.
2. `from` equals a wallet linked to an active user of the job's institution, with an `ACTIVE` permission row covering the action.
3. The receipt status is 1, with confirmations ≥ `CHAIN_CONFIRMATIONS`.
4. The decoded `CertificateIssued` / `CertificateRevoked` events cover exactly the job's certificates. Each event's `certIdHash`, `dataHash`, `fileHash` and `issuerId` must equal the database values; events for anything else are ignored and never applied.
5. The certificates are still in the expected state. Then `markAnchored()` (reused) and audit `CERTIFICATE_ANCHORED` with `signer`.

**Reconciler:** a periodic pass over `AWAITING_SIGNATURE` and `SUBMITTED` wallet jobs.

- Reads `getCertificate` for each certificate. If the record exists with matching hashes, it locates the transaction via `findIssuedEvent` (paged log queries) and applies the verifier. This covers MetaMask speed-up or cancel (new hash), closed tabs and lost submit calls.
- A reverted or dropped transaction returns the job to `AWAITING_SIGNATURE` with the reason.
- A mismatching on-chain record sets the certificate to `FAILED` (existing rule: never overwrite).

**Batches (W6):** `generatePendingDocuments()` creates `AWAITING_SIGNATURE` chunk jobs for wallet-mode institutions, with a chunk size of 100 or less. The batch page shows "Sign chunk n of m", signed one chunk at a time and resumable; any permitted wallet of the same institution may continue.

## 6. New audit actions

`WALLET_LINKED`, `WALLET_UNLINKED`, `AUTH_WALLET_LOGIN_SUCCEEDED`, `AUTH_WALLET_LOGIN_FAILED`, `WALLET_PERMISSION_REQUESTED`, `WALLET_PERMISSION_CHANGED`, `INSTITUTION_SIGNING_MODE_CHANGED`, `CERTIFICATE_SIGNATURE_SUBMITTED`.

## 7. Required tests (to write with each phase)

- **W3:**
  - challenge reuse, expiry, concurrent double use;
  - tampered message, wrong signer, wrong domain or chain;
  - LINK/LOGIN purpose confusion;
  - unlinked wallet login;
  - address already linked;
  - deactivated user or blocked institution;
  - rate limit;
  - audit entries.
- **W4:** permission mirror changes only after a verified event; hooks on deactivation, role change and suspension; mode switch needs an active wallet.
- **W5:** verifier rejects:
  - the wrong chain or contract;
  - an unlinked or unpermitted `from`;
  - another institution's certificates;
  - mismatched hashes;
  - a reverted transaction;
  - insufficient confirmations.

  The reconciler handles a replaced transaction and an abandoned signature. Custodial tests stay green.

- **W6:** a 1,000-row batch with ⌈1000/chunk⌉ signatures; rejection mid-batch resumes; no double anchoring.
- **E2E:** Playwright with a test-only injected EIP-1193 provider backed by a Hardhat development account (app code unchanged; discovered through EIP-6963).
