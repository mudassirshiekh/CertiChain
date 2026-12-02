# 04 · MetaMask and BSC Testnet integration analysis

**Scope:** how to add MetaMask connection, wallet-based authentication, BSC Testnet support and user-signed transactions to the **existing** system without breaking issuance, batch issuance, revocation, reissue, verification or tenant isolation. Facts about the current code are verified (see documents 02 and 03). Statements about BSC or MetaMask behaviour that weren't verified in this environment are marked **[Assumption]** and must be confirmed during implementation.

## 1. Current versus proposed signing architecture

| Aspect                  | Current: custodial (verified)                | Proposed: user-controlled (MetaMask)                                                                             |
| ----------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Who signs               | One server hot wallet (`ISSUER_PRIVATE_KEY`) | Each authorised user's own wallet, approved in MetaMask                                                          |
| Keys on the server      | Yes, the issuer key                          | **None needed** for wallet-mode institutions                                                                     |
| Gas paid by             | The platform                                 | Each institution's signing wallet (tBNB on testnet)                                                              |
| Nonce management        | Server (serial worker, one wallet)           | MetaMask, per wallet                                                                                             |
| When anchoring happens  | Automatically, in the background             | Only when a user approves the transaction; can be declined or abandoned                                          |
| Batch of 1,000 rows     | 20 transactions, no user interaction         | 20 wallet prompts, unless chunks get bigger (see §6)                                                             |
| On-chain authority      | One global `ISSUER_ROLE`                     | **Must be scoped per institution** (contract change, §3)                                                         |
| Compromise impact       | Server key leak affects every institution    | One wallet leak affects only that institution's records, once the authority is scoped                            |
| Accountability on-chain | "The platform attests this"                  | The specific wallet (person) that signed                                                                         |
| Failure modes           | RPC/gas errors (retry with backoff)          | Plus: user rejection, wrong network, insufficient tBNB, closed tab, sped-up or cancelled (replaced) transactions |

**Recommendation: a hybrid with a per-institution signing mode.** Keep the custodial path (`CUSTODIAL`), which is proven and fully tested, and add a `WALLET` mode in which MetaMask signs.

- **Existing behaviour stays as it is:** existing institutions and all current tests remain on `CUSTODIAL` by default, so nothing regresses.
- **Supervisor requirement:** wallet-mode institutions get user-controlled signing.
- **Development and testing** still work without MetaMask.
- **Decision needed:** if the supervisor requires _only_ user-signed transactions, custodial mode can later be disabled per environment. The code paths should still stay separate.

## 2. Target flow (WALLET mode)

The server keeps doing what it does well: validation, PDF rendering, hashing and tenant checks. The browser only signs a transaction the server prepared. The server **never trusts the browser's claim** that a transaction succeeded; it verifies the transaction on-chain itself.

```mermaid
sequenceDiagram
  participant U as User (MetaMask)
  participant W as Web app
  participant A as API
  participant C as BSC Testnet (registry v2)
  W->>A: POST /api/certificates (unchanged: validates, renders PDF, hashes)
  A-->>W: certificate PENDING, anchoring = AWAITING_SIGNATURE
  W->>A: GET /api/anchoring/{job}/transaction
  A-->>W: chainId, registry address, function and exact args (server-computed hashes)
  W->>U: wallet_switchEthereumChain(97) if needed, estimateGas, show cost in tBNB
  U->>C: eth_sendTransaction (user approves)
  W->>A: POST /api/anchoring/{job}/submitted {txHash}
  A->>C: fetch tx + receipt independently, wait for confirmations
  A->>A: verify chain, to, from (linked + authorised wallet), event args = DB hashes, same institution
  A-->>W: certificate ISSUED (existing polling picks it up)
```

A **server-side watcher** (a reworked worker loop) also reconciles `AWAITING_SIGNATURE`/`SUBMITTED` items by reading on-chain state. It catches transactions whose tab was closed after sending, and transactions MetaMask replaced (speed-up or cancel changes the hash). This reuses the existing reconciliation logic (`getCertificate`, then `findIssuedEvent`).

## 3. Required smart-contract change (registry v2)

The current contract can't safely accept several institution wallets (see document 03: the global `ISSUER_ROLE` has no link to `issuerId`). Proposed **minimal v2**, keeping the storage layout, hashes, events and read API compatible:

