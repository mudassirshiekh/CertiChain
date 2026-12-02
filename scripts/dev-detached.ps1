# Starts the dev API (:4000) and web (:5173) detached from the calling shell, so closing a terminal or an
# assistant session does not stop them. It never touches a blockchain node or the database.
#   powershell -File scripts/dev-detached.ps1        (start)
#   powershell -File scripts/dev-detached.ps1 -Stop  (stop only what listens on 4000/5173)
param([switch]$Stop)
$root = Split-Path -Parent $PSScriptRoot
if ($Stop) {
  foreach ($port in 4000, 5173) {
    Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue |
      ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  }
  return
}
$log = Join-Path $env:TEMP 'certichain-dev.log'
Start-Process -FilePath cmd.exe -ArgumentList '/c', "npm run dev > `"$log`" 2>&1" -WorkingDirectory $root -WindowStyle Hidden
"Started. Log: $log"
