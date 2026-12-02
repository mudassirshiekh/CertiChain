# 02 · Existing feature audit

Every feature below was checked against its **implementation**, not just because its file exists. Status values:

- **Complete**: implemented end to end and covered by tests that passed in this audit.
- **Partial**: works, but with a material gap.
- **Missing**: not implemented.

Evidence labels: [Code] read in source · [Test] covered by a test run in this audit · [Run] executed here · [Assumption].

Test results referenced below (all run during this audit) [Run]:

- contracts: 31/31, with 100% line and statement coverage;
- API integration: 142/142 (against a real PostgreSQL test database and a real local Hardhat chain);
- web unit: 30/30;
- browser E2E: 52/52;
- typecheck, lint, format and both production builds pass.

## Summary matrix

| #   | Feature                                 | Status                                                            | Key evidence                                                                                                                                                                                             |
| --- | --------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Authentication and authorization        | **Complete**, but no password reset or MFA                        | [auth.service.ts](../../apps/api/src/modules/auth/auth.service.ts), [session.ts](../../apps/api/src/modules/auth/session.ts), [middleware/auth.ts](../../apps/api/src/middleware/auth.ts); 23 auth tests |
| 2   | User roles and permissions              | **Complete**                                                      | 3 roles; DB `CHECK users_institution_role_check`; `requireRole` on every router                                                                                                                          |
| 3   | Institution and tenant management       | **Complete** (logo upload missing)                                | [institutions.service.ts](../../apps/api/src/modules/institutions/institutions.service.ts) status transitions; `tenantId()` scoping                                                                      |
| 4   | Certificate issuance                    | **Complete**                                                      | [certificates.service.ts](../../apps/api/src/modules/certificates/certificates.service.ts) `createCertificate`; 16 certificate tests                                                                     |
| 5   | Batch certificate issuance              | **Complete** (no downloadable error report)                       | [batches.service.ts](../../apps/api/src/modules/batches/batches.service.ts), [worker/documents.ts](../../apps/api/src/worker/documents.ts); 12 batch tests and 1 E2E test                                |
| 6   | Recipient management                    | **Complete**                                                      | [recipients.service.ts](../../apps/api/src/modules/recipients/recipients.service.ts); tenant-isolation tests                                                                                             |
| 7   | Certificate templates                   | **Complete** (footer text and logo not rendered)                  | [templates](../../apps/api/src/modules/templates), 3 built-in layouts                                                                                                                                    |
| 8   | PDF generation                          | **Complete** (Latin-1 only; no logo or footer)                    | [pdf/CertificateDocument.tsx](../../apps/api/src/pdf/CertificateDocument.tsx), [pdf/render.tsx](../../apps/api/src/pdf/render.tsx)                                                                       |
| 9   | QR code generation                      | **Complete**                                                      | `qrDataUrl(verifyUrl(code))` encodes `${APP_URL}/verify/<code>`                                                                                                                                          |
| 10  | Certificate hashing                     | **Complete**                                                      | [packages/shared/src/hashing.ts](../../packages/shared/src/hashing.ts) spec v1; 8 hashing tests                                                                                                          |
| 11  | Public certificate verification         | **Partial**                                                       | Browser-side chain check complete; the metadata API is complete but uncommitted and not yet used by the UI                                                                                               |
| 12  | Certificate revocation                  | **Complete**                                                      | `revokeCertificate` plus REVOKE job; on-chain revocation tested                                                                                                                                          |
| 13  | Certificate reissue                     | **Complete**                                                      | `reissueCertificate`; anchoring test "reissue anchors the replacement and revokes the original"                                                                                                          |
| 14  | Blockchain anchoring                    | **Complete for custodial signing; never run on a public network** | [worker/anchoring.ts](../../apps/api/src/worker/anchoring.ts); 12 anchoring tests on a real local chain                                                                                                  |
| 15  | Background workers and queues           | **Complete** (single process, serial)                             | [worker/index.ts](../../apps/api/src/worker/index.ts), `blockchain_jobs` with `FOR UPDATE SKIP LOCKED`                                                                                                   |
| 16  | Retry and recovery                      | **Complete**                                                      | Backoff, reconciliation, stale-job reclaim, admin retry endpoints; tested                                                                                                                                |
| 17  | Blockchain explorer integration         | **Partial**                                                       | Links only for Sepolia and Ethereum mainnet; none for BSC or local chains                                                                                                                                |
| 18  | Database schema                         | **Complete** (some columns unused)                                | [schema.prisma](../../apps/api/prisma/schema.prisma), 2 migrations with raw SQL constraints and a trigger                                                                                                |
| 19  | API validation and error handling       | **Complete**                                                      | zod on every input, one error body shape ([errorHandler.ts](../../apps/api/src/middleware/errorHandler.ts))                                                                                              |
| 20  | Automated tests                         | **Complete for current scope** (no CI)                            | 31 + 142 + 30 + 52 tests, all passing                                                                                                                                                                    |
| –   | Dashboard analytics                     | **Partial**                                                       | Counts derived from list totals; no verification statistics                                                                                                                                              |
| –   | Audit log                               | **Complete**                                                      | Append-only trigger; 27 action types; activity UI                                                                                                                                                        |
| –   | Email delivery (invites, notifications) | **Missing** (deliberately deferred)                               | Invitations are copyable one-time links                                                                                                                                                                  |
| –   | CI pipeline and production deployment   | **Missing**                                                       | No `.github/`; nothing deployed                                                                                                                                                                          |