```solidity
bytes32 public constant RELAYER_ROLE = keccak256("ISSUER_ROLE");      // existing custodial wallet keeps working
bytes32 public constant ISSUER_MANAGER_ROLE = keccak256("ISSUER_MANAGER_ROLE"); // platform admin wallet

uint8 constant CAN_ISSUE = 1; uint8 constant CAN_REVOKE = 2;
mapping(bytes32 issuerId => bool) public issuerActive;
mapping(bytes32 issuerId => mapping(address wallet => uint8)) public walletPermissions;

function setIssuerActive(bytes32 issuerId, bool active) external onlyRole(ISSUER_MANAGER_ROLE);
function setWalletPermissions(bytes32 issuerId, address wallet, uint8 perms) external onlyRole(ISSUER_MANAGER_ROLE);
// issue/issueBatch: require issuerActive[issuerId] && (relayer || walletPermissions[issuerId][msg.sender] & CAN_ISSUE)
// revoke:           require relayer || walletPermissions[record.issuerId][msg.sender] & CAN_REVOKE
// events gain the signer: CertificateIssued(..., address indexed signer), WalletPermissionsSet, IssuerStatusSet
```

- **Why this design:**
  - an institution can only write and revoke inside its **own** `issuerId` namespace;
  - suspending an institution on-chain (`setIssuerActive(false)`) stops direct-to-contract issuance that bypasses the app;
  - the existing custodial flow keeps working through `RELAYER_ROLE`.
- **Redeployment:** v1 is deployed only on local chains, so v2 can replace it with **no on-chain data migration**. Certificates in local dev databases anchored on v1 must be re-anchored or left as local test data.
- **Compatibility:**
  - `getCertificate`, `getCertificateByFileHash`, `exists` and `isActive` stay unchanged, so the browser verifier and Phase 1 need no change;
  - the hash spec v1 is unchanged.
- **Must stay unchanged:** immutability (issue once, revoke once), no personal data on-chain, the 100-item batch limit, pausability.

## 4. Capability analysis

Classification: **Reuse** (works as-is) · **Modify** (existing code changes) · **New** · **Optional**.

