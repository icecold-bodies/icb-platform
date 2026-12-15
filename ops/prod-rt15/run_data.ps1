# RT15 - the FINN plywood changeover on prod. ONE line per step, from PowerShell or Command Prompt:
#
#     powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt15-stage\data\run_data.ps1" dryrun
#
# The word at the end is the step: dryrun (read only), apply, revert. Each one
# 1. copies rt15_data_vm.sh (beside this file) to prod as /tmp/icb-rt15-data-vm.sh and runs it BY PATH to read prod's
#    machine, HEAD and boot time: the FIRST line names them, and a wrong place is refused before anything runs;
# 2. copies the kit (icb-rt15-data.tar), unpacks, verifies and stamps it there;
# 3. runs rt15_data.sh <step> BY PATH under sudo over ssh -t (sudo asks for the VM password; nothing shows while you
#    type); it removes its own kit when it ends;
# 4. fetches the report and the result to Downloads\rt15-<step>-<date-time>.txt and .tar;
# 5. reads back that prod /tmp holds nothing of it (the helper removes the report and the result, then itself).
# The last ######## line is the prod side's own: it says whether prod was changed. No script text is ever handed to ssh
# as an argument (RT8, 21 Oct). ASCII only: Windows PowerShell 5.1 reads a BOM-less file as ANSI. Filled in by
# mkstage_data.sh: __STAGED_FROM__ __EXPECT_HEADS__ __VM_SHA__ __KIT_SHA__.
param([string]$Step = '')
$ErrorActionPreference = 'Continue'   # native ssh / scp write to stderr; every exit code is checked by hand
$Here   = Split-Path -Parent $MyInvocation.MyCommand.Path
$Staged = '__STAGED_FROM__'
$Heads  = '__EXPECT_HEADS__'.Split(' ')
$VmSha  = '__VM_SHA__'
$KitSha = '__KIT_SHA__'
$Vm     = 'mickeyger@192.168.0.251'
$VmName = 'icb-mes-prod'
$PcName = 'LAPTOP-DGJ0U6RQ'
$VmFile = Join-Path $Here 'rt15_data_vm.sh'
$Tar    = Join-Path $Here 'icb-rt15-data.tar'

function Stop-Step($tag, $why, $after) {
  Write-Host ""
  Write-Host "######## STOP [$tag]: $why"
  if ($after) { Write-Host "######## $after" } else { Write-Host "######## nothing was changed on prod. Copy the whole window and paste it back to the CA." }
  exit 1
}
if (@('dryrun', 'apply', 'revert') -cnotcontains $Step) { Stop-Step STEP "the line must end with dryrun, apply or revert (it said '$Step')" }
$label = if ($Step -eq 'dryrun') { 'dryrun (read only)' } else { $Step }

# ---- 1. where am I? (the first line, before anything else) ---------------------------------------------------------
$vmHost = '?'; $vmHead = '?'; $vmBoot = '?'; $why = ''
$sha = if (Test-Path $VmFile) { (Get-FileHash -Algorithm SHA256 $VmFile).Hash.ToLower() } else { 'missing' }
$tarSha = if (Test-Path $Tar) { (Get-FileHash -Algorithm SHA256 $Tar).Hash.ToLower() } else { 'missing' }
$errFile = [System.IO.Path]::GetTempFileName()
if ($sha -ne $VmSha) {
  $why = "KIT|$VmFile is $sha, the stage wrote $VmSha - tell the CA"
} elseif ($tarSha -ne $KitSha) {
  $why = "KIT|$Tar is $tarSha, the stage wrote $KitSha - tell the CA"
} else {
  # no -q: scp -q also silences ssh's own reason (RT9, 22 Oct); its progress line goes to $null instead
  & scp -o BatchMode=yes -o ConnectTimeout=10 $VmFile "${Vm}:/tmp/icb-rt15-data-vm.sh" > $null 2>$errFile
  if ($LASTEXITCODE -ne 0) {
    $why = "WHERE|could not copy the helper to prod (scp exit $LASTEXITCODE)"
  } else {
    $probe = & ssh -o BatchMode=yes -o ConnectTimeout=10 $Vm 'bash /tmp/icb-rt15-data-vm.sh where' 2>$errFile
    if ($probe) { $vmHost = "$($probe[0])".Trim() }
    if ($probe -and $probe.Count -gt 1) { $vmHead = "$($probe[1])".Trim() }
    if ($probe -and $probe.Count -gt 2) { $vmBoot = "$($probe[2])".Trim() }
  }
}
$sshErr = ((Get-Content $errFile -ErrorAction SilentlyContinue) -join ' ').Trim()
Remove-Item $errFile -ErrorAction SilentlyContinue
$said = if ($sshErr) { $sshErr } else { '(nothing)' }
$hint = if ($sshErr -match 'timed out|No route|unreachable|Could not resolve') { 'prod is not reachable on the LAN address - connect the VPN, then paste the same line again' } else { 'tell the CA' }
$short = if ($vmHead.Length -ge 7) { $vmHead.Substring(0, 7) } else { $vmHead }
Write-Host "######## RT15 FINN plywood: $label . machine $env:COMPUTERNAME -> $vmHost . head $short . boot $vmBoot . stage $($Staged.Substring(0,7)) . $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
if ($why) { $t, $w = $why.Split('|', 2); if ($t -eq 'WHERE') { $w = "$w. It said: $said. $hint" }; Stop-Step $t $w }
if ($env:COMPUTERNAME -ne $PcName) { Stop-Step WHERE "this is $env:COMPUTERNAME; the stage lives on $PcName" }
if ($vmHost -ne $VmName) { Stop-Step WHERE "ssh $Vm reached '$vmHost', not $VmName. ssh said: $said. $hint" }
if ($vmBoot -notmatch '^\d{4}-\d{2}-\d{2} ') { Stop-Step WHERE "prod's boot time could not be read ('$vmBoot') - tell the CA" }
if ($Heads -notcontains $vmHead) { Stop-Step WHERE "prod's code is $short, this step expects $(($Heads | ForEach-Object { $_.Substring(0,7) }) -join ' or ')" }

