# Phase 1 release: backend first

Prepared 3 December 2026. **Nothing here has been pushed or deployed. Each numbered step that changes
a hosted system needs approval.** No environment variable, contract or demo-mode setting changes.

Local branch `release/phase1-safeguards`, two commits on top of `bfb9a4c`:

| Commit | Contents                                      | Released to       |
| ------ | --------------------------------------------- | ----------------- |
| A      | API, shared package, migration, docs          | Render, then wait |
| B      | Web app (admin approval screens, test labels) | Vercel            |

Pushing A to `main` makes Vercel rebuild the **old** web app with the new shared package. Render does
not deploy by itself (`autoDeploy: false`; confirm this in the dashboard).

## 0. Before anything

1. A verified backup exists (3 December). Take a new one if anyone has used the site since; see
   [database-backup.md](database-backup.md).
2. Note the current live versions: the Render deploy marked **Live** (expected `dc274d8`) and the
   Vercel deployment marked **Production**. These are the rollback targets.
3. In Render, read (do not edit) **Build Command**, **Pre-Deploy Command**, **Start Command** and
   **Auto-Deploy**. This decides step 2.
4. Check that verification emails reach a mailbox: after release, no institution can be approved
   without one.
5. Expect: approved non-demo institutions can no longer edit name, website or contact email.
   Between steps 3 and 5 the old web **Approve** button is refused. Suspending still works.

## 1. Push commit A

```powershell
git push origin <commit-A>:main
```

Wait for the Vercel build to succeed and check that the site and one verification page still load.

## 2. Migration `20261213090000_institution_identity_guard`

It adds two triggers and changes no data. The API runs correctly with or without it.

- **If a Render command already runs `prisma migrate deploy`:** step 3 applies it. In the deploy log
  expect that one migration name and `All migrations have been successfully applied`.
- **If none does:** apply it by hand after step 3. Allow your IP in Render's access control, then:

```powershell
Set-Location E:\Projects-01\CertiChain\apps\api
$secure = Read-Host 'Render EXTERNAL database URL (add ?sslmode=require)' -AsSecureString
$env:DATABASE_URL = (New-Object System.Net.NetworkCredential('', $secure)).Password
# Without this guard an empty value would fall back to the local .env database
if ($env:DATABASE_URL -notmatch '\.render\.com') { Remove-Item Env:DATABASE_URL; throw 'Not the Render URL' }
npx.cmd prisma migrate status    # must list exactly this one migration as pending; otherwise stop
npx.cmd prisma migrate deploy
npx.cmd prisma migrate status    # must say the schema is up to date
Remove-Item Env:DATABASE_URL
```

Remove the IP rule afterwards.

### Verifying the migration

The deploy log or `migrate status` above is sufficient. For direct proof, connect with `psql` as in
the backup guide and run this read-only query; it must return both names:

```sql
SELECT tgname FROM pg_trigger
WHERE tgname IN ('institutions_identity_guard', 'certificates_institution_guard');
```

Do not test the guard by updating live rows. Its behaviour is covered by the API tests.

## 3. Deploy the API

Render: **Manual Deploy → Deploy a specific commit → commit A**. Then check:

- `https://certichain-api-y36t.onrender.com/api/health` answers 200 and the log shows no errors.
- The sample verification page still shows its certificate, labelled as a demo record.
- Sign-in works for the platform admin.

Stop here if anything fails and go to Rollback.

## 4. Push commit B

```powershell
git push origin <commit-B>:main
```

## 5. Check the web app

- The sample verification page shows the demo warning and the test-network notice.
- Platform admin: the Institutions list loads; a non-demo pending institution opens the approval
  dialog. Do not approve or change real records just to test.
- Institution settings load; a verified non-demo institution sees locked identity fields.

Checking the label on a **new** PDF requires issuing a certificate, which sends a testnet
transaction and needs its own approval.

## Rollback

| Problem                 | Action                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Web                     | Vercel: promote the previous Production deployment. Approvals are unavailable until restored                                    |
| API                     | Roll back the web first, then Render: **Rollback** to the previous Live deploy                                                  |
| Migration applied       | Leave it. The previous API works with the triggers in place                                                                     |
| A trigger must go       | Run the `DROP` statements at the top of its `migration.sql`; re-add later by a new migration                                    |
| `migrate deploy` failed | Stop. Confirm neither trigger exists, then `npx prisma migrate resolve --rolled-back 20261213090000_institution_identity_guard` |
| Data damaged            | Restore the backup into a **new** database, never over the live one; switching needs approval                                   |

Rolling back the API also removes the suspended-issuer hold, the identity lock and the approval
requirements.
