# Backing up the Render database, and proving the backup restores

For Windows PowerShell 5.1. Everything here only **reads** the hosted database. The one thing that
may need changing on Render is database access control (step 2), and you change it back afterwards.

**Why now:** a free Render PostgreSQL database has no backups of any kind and expires on
**1 January 2027** (14 days' grace, then it is deleted). The PDFs, fingerprint salts, recipient
records and audit log exist only there. The blockchain cannot rebuild them.

## Rules

- A dump holds personal data and password hashes. Keep it **outside the repository**, encrypt it,
  and never commit it, attach it to an issue or paste it into a chat.
- Never type the connection string or password into a command. The steps below prompt for it.
- Do all of this in one PowerShell window, opened in the repository folder, and close it afterwards.

## 1. One-time preparation

PostgreSQL 18 client tools can back up an older server and restore into a local PostgreSQL 18.
7-Zip provides the encryption (Windows 11 Home has no built-in file encryption).

```powershell
winget install --id 7zip.7zip -e

$pgBin  = 'C:\Program Files\PostgreSQL\18\bin'
$sevenZ = 'C:\Program Files\7-Zip\7z.exe'
$backupDir = Join-Path $env:USERPROFILE 'CertiChain-backups'
New-Item -ItemType Directory -Force $backupDir | Out-Null
# Only your Windows account can read the folder
icacls $backupDir /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null

function Read-PgPassword {
  $secure = Read-Host 'Database password' -AsSecureString
  $env:PGPASSWORD = (New-Object System.Net.NetworkCredential('', $secure)).Password
}
```

Make sure `$backupDir` is not inside OneDrive sync unless you intend the **encrypted** file to go
there.

## 2. Connect to Render

In the Render dashboard open the database, then **Connect → External**. Use the separate host name,
database, user and password values.

If external access is restricted (`render.yaml` sets `ipAllowList: []`), add **only your current
public IP address** under the database's access control, and remove it again after step 3.

```powershell
$env:PGHOST     = Read-Host 'External host name (ends in .render.com)'
$env:PGPORT     = '5432'
$env:PGDATABASE = Read-Host 'Database name'
$env:PGUSER     = Read-Host 'User name'
$env:PGSSLMODE  = 'require'          # refuse an unencrypted connection
Read-PgPassword

& "$pgBin\psql.exe" -X -w -c 'SHOW server_version'
if ($LASTEXITCODE -ne 0) { throw 'Could not connect' }
```

The server version must be 18 or lower.

## 3. Take the backup (read-only)

Choose a quiet moment: nobody issuing, revoking or registering.

```powershell
$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$dump  = Join-Path $backupDir "certichain_$stamp.dump"

& "$pgBin\pg_dump.exe" -w --format=custom --no-owner --no-privileges --file="$dump"
if ($LASTEXITCODE -ne 0) { throw 'pg_dump failed: do not rely on this file' }

# Checksum of the dump, and proof that its table of contents can be read
$dumpHash = (Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash
Set-Content -LiteralPath "$dump.sha256" -Value $dumpHash -Encoding ascii
& "$pgBin\pg_restore.exe" --list "$dump" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'The dump cannot be read: do not rely on this file' }

& "$pgBin\psql.exe" -X -w -v ON_ERROR_STOP=1 -f docs\implementation\db-fingerprint.sql `
  -o (Join-Path $backupDir "source_$stamp.txt")
if ($LASTEXITCODE -ne 0) { throw 'Source summary failed' }

# Forget the Render credentials before doing anything else
Remove-Item Env:PGHOST, Env:PGDATABASE, Env:PGUSER, Env:PGPASSWORD, Env:PGSSLMODE
```

Remove your IP address from Render's access control now, if you added it.

## 4. Restore into a new, isolated local database

This creates a new database with a unique name. It does not touch `certichain`, the test databases
or anything on Render.

```powershell
$env:PGHOST = 'localhost'
$env:PGPORT = '5432'
$env:PGUSER = 'postgres'
Read-PgPassword                       # your LOCAL postgres password

if ((Get-FileHash -LiteralPath $dump -Algorithm SHA256).Hash -ne (Get-Content -LiteralPath "$dump.sha256")) {
  throw 'Checksum differs: the dump changed since it was taken'
}

$restoreDb = "certichain_restore_$stamp"
& "$pgBin\createdb.exe" -w --template=template0 --encoding=UTF8 $restoreDb
if ($LASTEXITCODE -ne 0) { throw 'Could not create the restore database' }

& "$pgBin\pg_restore.exe" -w --no-owner --no-privileges --exit-on-error --dbname=$restoreDb "$dump"
if ($LASTEXITCODE -ne 0) { throw 'Restore failed: the backup is NOT verified' }
```

## 5. Verify the restore

```powershell
$env:PGDATABASE = $restoreDb
$restored = Join-Path $backupDir "restored_$stamp.txt"
& "$pgBin\psql.exe" -X -w -v ON_ERROR_STOP=1 -f docs\implementation\db-fingerprint.sql -o $restored

# No output means source and restored copy are identical
Compare-Object (Get-Content (Join-Path $backupDir "source_$stamp.txt")) (Get-Content $restored)

# Recomputes every certificate's data and PDF fingerprint from the restored bytes
npm.cmd run db:verify-restore -w "@certichain/api"
if ($LASTEXITCODE -ne 0) { throw 'Fingerprint verification failed' }
```

The backup counts as verified only when `Compare-Object` prints nothing **and** the last command
ends with `OK`. A difference in `count audit_logs` or `count users` alone can mean someone used the
site between the dump and the summary; take the backup again at a quieter moment.

## 6. Encrypt, clean up, keep a second copy

```powershell
& $sevenZ a -t7z -mhe=on -p "$dump.7z" "$dump"   # asks for a passphrase; store it in a password manager
if ($LASTEXITCODE -ne 0) { throw 'Encryption failed' }

# Prove it decrypts: extract into a new folder (asks for the passphrase) and compare checksums
$check = Join-Path $backupDir "decrypt_check_$stamp"
& $sevenZ x "-o$check" "$dump.7z"
if ($LASTEXITCODE -ne 0) { throw 'Could not decrypt: keep the plain dump' }
$decrypted = Join-Path $check (Split-Path $dump -Leaf)
if ((Get-FileHash -LiteralPath $decrypted -Algorithm SHA256).Hash -ne (Get-Content -LiteralPath "$dump.sha256")) {
  throw 'The decrypted file differs: keep the plain dump'
}
'Decryption verified'

Remove-Item -LiteralPath $check -Recurse
Remove-Item -LiteralPath $dump
& "$pgBin\dropdb.exe" -w $restoreDb              # removes only the copy created in step 4
Remove-Item Env:PGHOST, Env:PGPORT, Env:PGUSER, Env:PGPASSWORD, Env:PGDATABASE
Get-FileHash "$dump.7z" -Algorithm SHA256
```

Copy the `.7z` file to a second place (an external drive, for example). Close the PowerShell window.

## When the server is newer than your local PostgreSQL

Render runs 18.7. Its dumps, even when taken with 18.6 tools, contain
`ALTER COLUMN ... SET (pg_attver=...)`, which 18.6 rejects (it comes with the CVE-2026-6460 fix).
Do not delete those lines: restore into 18.7 or newer. Step 4 on the installed 18.6 fails; instead
use the official portable binaries in a temporary server of their own. This was done on
3 December 2026 with a local script kept outside the repository, which restored the dump, compared
every row and the schema, recomputed the certificate fingerprints, and proved the encrypted copy
decrypts to an identical file.

## How often

Before every deployment that carries a migration, and at least weekly while the database stays on
the free tier. A backup does **not** postpone the expiry date: before January 2027 the database must
move to a plan that does not expire (a purchase, not yet approved).

## Before applying the identity-guard migration to the hosted database

1. Take and verify a backup as above.
2. Confirm how the Render service runs migrations (`preDeployCommand` in `render.yaml` is not
   available on every plan).
3. The migration only adds two triggers; its rollback statements are at the top of
   `apps/api/prisma/migrations/20261213090000_institution_identity_guard/migration.sql`.
