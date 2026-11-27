# Creates the CertiChain PostgreSQL role + databases (dev and test). Safe to re-run.
# You will be prompted for your local `postgres` superuser password by psql.
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root 'apps\api\.env'
$exampleFile = Join-Path $root 'apps\api\.env.example'

# 1. Ensure apps/api/.env exists with a strong random app password
if (-not (Test-Path $envFile)) {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $password = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  (Get-Content $exampleFile -Raw).Replace('CHANGE_ME', $password) |
    Set-Content -Path $envFile -NoNewline -Encoding utf8
  Write-Host "Created apps/api/.env with a generated database password."
}

# 2. Read connection details from DATABASE_URL
$line = Get-Content $envFile | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -First 1
if (-not $line -or $line -notmatch 'postgres(?:ql)?://([^:]+):([^@]+)@([^:/]+):?(\d+)?/([^?\s]+)') {
  throw 'DATABASE_URL in apps/api/.env is missing or malformed.'
}
$user = $Matches[1]; $pass = $Matches[2]; $dbHost = $Matches[3]
$port = if ($Matches[4]) { $Matches[4] } else { '5432' }
$db = $Matches[5]; $testDb = "${db}_test"

foreach ($name in @($user, $db)) {
  if ($name -notmatch '^[a-z_][a-z0-9_]*$') { throw "Unsafe identifier: $name" }
}
$sqlPass = $pass.Replace("'", "''")

# 3. Locate psql
$psql = Get-Command psql -ErrorAction SilentlyContinue
$psqlPath = if ($psql) { $psql.Source } else {
  Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\psql.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (-not $psqlPath) { throw 'psql not found. Install PostgreSQL or add its bin folder to PATH.' }

# 4. Idempotent SQL (CREATEDB is needed by Prisma's shadow database during `migrate dev`)
$sql = @"
SELECT format('CREATE ROLE %I LOGIN', '$user') WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$user') \gexec
ALTER ROLE "$user" WITH LOGIN CREATEDB PASSWORD '$sqlPass';
SELECT format('CREATE DATABASE %I OWNER %I', '$db', '$user') WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$db') \gexec
SELECT format('CREATE DATABASE %I OWNER %I', '$testDb', '$user') WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '$testDb') \gexec
"@

$tmp = New-TemporaryFile
try {
  Set-Content -Path $tmp -Value $sql -Encoding ascii
  Write-Host "Connecting to PostgreSQL at ${dbHost}:${port} as 'postgres'..."
  & $psqlPath -U postgres -h $dbHost -p $port -d postgres -v ON_ERROR_STOP=1 -q -f $tmp
  if ($LASTEXITCODE -ne 0) { throw "psql failed with exit code $LASTEXITCODE" }
} finally {
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
}

# 5. Verify the app role can connect
$env:PGPASSWORD = $pass
& $psqlPath -U $user -h $dbHost -p $port -d $db -w -tAc "select 'ok: connected to ' || current_database()"
& $psqlPath -U $user -h $dbHost -p $port -d $testDb -w -tAc "select 'ok: connected to ' || current_database()"
Remove-Item Env:PGPASSWORD
Write-Host "Database setup complete."
