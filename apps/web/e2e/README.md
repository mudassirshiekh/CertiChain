# Browser E2E tests (Playwright)

Real-browser regression tests for the CertiChain web app. They drive the actual UI against a real
API, PostgreSQL database and local blockchain. Nothing in the app is mocked.

## Prerequisites

- `npm install` and `npm run db:setup` already done (PostgreSQL running, `apps/api/.env` present).
- Chromium for Playwright, once per machine:

  ```bash
  npx playwright install chromium
  ```

- Ports **5181** (web), **4101** (API) and **8549** (chain) free. These don't clash with
  `npm run dev` (5173/4000) or the API tests (8547), so both can run at the same time.

## Running

```bash
npm run test:e2e                                   # whole suite, desktop + mobile (from the repo root)
npm run test:e2e -w @certichain/web -- verify      # files matching "verify"
npm run test:e2e -w @certichain/web -- --project=desktop
npm run test:e2e:ui -w @certichain/web             # Playwright UI mode, for writing/debugging
npm run test:e2e:report -w @certichain/web         # open the last HTML report (CI runs)
```

A full run takes about 15 minutes on a small machine.

Set `E2E_WEB_BUILD=1` to serve the production build instead of the dev server, which also checks that
on-demand code is split correctly and loads.

## What a run does

`playwright.config.ts` starts `e2e/stack.ts` as its web server. The stack:

1. **Database:** uses `certichain_e2e_test`, derived from `DATABASE_URL` in `apps/api/.env`.
   Override it with `E2E_DATABASE_URL`; the name must end in `_e2e_test`, or the run refuses to
   start. The database is created if missing (the app role has `CREATEDB`), then migrated,
   emptied and seeded with:
   - `admin@demo-university.test` (institution admin)
   - `issuer@demo-university.test` (issuer)
   - `platform@e2e.test` (platform admin)

   All three use a throwaway password from `e2e/config.ts`. Your development database and the
   API tests' `certichain_test` are never touched.

2. **Chain:** starts a local Hardhat node and deploys the real `CertiChainRegistry` with
   Hardhat's public development keys. No `.env` keys or real networks are used.
3. **Services:** starts the API (with the real anchoring worker) and the Vite web app, wired to
   the local chain.

The `setup` project signs each role in once through the login form and saves the sessions to
`e2e/.auth/`. After the run, Playwright stops the stack and `global-teardown.ts` empties the E2E
database. Set `E2E_KEEP_DATA=1` to keep the data for inspection.

## Projects

| Project   | Viewport          | Runs                                     |
| --------- | ----------------- | ---------------------------------------- |
| `desktop` | 1440×900, Chrome  | every test except `@mobile-only`         |
| `mobile`  | Pixel 7 (412×915) | tests tagged `@mobile` or `@mobile-only` |

Tag a test for mobile with `test('name', { tag: '@mobile' }, …)`.

## Suite layout

| File                    | Covers                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| `auth.e2e.ts`           | redirect to login and back, validation, wrong credentials, sign-out, role-restricted pages                     |
| `navigation.e2e.ts`     | dashboard live data, sidebar navigation, mobile menu sheet                                                     |
| `certificates.e2e.ts`   | issue (validation, live anchoring, PDF download), revoke (reason, on-chain), search/pagination/filter          |
| `bulk.e2e.ts`           | CSV row errors, skip-invalid consent, confirmation, completed batch                                            |
| `templates.e2e.ts`      | PDF preview, customize a built-in template, delete                                                             |
| `verify.e2e.ts`         | public verification by ID/QR link (valid, revoked, unknown) and by PDF (authentic, tampered, revoked, non-PDF) |
| `trust.e2e.ts`          | fail-closed verification by QR, ID and PDF during API/RPC outages and for Demo records; session isolation      |
| `ui-regressions.e2e.ts` | M4.1 regressions: tabs layout/active state, switch, checkbox, dialog/menu open and close, horizontal overflow  |

`support.ts` holds the helpers. Background data (for example, an already-anchored certificate
to revoke) is created through the real API with the signed-in session, so each test drives the
UI only for the flow it is testing. Test data uses random suffixes, so tests are independent and
run in parallel.

### Why the styling tests check computed styles

The shadcn components style Radix state through `data-open:`, `data-checked:`, `data-active:` and
`data-horizontal:` variants defined in `src/styles/globals.css`. When those variants were missing,
ARIA state was still correct while tabs stacked vertically, switches looked unchanged and
overlays didn't animate. The regression tests therefore assert geometry, background colours and
animation names, not just attributes. Removing the variants makes them fail.

## Troubleshooting

| Symptom                                              | Fix                                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `Executable doesn't exist … chromium`                | `npx playwright install chromium`                                                          |
| `port 5181/4101/8549 is already used`                | A previous run was killed. Stop the leftover `node` process using that port                |
| `api exited unexpectedly` / `… did not become ready` | Read `e2e/.logs/api.log`, `web.log` or `chain.log`                                         |
| `test/e2e/prepare.ts failed`                         | PostgreSQL isn't running, or `npm run db:setup` hasn't been run                            |
| A test fails                                         | `test-results/<test>/` has a screenshot and trace: `npx playwright show-trace <trace.zip>` |

Not covered here (by design): unit, API and contract behaviour already tested by `npm run check`.
Sepolia is not used; real-network deployment is verified separately.