## Detailed findings

### 1. Authentication and authorization: Complete

- **Implementation** [Code]:
  - email and password with **scrypt** (N=2^15, r=8; `lib/security.ts`) and `timingSafeEqual`;
  - a dummy-hash check for unknown emails, so timing doesn't reveal whether an account exists;
  - failed-attempt counter and lockout (`LOGIN_MAX_FAILED_ATTEMPTS`, `LOGIN_LOCKOUT_MINUTES`).
- **Sessions:** opaque random tokens; only their SHA-256 is stored (`sessions.token_hash`). The cookie is `cc_session` (`__Host-cc_session` in production), httpOnly, SameSite=Lax, and Secure in production. Sessions have both an absolute expiry and an idle timeout.
- **CSRF:** state-changing requests must send an allowed `Origin` or `Referer` (`originCheck`).
- **Rate limits:** a general API limit (300 per minute) and a stricter auth limit (10 per 15 minutes).
- **Invitations:** hashed one-time tokens with a TTL; a DB CHECK forbids inviting a platform admin.
- **Limitations:**
  - no "forgot password" flow (only an authenticated password change);
  - no MFA and no email verification;
  - **no wallet authentication of any kind** (see document 04).
- **Risks:** an account that loses its password can only be recovered by an admin, or by a platform operator re-seeding.

### 2. User roles and permissions: Complete

- **Roles** [Code]: `PLATFORM_ADMIN` (has no institution), `INSTITUTION_ADMIN`, `ISSUER`.
- **Enforced in three layers:**
  1. the database (`users_institution_role_check`);
  2. the API (`requireRole(...)` per router, `requireApprovedInstitution` for issuing actions);
  3. the UI (`RequireRole` route guards and role-filtered navigation in [AppLayout.tsx](../../apps/web/src/layouts/AppLayout.tsx)).
- **Permissions:**

| Action                                  | Platform admin         | Institution admin     | Issuer             |
| --------------------------------------- | ---------------------- | --------------------- | ------------------ |
| Approve, suspend or reject institutions | yes                    | –                     | –                  |
| Issue certificates (single or CSV)      | – (has no institution) | yes, when approved    | yes, when approved |
| Revoke, reissue, retry anchoring        | –                      | yes                   | –                  |
| Manage templates, delete recipients     | –                      | yes                   | –                  |
| Team and invitations                    | –                      | yes                   | –                  |
| Activity log                            | yes (all institutions) | yes (own institution) | –                  |

- **Tested** [Test]: issuers can't revoke, manage templates, manage users, invite or read the audit log; pending institutions can't invite or issue.

### 3. Institution and tenant management: Complete (logo upload missing)

- **Self-registration** creates a `PENDING` institution and its first admin. A platform admin moves it through `PENDING → APPROVED | REJECTED` and `APPROVED ⇄ SUSPENDED`, using an explicit transition table [Code].
- **Blocked access:** every request re-checks the session. A session is rejected and deleted if its user isn't `ACTIVE` or its institution is blocked (`BLOCKED_INSTITUTION_STATUSES` in `session.ts`), so suspension takes effect immediately.
- **Tenant isolation:** every institution query goes through `tenantId(req)` and `where: { institutionId }`. Tested for certificates, recipients, templates, users, batches and audit [Test].
- **Each institution's `onchainIssuerId`** is `keccak256(institutionId)` and is stored uniquely.
- **Gap:** `institutions.logo` and `logo_mime_type` exist and are loaded during PDF rendering, but there is no upload endpoint and the PDF doesn't draw a logo [Code].

### 4. Certificate issuance: Complete

