# RT14 - post-merge block A: rebuild the MES app in Michael's clone, with :8000 CLOSED (it locks frontend\dist).
# ONE line, PowerShell:
#
#     powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\local\build_mes_app.ps1"
#
# 1. refuses if anything still listens on port 8000 (nothing changed);
# 2. refuses unless the clone's HEAD is the release: the commit the tag v1.64.0 names (the CA moves the clone and
#    fetches the tag; nothing changed);
# 3. runs "npm run build" in the clone's frontend (writes frontend\dist only);
# 4. reads back: the bundle the new dist\index.html names carries RT13's mark ("qty set for this quote").
# -Clone / -Port / -Tag exist for the CA's own test run only; Michael runs it with none. ASCII only (PS 5.1 reads ANSI).
param([string]$Clone = 'C:\Users\micge\Documents\icb-platform', [int]$Port = 8000, [string]$Tag = 'v1.64.0')
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
Write-Host "######## RT14 rebuild the MES app . clone $Clone . port $Port . $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
$listen = netstat -ano | Select-String -Pattern ('^\s*TCP\s+\S+:' + $Port + '\s+\S+\s+LISTENING')
if ($listen) {
  Write-Host ""
  Write-Host "######## STOP [RUNNING]: port $Port is still in use - close the start.bat window (Ctrl+C in it, then close it), then paste this line again. Nothing was changed."
  exit 1
}
$h = (& git -C $Clone rev-parse HEAD) 2>$null
$t = (& git -C $Clone rev-parse --verify --quiet ($Tag + '^{commit}')) 2>$null
if (-not $t -or $h -ne $t) {
  $hs = if ($h) { "$h".Substring(0, [math]::Min(7, "$h".Length)) } else { '?' }
  $ts = if ($t) { "$t".Substring(0, 7) } else { 'no such tag in the clone' }
  Write-Host ""
  Write-Host "######## STOP [HEAD]: the clone is at '$hs', not the release $Tag ($ts) - paste this window back to the CA. Nothing was changed."
  exit 1
}
Write-Host "   clone HEAD  $("$h".Substring(0, 7)) = $Tag"
$fe = Join-Path $Clone 'frontend'
$before = ([regex]::Match([System.IO.File]::ReadAllText((Join-Path $fe 'dist\index.html')), 'index-[A-Za-z0-9_-]+\.js')).Value
Write-Host "   MES app now $before"
Write-Host "   building in $fe (about a minute) ..."
Write-Host ""
Push-Location -LiteralPath $fe
& npm.cmd run build
$rc = $LASTEXITCODE
Pop-Location
Write-Host ""
if ($rc -ne 0) {
  Write-Host "######## STOP [BUILD]: npm run build ended with code $rc - do not start :8000; paste this whole window back to the CA."
  exit 1
}
$idx = Join-Path $fe 'dist\index.html'
$after = ([regex]::Match([System.IO.File]::ReadAllText($idx), 'index-[A-Za-z0-9_-]+\.js')).Value
$bundle = Join-Path $fe "dist\assets\$after"
$mark = (Test-Path -LiteralPath $bundle) -and ([System.IO.File]::ReadAllText($bundle)).Contains('qty set for this quote')
Write-Host "   MES app new $after (was $before)"
Write-Host "   RT13 mark   'qty set for this quote' in the new bundle: $(if ($mark) { 'yes' } else { 'NO' })"
Write-Host ""
if (-not $mark) {
  Write-Host "######## STOP [MARK]: the new build does not carry RT13's mark - do not start :8000; paste this whole window back to the CA."
  exit 1
}
Write-Host "######## DONE - MES app rebuilt: $after carries RT13's mark. Copy the whole window and paste it back to the CA, then go to block B."
exit 0