# ---- 2. the kit -----------------------------------------------------------------------------------------------------
Write-Host "== kit ok: icb-rt15-data.tar sha256 $($tarSha.Substring(0,12))..."
& scp -o BatchMode=yes -o ConnectTimeout=10 $Tar "${Vm}:/tmp/icb-rt15-data.tar" > $null
if ($LASTEXITCODE -ne 0) { Stop-Step COPY "scp of the kit failed (exit $LASTEXITCODE)" "nothing ran on prod. Paste the same line again." }
& ssh -o BatchMode=yes -o ConnectTimeout=10 $Vm 'bash /tmp/icb-rt15-data-vm.sh unpack'
if ($LASTEXITCODE -ne 0) { Stop-Step COPY "the kit did not unpack cleanly on prod (exit $LASTEXITCODE)" "nothing ran on prod. Paste the same line again." }

# ---- 3. the step, under sudo ------------------------------------------------------------------------------------------
Write-Host "== on prod: sudo bash /tmp/icb-rt15-data/rt15_data.sh $Step"
Write-Host "== sudo asks for the VM password next; nothing shows while you type. Then wait for the ######## line."
& ssh -t -o BatchMode=yes -o ConnectTimeout=10 $Vm "sudo bash /tmp/icb-rt15-data/rt15_data.sh $Step"
$rc = $LASTEXITCODE
if ($rc -eq 255) {
  # the window was cut off, not the work: apply and revert go on without it, and their files stay on prod
  Stop-Step LOST "the connection to prod broke while the step ran (ssh exit 255)" "the step may still be running on prod. Wait two minutes, paste the DRYRUN line (it says where prod is), and paste both windows back to the CA. Do not paste apply or revert again."
}

# ---- 4. the report and the result, to Downloads -----------------------------------------------------------------------
$dl = Join-Path $env:USERPROFILE 'Downloads'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$local = Join-Path $dl "rt15-$Step-$stamp.txt"
$data  = Join-Path $dl "rt15-$Step-$stamp.tar"
& scp -o BatchMode=yes -o ConnectTimeout=10 "${Vm}:/tmp/icb-rt15-data-report.txt" $local > $null
$fetched = ($LASTEXITCODE -eq 0) -and (Test-Path $local)
if ($fetched) { Write-Host "== the report: $local ($((Get-Item $local).Length) bytes)" } else { Write-Host "== the report could not be fetched (scp exit $LASTEXITCODE); the window above holds it" }
& scp -o BatchMode=yes -o ConnectTimeout=10 "${Vm}:/tmp/icb-rt15-data-back.tar" $data > $null
$gotData = ($LASTEXITCODE -eq 0) -and (Test-Path $data)
if ($gotData) { Write-Host "== the result: $data ($((Get-Item $data).Length) bytes)" } else { Write-Host "== the result could not be fetched (scp exit $LASTEXITCODE)" }

# ---- 5. prod /tmp read back ------------------------------------------------------------------------------------------
Write-Host "== prod /tmp read back (the helper removes the report and the result, then itself):"
& ssh -o BatchMode=yes -o ConnectTimeout=10 $Vm 'bash /tmp/icb-rt15-data-vm.sh readback'
$rb = $LASTEXITCODE
$said = @(if ($fetched) { Get-Content -Encoding UTF8 $local | Where-Object { $_ -like '######## *' } })
if (-not $said.Count -and $rc -ne 0) { Stop-Step "NOT RUN" "the step did not start on prod (exit $rc): was the password refused?" "nothing was changed on prod. Paste the same line again." }
$end = if ($said.Count) { $said[$said.Count - 1] } else { '######## the report holds no ######## line' }
Write-Host ""
if ($rb -ne 0) { Write-Host "== prod /tmp still holds part of the kit (read the lines above): tell the CA" } else { Write-Host "== prod /tmp is clean" }
if ($rc -ne 0) {
  $stops = @($said | Where-Object { $_ -like '######## STOP*' })
  if ($stops.Count) { Write-Host $stops[$stops.Count - 1] }
  Write-Host $end
  exit 1
}
Write-Host $end
Write-Host "######## Copy the whole window and paste it back to the CA."
exit 0
