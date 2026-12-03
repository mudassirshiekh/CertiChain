# Non-demo institution onboarding: audit and plan

3 December 2026. **Phase 1 is implemented (section 11) and committed locally: not deployed. Everything else is still a plan.** Sections 1 to 10 describe the state before Phase 1. Staging stays on BSC Testnet (chain 97) with the production-role registry `0x6608CB3bee68cEc5dC21A04A5eAf89f3d90AFe42`.

## 1. What already works

- Registration with demo registration off creates a non-demo, `PENDING` institution on the `PRODUCTION` registry target (`auth.service.ts:87-105`, `registries.ts:41`).
- Only `APPROVED` institutions can issue, revoke, reissue, batch, add recipients or users, and request wallet permissions (`middleware/auth.ts:37`).
- Public verification, sharing (LinkedIn, WhatsApp, achievement) and badge promotion already require a non-demo, approved, not suspended institution and an active record (`verify/trust.ts`, `share/lib.ts`, `badges.service.ts`). No new sharing code is needed.
- Demo status is stored per institution. No application path changes `is_demo`; a database CHECK allows the sandbox registry only for demo institutions.
- Read-only chain check of the production-role registry:

| Wallet   | Address       | Role held      | Balance (tBNB) |
| -------- | ------------- | -------------- | -------------- |
| admin    | `0xBa22…57f9` | DEFAULT_ADMIN  | 0.0058         |
| relayer  | `0x5aa5…f0B4` | RELAYER        | 0.0300         |
| attester | `0xbA95…35f9` | ATTESTER       | 0 (signs only) |
| manager  | `0x76a8…4599` | ISSUER_MANAGER | 0.0094         |

At the sample issuance cost (0.0000144 tBNB) the relayer covers roughly 2,000 single issuances.

## 2. Findings