- **Inputs:** an existing recipient, or a new one inline (a name mismatch for a known email is rejected).
- **On issue:**
  - a random code (`CC-XXXX-XXXX-XXXX-XXXX`, about 79 bits, with a DB CHECK on the format);
  - a 32-byte salt and `dataHash`;
  - the PDF is rendered **once** and its SHA-256 becomes `fileHash`;
  - one `ISSUE` job is queued in the same transaction [Code].
- **Duplicates:** a partial unique index `certificates_no_duplicate_live` (institution, recipient, `lower(title)`, issue date, where the certificate isn't revoked) stops duplicate live certificates, even under concurrency [Code, Test].
- **Status lifecycle:** `PENDING → ISSUED` only after a confirmed transaction; `FAILED` after retries run out; `REVOKED` from any state.

### 5. Batch certificate issuance: Complete (previously unaudited, now verified)

Pipeline [Code, Test]:

1. **Validate** (`POST /api/batches/validate`, multer upload):
   - UTF-8, at most 2 MB and 1,000 rows;
   - a BOM and flexible headers are accepted;
   - every row is checked against the shared `csvRowSchema`;
   - duplicates are caught within the file (recipient + title + date), across the file (the same email with different names), and against existing data (a different existing recipient name, or "already issued as CC-…");
   - re-uploading the exact same file is detected (`fileSha256`).
   - The result is stored as a `VALIDATED` batch with the staged rows and the row errors.
2. **Confirm** (`POST /api/batches/:id/confirm`):
   - expires 24 hours after validation;
   - requires explicit `skipInvalid` consent when any row has errors;
   - runs **one database transaction**: claims the batch (`VALIDATED → PROCESSING`, so concurrent confirms fail), upserts recipients, creates every certificate (`PENDING`, `dataHash` computed, `batchRowNumber`);
   - a late duplicate rolls back everything with `DUPLICATE_CERTIFICATE`.
3. **Documents** (worker, `generatePendingDocuments`):
   - renders PDFs in chunks of `CHAIN_BATCH_SIZE` (default 50);
   - sets `fileHash`, skipping certificates revoked during rendering;
   - queues one `ISSUE_BATCH` job per chunk.
4. **Anchoring:** one `issueBatch` transaction per chunk (atomic on-chain).
5. **Progress:** `refreshBatchStatus` derives `PROCESSING`, `PARTIAL` or `COMPLETED` from the certificates' statuses. The UI polls while processing.

**Limitations:**

- no downloadable CSV error report (errors show only in the UI);
- PDF rendering is serial within one process;
- a 1,000-row batch needs 20 anchoring transactions, processed one at a time;
- the 24-hour confirmation window is fixed.

**Risk for MetaMask:** steps 3–4 assume a server signer. With user signing, every chunk becomes a wallet prompt (see document 04).

### 6. Recipient management: Complete

- CRUD and search, with email unique per institution (`recipients_institution_id_email_key`).
- Delete is admin-only and blocked when the recipient has certificates (`RECIPIENT_HAS_CERTIFICATES`) [Code, Test].

### 7. Certificate templates: Complete (with gaps)

- **Three built-in layouts** (Classic, Modern, Minimal; `LAYOUTS` in `CertificateDocument.tsx`), seeded as system templates. They can't be edited; "Customize a copy" creates an institution template.
- **Customisable:** colours (validated), heading, up to three signatories, and the default flag. Watermarked PDF preview.
- A template in use can't be deleted [Test].
- **Gap:** `footerText` is accepted by the schema but never rendered or shown in the UI [Code].

### 8. PDF generation: Complete

- Server-side `@react-pdf/renderer`, using built-in PDF fonts, so text is limited to Latin-1 (`PDF_TEXT_REGEX`).
- Stored once in `certificate_files`. Downloads are tenant-scoped and `Cache-Control: private, no-store`.
- **Limits:**
  - non-Latin names can't be issued;
  - PDFs sit in the main database (fine at this scale; plan object storage for growth).

### 9. QR code generation: Complete

- `qrcode` generates a PNG data URL embedded in the PDF. It encodes `${APP_URL}/verify/<code>`, so `APP_URL` must be the public web origin in each environment [Code].

### 10. Certificate hashing: Complete

- **Spec v1** in shared code (also used by the browser):
  - `certIdHash = keccak256(utf8(code))`
  - `issuerId = keccak256(utf8(institutionId))`
  - `dataHash = sha256(canonicalJson(fields + salt))`
  - `fileHash = sha256(pdfBytes)`
- Covered by fixed test vectors [Code, Test].
- **No personal data reaches the chain** [Code: contract stores only bytes32 values and uint64 timestamps].

### 11. Public certificate verification: Partial

- **Browser portal (complete):** `/verify` by ID, by QR link, or by PDF upload (hashed locally and never uploaded). It reads `getCertificate` and `getCertificateByFileHash` over raw JSON-RPC and detects valid, revoked, unknown, tampered and wrong-certificate cases [Code, Test: 8 E2E and 5 unit tests].
- **Metadata API, M5 Phase 1 (complete but uncommitted):**
  - `GET /api/public/verify/certificates/:code` and `/files/:fileHash`;
  - strict allowlist (name, title, institution, dates, status, code);
  - identical 404s for every non-public case;
  - records events with an HMAC'd IP and erases them after 90 days;
  - 17 tests [Code, Test].
- **Gaps:**
  - the UI doesn't call the metadata API yet (M5 Phase 2);
  - without `VITE_CHAIN_RPC_URL` and a registry address the portal shows "not available" by design;
  - explorer links exist only for Sepolia and Ethereum mainnet.

### 12. Certificate revocation: Complete

- Admin-only, reason required. The update succeeds only if the certificate isn't already revoked, so concurrent revokes succeed once [Test].
- A `REVOKE` job writes the revocation on-chain only if the certificate exists there; one revoked before anchoring is never written [Test].
- Failed on-chain revocations can be retried by an admin [Test].

### 13. Certificate reissue: Complete

- Revokes the original and issues a corrected replacement linked by `replacesCertificateId` (unique, so a certificate can be reissued only once). Only changed fields are sent.
- Anchoring of the replacement and on-chain revocation of the original are both tested [Test].

### 14. Blockchain anchoring: Complete for custodial signing

- See document 03.
- Verified against a **real local Hardhat chain** with the real contract [Test]; never against a public network (nothing is deployed publicly).

### 15. Background workers and transaction queues: Complete

- The worker runs inside the API process. It polls every `WORKER_INTERVAL_SECONDS` (default 5), claims jobs with `UPDATE … FOR UPDATE SKIP LOCKED`, and processes **one job at a time** (a single wallet means no nonce races) [Code].
- **Limits:**
  - the host must not sleep;
  - throughput is serial;
  - running several API replicas is safe for claiming jobs but would share one nonce sequence. Several replicas running `sendTransaction` at once is a nonce-collision risk [Assumption: SKIP LOCKED gives one job per replica; nothing coordinates nonces across replicas].

### 16. Retry and recovery: Complete

- **Exponential backoff:** 30 s base, capped at 30 minutes, up to `CHAIN_MAX_ATTEMPTS` (5).
- **Reconciliation:** before sending, the worker reads on-chain state:
  - if the certificate is already on-chain with matching hashes, it is reconciled without resending;
  - if it is on-chain with different hashes, it is flagged `FAILED` and nothing is overwritten.
- **In-flight transactions:** a transaction already in the mempool is waited on rather than duplicated (`previousTransaction`).
- **Crashes:** stale `SUBMITTED` jobs are returned to the queue.
- **Admin retry** endpoints exist for failed issues and revocations, and error messages are cleaned of RPC URLs [Code, Test].

### 17. Blockchain explorer integration: Partial

- **API:** `explorerTxUrl()` maps only chain 11155111 (Sepolia) and chain 1. **Web:** `EXPLORERS` has the same two.
- **Not covered:** BSC Testnet (97) and local chains get no links [Code].

### 18. Database schema: Complete

- 12 models.
- **Raw-SQL safeguards:**
  - role/institution CHECK;
  - email lower-case CHECK;
  - certificate code format CHECK;
  - expiry CHECK;
  - revocation CHECK;
  - the live-duplicate partial unique index;
  - the append-only `audit_logs` trigger [Code].
- **Unused:** institution logo columns, and `verification_events` (it will be written once Phase 1 is committed).

### 19. API validation and error handling: Complete

- Shared zod schemas validate every body, query and parameter.
- One error envelope, `{ error: { code, message, details? } }`.
- Prisma P2002/P2025, multer, JSON and size errors are mapped to proper HTTP codes; production hides stack traces [Code, Test].

### 20. Existing automated tests: Complete for current scope

See document 05 for the inventory. Gaps:

- no CI;
- no real-network or wallet tests;
- PDF-rendering tests are thin (2).

## Features that must keep working through any upgrade

Certificate issuance, batch issuance, revocation, reissue, public verification (including tamper detection), tenant isolation, RBAC, audit logging, the hashing spec v1, PDF immutability, and the "no personal data on-chain" rule. All of these are protected by the passing test suites listed above.