| Capability                              | Approach                                                                                                                                                                                                                                                                                                                         | Class                                | Notes and dependencies                                                                                                             |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Connect and disconnect MetaMask         | EIP-1193 provider via **EIP-6963** discovery (choose MetaMask even with several wallet extensions installed); `eth_requestAccounts`; "disconnect" clears app state (wallets have no programmatic disconnect)                                                                                                                     | New                                  | Web only. Handle `accountsChanged` and `chainChanged`                                                                              |
| Wallet ownership verification           | **Server-generated EIP-4361 (Sign-In with Ethereum) message**: the server builds and stores the exact text (domain, address, URI, chain ID, nonce, issued-at, expiry); the user `personal_sign`s it; the server checks the signature against the **stored** message with `ethers.verifyMessage` (ethers is already a dependency) | New                                  | No message parsing needed, so a smaller attack surface. Smart-contract wallets (EIP-1271) aren't supported initially               |
| Signature replay prevention             | 128-bit random nonce, stored hashed, **single use** (an atomic `UPDATE … WHERE used_at IS NULL`), 5-minute expiry, bound to purpose (`LOGIN` or `LINK`), domain, URI and chain ID                                                                                                                                                | New                                  | Mirrors the existing token patterns (invitation and session hashes)                                                                |
| Wallet-based authentication             | `POST /api/auth/wallet/nonce` then `POST /api/auth/wallet/login` produces the **same DB session cookie** as password login                                                                                                                                                                                                       | New, plus reuse of the session layer | `createSession`, `resolveSession`, cookies, CSRF Origin check and rate limits are reused unchanged. Lockout and audit apply too    |
| Wallet to user and institution mapping  | New `user_wallets` table (address unique, lower-case, `user_id`, `verified_at`, `revoked_at`). A wallet is **linked only by an already signed-in user** (password session plus signature), never auto-provisioned                                                                                                                | New                                  | Prevents account takeover through wallet sign-in. Institution and role still come from the user. **Tenant isolation is unchanged** |
| Account creation by wallet only         | Not recommended initially. `users.password_hash` is NOT NULL; wallet login is offered as an extra method                                                                                                                                                                                                                         | Optional                             | If required later: make the password nullable and add a recovery path                                                              |
| On-chain authorisation of wallets       | Institution admin requests it; the **platform admin signs** `setWalletPermissions` with MetaMask (their wallet holds `ISSUER_MANAGER_ROLE`); the server verifies the event and stores the on-chain status                                                                                                                        | New                                  | Roles map to permissions: ISSUER gets CAN_ISSUE, INSTITUTION_ADMIN gets CAN_ISSUE + CAN_REVOKE                                     |
| BSC Testnet detection and switching     | Compare `eth_chainId` with the configured chain; `wallet_switchEthereumChain` (0x61), falling back to `wallet_addEthereumChain` on error 4902                                                                                                                                                                                    | New                                  | Chain metadata (name, symbol tBNB, RPC, explorer) in one shared chain registry                                                     |
| User-approved issuance                  | Server prepares the call (§2); the web app sends it; the server verifies the receipt and event                                                                                                                                                                                                                                   | New flow on top of reused issuance   | `createCertificate`, PDF, hashing and the duplicate index are **reused**. Only the anchoring step changes                          |
| User-approved revocation                | Same pattern with `revoke(certIdHash)`; DB revocation stays immediate (existing semantics)                                                                                                                                                                                                                                       | Modify                               | Admin-only, as today; the wallet needs CAN_REVOKE                                                                                  |
| Reissue                                 | Reuses revoke and issue; two signatures (revoke the original, issue the replacement), or one with an optional `reissue` function in v2                                                                                                                                                                                           | Modify                               | Today it's two jobs                                                                                                                |
| Batch issuance                          | DB validation and confirm (atomic) and chunked PDF rendering are **reused**; each chunk becomes an `AWAITING_SIGNATURE` job signed in the browser one after another, with a resumable "Sign chunk n of m" UI                                                                                                                     | Modify                               | The 100-item contract limit stays. See §6 for chunk size                                                                           |
| Transaction confirmation tracking       | Reuse `waitForConfirmations`, `previousTransaction` and `markAnchored`; add server-side checks of `from`, `to`, chain ID and event arguments                                                                                                                                                                                     | Modify                               | The existing polling UI is reused                                                                                                  |
| Gas fee estimation                      | `eth_estimateGas` plus the wallet's fee suggestion; show the cost in tBNB and check the balance before prompting                                                                                                                                                                                                                 | New                                  | Display only; the wallet stays authoritative                                                                                       |
| Transaction rejection handling          | EIP-1193 error **4001** leaves the item `AWAITING_SIGNATURE` (not `FAILED`); show a toast and a "Sign again" button                                                                                                                                                                                                              | New                                  | No automatic retry without the user                                                                                                |
| Failed or replaced transaction recovery | Reconcile by **on-chain state** (record present with matching hashes), not by tx hash. A reverted transaction returns the item to awaiting signature, with its reason                                                                                                                                                            | Modify                               | Existing reconciliation is the core of this                                                                                        |
| Contract compatibility                  | Registry v2 (§3); read API unchanged                                                                                                                                                                                                                                                                                             | Modify                               | Redeploy on BSC Testnet                                                                                                            |
| Blockchain explorer                     | Add chain 97 to one shared chain registry used by both API and web: `https://testnet.bscscan.com/tx/…` and `/address/…`                                                                                                                                                                                                          | Modify                               | Today two hard-coded maps (Sepolia and mainnet)                                                                                    |
| Verification events / Phase 1 API       | Unchanged                                                                                                                                                                                                                                                                                                                        | Reuse                                | Chain-agnostic                                                                                                                     |

## 5. Authorisation and tenant-isolation rules (non-negotiable)

When accepting a wallet-signed transaction, the API must check **all** of the following before marking anything `ISSUED` or revocation-confirmed:

1. `chainId` is the configured chain, and `to` is the configured registry.
2. The receipt status is 1, with at least `CHAIN_CONFIRMATIONS` confirmations.
3. `from` is a wallet **linked to an active user of the requesting institution**, with the role required for the action (issue: admin or issuer; revoke: admin).
4. The decoded `CertificateIssued` and `CertificateRevoked` events match, item by item, the certificates' `certIdHash`, `dataHash`, `fileHash` and `issuerId` **as stored in the database**. The certificates must belong to the requesting institution (no marking another tenant's rows with your own transaction).
5. The certificate is still in the expected state (`PENDING`, or `REVOKED` and not yet confirmed). Updates are idempotent.
6. Deactivating a user, changing their role, or suspending an institution must trigger **on-chain de-authorisation** (`setWalletPermissions(…, 0)` or `setIssuerActive(false)`). Until that's confirmed, the UI warns and the API refuses that wallet's submissions. Off-chain deactivation alone **does not** stop a wallet from calling the contract directly.

## 6. Batch issuance specifics

- **Measured gas:** about 116k per certificate in a batch of 100, roughly 11.6M gas per 100-item transaction (contracts README).
- **Chunk size:**
  - a chunk size of 50 gives 20 prompts for 1,000 rows;
  - 100 gives 10 prompts, if the BSC Testnet block gas limit and RPC estimate allow it **[Assumption: BSC block gas limits are far above 12M; confirm]**;
  - make chunk size a per-mode setting.