| ID  | Severity | Finding                                                                                                                                                                                                                                                                                                                                                                       | Evidence                                                                                                    |
| --- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| F1  | Blocker  | The live database is a free Render Postgres: no backups of any kind, expires 1 January 2027, deleted 14 days later.                                                                                                                                                                                                                                                           | [Render free](https://render.com/docs/free), [backups](https://render.com/docs/postgresql-backups); W20 §18 |
| F2  | Blocker  | An institution admin can change name and website at any status. Public verification shows the **current** name, and the data hash covers the institution ID, not the name. A verified institution could rename itself to another organisation, including on old certificates. Today a demo institution can also rename past the reserved-name check (it stays labelled demo). | `institutions.service.ts:21-73`, `verification.service.ts:69`                                               |
| F3  | Blocker  | Approval needs no recent sign-in, verified email, evidence note or duplicate-name check, and can apply to details edited after review. The admin screen does not show the administrator or whether their email is verified.                                                                                                                                                   | `institutions.service.ts:121-163`, `InstitutionsPage.tsx`                                                   |
| F4  | High     | Suspending an institution does not hold server-signed jobs already queued; the worker claims them regardless of status.                                                                                                                                                                                                                                                       | `worker/anchoring.ts` (claim query and `runIssue`)                                                          |
| F5  | High     | The verification verdict and the PDF do not say "test network". An approved staging institution would appear as verified and genuine.                                                                                                                                                                                                                                         | `features/verify`, `CertificateDocument.tsx`                                                                |
| F6  | High     | `DEMO_MODE_ENABLED` controls registration, demo accounts and sandbox access together (section 3).                                                                                                                                                                                                                                                                             | below                                                                                                       |
| F7  | Medium   | Nothing in the database stops a demo institution being turned into a non-demo one.                                                                                                                                                                                                                                                                                            | migrations (only the audit log has a trigger)                                                               |

## 3. Demo registration versus sandbox access

What one switch controls today:

| Behaviour                                                   | Where                        |
| ----------------------------------------------------------- | ---------------------------- |
| New registrations are demo and auto-approved                | `auth.service.ts:87`         |
| `SANDBOX_*` settings are rejected unless Demo Mode is on    | `env.ts:224`                 |
| Demo institutions cannot issue **or revoke** when it is off | `middleware/auth.ts:46`      |
| Automatic sandbox wallet authorisation                      | `permissions.service.ts:223` |
| Blockchain Lab examples                                     | `lab.service.ts:13`          |
| Demo Mode requires `CHAIN_ID` to be a test chain            | `env.ts:266`                 |

Separately, reading a sandbox record on the server needs all five `SANDBOX_*` values plus `DEMO_AUTHORIZER_PRIVATE_KEY`, although reading needs no key (`registries.ts:30-38, 209-223`).

**Do not turn Demo Mode off or delete sandbox settings on this stack.** Startup would reject leftover `SANDBOX_*` values, and without them the server can no longer produce proof or analysis for historical sandbox certificates; demo institutions could not revoke. (The browser verifier reads the sandbox through `VITE_EXTRA_REGISTRIES` and is independent.)

**Recommended:** add one flag, `DEMO_REGISTRATION_ENABLED`. Unset, it follows `DEMO_MODE_ENABLED` (no behaviour change on deploy). Set to `false`, new registrations are non-demo and pending; everything about existing demo institutions and the sandbox stays as it is. It may be `true` only when Demo Mode is on.

A read-only sandbox mode (no sandbox keys on the server) is possible later. It touches `env.ts`, `registries.ts`, `server.ts`, `worker/index.ts` and the isolation tests, and is not needed for staging.

## 4. Environment variables

| Variable (Render)                                                                                  | Change                                                                    | When                                         |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------- |
| `DEMO_REGISTRATION_ENABLED`                                                                        | new, set `false`                                                          | Phase 2, after the unchanged-behaviour check |
| `DEMO_MODE_ENABLED`, all `SANDBOX_*`, `DEMO_AUTHORIZER_PRIVATE_KEY`, `DEMO_AUTO_AUTHORIZE_WALLETS` | keep                                                                      |                                              |
| `CHAIN_ID=97`, `REGISTRY_ADDRESS`, `REGISTRY_DEPLOY_BLOCK`                                         | keep                                                                      |                                              |
| `ISSUER_PRIVATE_KEY`, `ATTESTER_PRIVATE_KEY`                                                       | keep; must belong to the relayer and attester above                       | confirm by the first staging issuance sender |
| `WALLET_SIGNING_ENABLED`                                                                           | confirm in the dashboard if institutions will sign with their own wallets | Phase 3                                      |
| `SEED_ADMIN_RESET_PASSWORD`                                                                        | must be absent or `false`                                                 | before every deploy                          |
| `DATABASE_URL`                                                                                     | changes only if the database is moved instead of upgraded                 | Phase 0                                      |

Vercel: no change.

## 5. Admin workflow (target)

1. Institution registers and verifies its email. Status `PENDING`; it can prepare profile, logo and templates.
2. Platform admin verifies identity outside the system: email on the official domain, website, registration or accreditation evidence, a call-back on a publicly listed number.
3. Admin signs in again, then approves with a written verification note, or rejects with a reason.
4. Signing mode: server-signed (relayer pays) or the institution's own wallet, which the admin grants in MetaMask with the manager wallet.
5. Incident: suspend in CertiChain **and** suspend the issuer on-chain; revoke affected certificates; record the reason.
6. Name or website changes after approval are refused. An admin-run re-verification screen is a later feature.

## 6. Security controls

Existing: tenant scoping, approval gate, registry isolation and separate keys, fail-closed verification, on-chain suspension, step-up for wallet actions, append-only audit log.

Added by Phase 1: identity lock (F2), stronger approval (F3), worker approval gate (F4), test-network labelling (F5), database guard (F7).

Operational: a dedicated platform-admin email with a unique strong password (there is no second factor); the manager and admin keys never on a server; MetaMask security warnings are never bypassed.

## 7. Implementation plan

Each phase needs approval. Phases 1 and 2 release API first, then web.

### Phase 0: data safety (owner actions, urgent)

1. Take a logical dump of the live database now with the external connection string (run it yourself; store it encrypted).
2. Move to a paid persistent database before 1 January 2027 (a purchase: your decision).
3. Run the read-only pre-check:

```sql
SELECT is_demo, registry_target, status, count(*) FROM institutions GROUP BY 1,2,3 ORDER BY 1,2,3;
SELECT i.is_demo, c.chain_id, c.contract_address, c.status, count(*)
FROM certificates c JOIN institutions i ON i.id = c.institution_id GROUP BY 1,2,3,4 ORDER BY 1,2;
```

Accept when: a restore into a scratch database succeeds, the sample certificate's data hash recomputed from the restored row matches the chain, and the pre-check shows no unexpected non-demo rows.

### Phase 1: safeguards (code, one additive migration, no environment change)

| Item                  | Files                                                                                                                                                                                                                                                     | Acceptance criteria                                                                                                                                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1a Identity lock      | `apps/api/src/modules/institutions/institutions.service.ts`; `apps/api/src/modules/auth/auth.service.ts` (share the reserved-name check); `apps/web/src/features/admin/SettingsPage.tsx`; tests `institutions.test.ts`, `demo-mode.test.ts`               | Non-demo, not `PENDING`: name or website change gives 409. Demo rename to a non-demo name is refused. Pending institutions can edit.                                                                                                                                 |
| 1b Approval           | `institutions.service.ts`, `institutions.routes.ts`, `modules/selects.ts` (admin view of administrator and email status); `packages/shared/src/schemas/management.ts`; web `features/admin/InstitutionsPage.tsx`, `features/admin/api.ts`, `lib/types.ts` | Approval without recent sign-in, with unverified admin email, without a note, with details changed since review, or duplicating an approved non-demo name is refused. Note and admin are in the audit log. Admin-only fields never reach institutions or the public. |
| 1c Worker gate        | `apps/api/src/worker/anchoring.ts`; test `anchoring.test.ts`                                                                                                                                                                                              | Suspend after queueing: no transaction, certificate stays pending, job held without using attempts or blocking other jobs; reinstating anchors it. Revocations still run.                                                                                            |
| 1d Database guard     | new `apps/api/prisma/migrations/<timestamp>_institution_identity_guard/migration.sql`; test `registry-isolation.test.ts`; the fixture at `profile.test.ts:171` turns a demo institution back and must use another setup                                   | Updating `is_demo` true to false, `registry_target` or `onchain_issuer_id` fails. No existing row changes.                                                                                                                                                           |
| 1e Test-network label | web `features/verify/{trust.ts,VerdictCard.tsx,VerifyPage.tsx}`, `features/employer/EmployerPage.tsx`, `features/share/lib.ts`; API `pdf/CertificateDocument.tsx`, `pdf/render.tsx`; flag from `packages/shared/src/chains.ts`                            | Every verdict and share text for a testnet record says so; new PDFs say so; stored PDFs and their hashes are untouched.                                                                                                                                              |

Before releasing 1d: confirm in Render how migrations run on the live plan, and have a fresh backup.

### Phase 2: registration switch

Files: `apps/api/src/config/env.ts`, `modules/auth/auth.service.ts`, `modules/auth/auth.routes.ts` (`demoMode` reports registration), `apps/api/.env.example`, `render.yaml`; tests `env-guards.test.ts`, `demo-mode.test.ts`, `registry-isolation.test.ts`, one new E2E onboarding spec; docs. The register page already follows `demoMode`.

Accept when:

1. Flag unset: behaviour identical to today.
2. Flag `false`: a new registration (password and wallet) is non-demo, `PENDING`, `PRODUCTION`; issuing returns `INSTITUTION_NOT_APPROVED`.
3. Existing demo institutions stay demo; the sample QR link still shows "Demo record" on the sandbox registry; its proof and analysis still work.
4. `npm run check` (apart from the three known ignition format warnings), API, web and E2E suites pass.

Rollback: unset the flag. Institutions registered meanwhile stay non-demo.

### Phase 3: staging validation on BSC Testnet (transactions need approval)

Use one or two owner-controlled institutions with obviously test names and made-up recipients.

- Register, verify email, approve; first issuance is sent by `0x5aa5…f0B4` to `0x6608…Fe42`.
- Single and batch issuance; verify by ID, PDF upload and printed QR on a phone.
- LinkedIn, WhatsApp and achievement sharing enabled for an active credential, with the test-network notice; disabled when pending, revoked, expired, suspended or demo. Real posting is a manual check.
- Wallet mode: grant, attested issuance, removal (you sign in MetaMask).
- Suspend and reinstate (platform and on-chain); revoke.
- Historical sandbox certificate and QR link unchanged.
- Restore drill after the data exists.

### Phase 4: mainnet (outline only; separate approval)

Build a **separate production stack** (new API, database, web project, domain, mainnet contract and keys; Demo Mode off; no sandbox). Keep the current stack as staging and sandbox so its QR links keep working. Prerequisites: contract review, admin key on a hardware wallet or multisig, permanent domain chosen before the first real PDF.

## 8. Migration risks

| Risk                              | Consequence                                                                                                                                  | Mitigation                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Database expiry before action     | All records, PDFs and salts lost; server verification can no longer confirm anything                                                         | Phase 0 now                                                                 |
| Turning Demo Mode off             | Sandbox proof and analysis unavailable; demo records cannot be revoked                                                                       | Use the new flag                                                            |
| Pointing this stack at mainnet    | Institutions with target `PRODUCTION` silently move chains; testnet records unreadable by the server; Demo Mode refuses a mainnet `CHAIN_ID` | Separate stack                                                              |
| Changing the public address       | QR links in issued PDFs cannot be edited                                                                                                     | Keep `certichain-three.vercel.app` serving; fix the production domain first |
| Staging records are permanent     | Test institutions remain in database and chain                                                                                               | Few, clearly named; never copy into production                              |
| A demo admin wants a real account | Email is unique; demo accounts are never converted                                                                                           | Register anew with another address                                          |
| Free API plan sleeps              | Worker pauses, anchoring is delayed                                                                                                          | Always-on plan before real institutions                                     |
| Testnet is not durable            | Possible resets, pruning, RPC limits                                                                                                         | No real credentials on testnet                                              |

## 9. Database and backup requirements (before any real data)

- Paid, persistent PostgreSQL 16 or newer; never a free or expiring instance.
- Provider point-in-time recovery (Render paid: past 3 days on Hobby workspaces, 7 on Pro or higher; its logical exports are kept 7 days). That is too short alone.
- Own daily encrypted dump stored with a different provider, for example 30 daily and 12 monthly copies, restricted access.
- Targets: lose at most 24 hours from the off-site copy (minutes with point-in-time recovery); restore within 4 hours.
- Restore drill before go-live and quarterly: row counts, a stored PDF whose SHA-256 equals its file hash, and a recomputed data hash equal to the chain.
- Irreplaceable: certificate PDFs, salts, recipients, logos, template assets, audit log. The chain holds only hashes.
- Dumps contain personal data: encryption, access list, retention and erasure rules, privacy notice.
- Keys and `VERIFICATION_IP_HMAC_SECRET` kept separately in a password manager.

## 10. Decisions needed

1. Decided: existing demo institutions may keep issuing labelled demo certificates.
2. Decided: the logo stays editable, with audit history.
3. Which database plan or provider, and the off-site backup location.
4. Permanent production domain.

## 11. Phase 1 as built

Decisions: existing demo institutions keep issuing labelled demo certificates; demo records are never converted; a verified identity (name, contact email, website) is locked; logos stay editable with audit history; no paid infrastructure yet; mainnet will be a separate stack.

| Safeguard      | Behaviour                                                                                                                                                                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity lock  | Non-demo and no longer pending: the institution gets `IDENTITY_LOCKED`. Platform admin changes it through `PATCH /api/admin/institutions/:id/identity` with a recent sign-in and evidence.                                                                            |
| Names          | Compared ignoring case, spacing, punctuation and compatibility forms. A verified or suspended name cannot be registered or approved again; a demo account cannot use any non-demo name.                                                                               |
| Approval       | Approval and reinstatement of a non-demo institution need a recent sign-in, a verified administrator email, evidence, and the identity as reviewed. Rejection needs a recent sign-in. Suspension stays immediate. Evidence is visible only in the platform audit log. |
| Suspension     | Queued server-signed issuance is not claimed, and is checked again just before sending. Wallet-signed issuance is not applied while held. Revocations still run.                                                                                                      |
| Database guard | Migration `20261213090000_institution_identity_guard`: two triggers; no column or data change. The API does not depend on it.                                                                                                                                         |
| Test network   | New PDFs, verification verdicts, proof view, employer results and share text name the test network.                                                                                                                                                                   |

Release order when approved: back up ([database-backup.md](database-backup.md)), then API, then web (the old web approve button is refused by the new API). Confirm that the live service actually runs `prisma migrate deploy`: `preDeployCommand` is not available on every Render plan.

Known limits:

- A transaction already broadcast when the suspension lands is on-chain. A server-signed one is then recorded; a wallet-signed one is held until reinstatement.
- A wallet co-signature issued before a suspension stays usable until it expires (30 minutes) unless the issuer is also suspended on-chain.
- Look-alike names within Latin-1 (accents, I/l/1, O/0) need the reviewer's eye.
- Description and logo stay editable; the audit log keeps logo fingerprints, not old images.
- After an approved rename, public pages show the new name; PDFs already issued keep the old one.
- Institutions approved before Phase 1 have no recorded evidence. Stored PDFs are not relabelled. Badge pages and images carry no test-network label.
- The platform admin has no second factor.