- **The UX must:**
  - show progress;
  - resume after a reload, since jobs persist server-side;
  - never send two chunks in parallel from the same wallet (MetaMask queues them, but rejection handling gets confusing);
  - let a different authorised wallet of the same institution continue.
- **Atomicity stays as it is:** the database confirm is all or nothing; each on-chain chunk is all or nothing.

## 7. BSC Testnet facts to confirm at implementation time

| Item                    | Expected value                                                                          | Status                                                                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chain ID                | 97 (`0x61`)                                                                             | Widely documented; confirm                                                                                                                               |
| Native currency         | tBNB                                                                                    | Confirm                                                                                                                                                  |
| Explorer                | `https://testnet.bscscan.com`                                                           | Confirm                                                                                                                                                  |
| Public RPC              | BNB Chain's `data-seed-prebsc-*` endpoints or a provider (NodeReal, Ankr, QuickNode, …) | **[Assumption]** Rate limits and `eth_getLogs` range caps likely; use a dedicated provider key server-side and a restricted or public key in the browser |
| Faucet                  | Official BNB Chain testnet faucet                                                       | **[Assumption]** Requirements change; fund test wallets early                                                                                            |
| EVM version             | Supports Cancun opcodes                                                                 | **[Assumption]** Otherwise compile v2 with `evmVersion: "shanghai"`                                                                                      |
| Finality and block time | Fast finality, short blocks                                                             | **[Assumption]** Pick `CHAIN_CONFIRMATIONS` (e.g. 3) after measuring                                                                                     |
| Contract verification   | BscScan through the Etherscan-compatible API                                            | **[Assumption]** Confirm the API key model                                                                                                               |

## 8. Library choice

- **Web:** add **one** wallet library.
  - **`viem`** is recommended: tree-shakeable, typed contract calls from the existing generated `as const` ABI, built-in chain definitions including BSC Testnet, and EIP-6963-friendly.
  - **Alternative:** `ethers` v6 `BrowserProvider`, the same library the API already uses, so there's one mental model, but a larger bundle.
  - `wagmi` is **optional**: it integrates with the TanStack Query already in use, but adds more than this feature needs.
- **API:** no new dependency is needed. `ethers.verifyMessage` checks signatures against the stored message, and the existing provider handles receipts and logs.
- **Contracts:** OpenZeppelin `AccessControl` is already present. The v2 change needs no new packages.

## 9. Reuse summary

- **Reused unchanged:**
  - hashing spec v1;
  - PDF and QR generation;
  - certificate, recipient and template services;
  - the batch validate and confirm pipeline and chunked PDF rendering;
  - sessions, cookies, CSRF and rate limits;
  - audit logging;
  - tenant scoping;
  - the browser verifier and the Phase 1 public API;
  - the read API of the contract.
- **Modified:**
  - the contract (v2 authorisation);
  - the worker (it becomes a confirmer and reconciler for wallet mode while keeping the custodial signer);
  - the `blockchain_jobs` statuses;
  - explorer and chain configuration;
  - Hardhat networks;
  - certificate, batch and admin UIs (signing actions and status);
  - environment variables.
- **New:**
  - the wallet tables (`user_wallets`, `auth_nonces`, wallet on-chain permission state);
  - the institution `signing_mode`;
  - wallet auth endpoints;
  - prepare/submit anchoring endpoints;
  - the wallet connection layer in the web app;
  - the network switch;
  - the gas estimate UI;
  - on-chain permission management UI for the platform admin;
  - E2E wallet test harness.

## 10. Main risks

1. **Off-chain/on-chain permission drift.** A deactivated user's wallet can still sign until it's de-authorised on-chain. Mitigation: rule 6 in §5, plus a reconciliation view.
2. **Orphan on-chain records.** An authorised wallet can anchor hashes the app never created. v2 confines this to its own institution, and the M5 Phase 2 verify page must flag "on-chain but unknown to the issuer" records.
3. **UX friction on large batches**, and abandoned signatures leaving certificates `PENDING` indefinitely. Needs clear status, reminders and an expiry policy.
4. **Gas funding:** every signing wallet needs tBNB, and faucet limits may slow testing.
5. **Public RPC limits** (log ranges, rate limits) on BSC Testnet **[Assumption]**.
6. **Scope creep** if wallet-only accounts, smart-contract wallets or mobile wallets (WalletConnect) are added at once; treat them as optional follow-ups.
