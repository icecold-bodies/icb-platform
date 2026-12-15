# RT15 - run the apply kit's paste blocks of docs/runbooks/prod-apply-rt15.md (dryrun, apply, revert) from WINDOWS
# POWERSHELL 5.1, as Michael pastes them, against a fake prod in WSL whose database is the local prod mirror (Michael's
# rule: every block run in the sim from PS 5.1 first).
#
#     powershell -NoProfile -ExecutionPolicy Bypass -File "<repo>\ops\prod-rt15\sim\ps51\run_data_blocks.ps1" -Other "<the other stage>"
#
# First: changelist/prove.py <read> <out> seed. SIM_DB_PW = the local dev role's password, in the environment.
# 1. RT9's stub.cs becomes ssh.exe + scp.exe, first on PATH; refuses unless both resolve to the stubs (fail closed);
# 2. the REAL stage and -Other are copied to a temp folder: one of the two marked approved, the other dryrun-only (before
#    Burt signed, the real one was dryrun-only and -Other a sim-only approved stage outside Documents; after RULING_2 the
#    real one is approved and -Other dryrun-only). run_data.ps1's ONE host line is pointed at stubuser@127.0.0.9 (nothing
#    else changes); every dry-run is pasted on the copy of the REAL stage;
# 3. each block's line, only the stage folder swapped, runs as a paste in a NEW PowerShell 5.1: exit code, first line and last
#    ######## line against the runbook's own words, the report in the sim's Downloads, the fake prod's /tmp empty;
# 4. controls: apply from a dryrun-only stage, a step nobody knows, the wrong machine, the VPN down, the connection lost
#    half way, a refused password, a tampered kit (no ssh at all);
# 5. the six tables are as at the start, Michael's clone is untouched, the sim is removed.
param([Parameter(Mandatory = $true)][string]$Other)
$ErrorActionPreference = 'Continue'
if ($PSVersionTable.PSVersion.Major -ne 5) { Write-Host "run this under Windows PowerShell 5.1 (powershell.exe), not $($PSVersionTable.PSVersion)"; exit 2 }
$Repo      = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..\..')).Path
$Runbook   = Join-Path $Repo 'docs\runbooks\prod-apply-rt15.md'
$StubSrc   = Join-Path $Repo 'ops\prod-release-v1.62.0\sim\ps51\stub.cs'
$RealStage = 'C:\Users\micge\Documents\icb-rt15-stage\data'
$Work      = Join-Path $env:TEMP ("rt15ps51-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$Stage     = Join-Path $Work 'approved'
$Stage0    = Join-Path $Work 'dryrun-only'
$Req       = Join-Path $Work 'req'
$StubDir   = Join-Path $Work 'stub'
$Home2     = Join-Path $Work 'home'
New-Item -ItemType Directory -Force -Path $Req, $StubDir, (Join-Path $Home2 'Downloads') | Out-Null
Set-Location $Work            # never Michael's clone: a child powershell.exe once wrote a cache into the folder it started in
$Clone = 'C:\Users\micge\Documents\icb-platform'
function Untracked() { $env:GIT_OPTIONAL_LOCKS = '0'; @(& git -C $Clone status --porcelain=v1 -uall 2>$null | Where-Object { $_ -like '`?`? *' }) }
$UntrackedBefore = Untracked
function WslPath($p) { $f = [System.IO.Path]::GetFullPath($p); '/mnt/' + $f.Substring(0,1).ToLower() + $f.Substring(2).Replace('\', '/') }
$FakeSh = WslPath (Join-Path $PSScriptRoot 'fakeprod_up.sh')
function Fake([string[]]$a) { @(& wsl.exe -u root -- bash $FakeSh @a 2>&1 | ForEach-Object { "$_" }) }
$Script:Pass = 0; $Script:Fail = 0
function Ok($m)  { $Script:Pass++; Write-Host "  ok    $m" }
function Bad($m) { $Script:Fail++; Write-Host "  FAIL  $m" }
function Quit($m) { Write-Host "######## SIM STOP: $m"; Fake @('down') | Out-Null; exit 2 }

# A paste = the text typed into a NEW Windows PowerShell 5.1 window (the same parser as the prompt), plus one line to read
# the exit code.
$Script:N = 0
function Invoke-Paste([string]$text, [string]$label) {
  $Script:N++
  $f = Join-Path $Work ('paste-{0:d2}-{1}.ps1' -f $Script:N, ($label -replace '[^a-zA-Z0-9]+', '-'))
  [System.IO.File]::WriteAllText($f, $text + "`r`nexit `$LASTEXITCODE`r`n", (New-Object System.Text.ASCIIEncoding))
  $out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $f 2>&1 | ForEach-Object { "$_" }
  $Script:LastRc = $LASTEXITCODE
  [System.IO.File]::WriteAllLines(($f -replace '\.ps1$', '.log'), [string[]]@($out))
  return ,[string[]]@($out)
}

Write-Host "== PS $($PSVersionTable.PSVersion) on $env:COMPUTERNAME; stage $RealStage; work $Work"
foreach ($s in $RealStage, $Other) { if (-not (Test-Path (Join-Path $s 'STAGED_FROM.txt'))) { Quit "no stage at $s (mkstage_data.sh first)" } }
function Approval($dir) { $l = @(Get-Content (Join-Path $dir 'STAGED_FROM.txt') | Where-Object { $_ -like 'APPROVED=*' }); if ($l.Count -eq 1) { $l[0].Substring(9) } else { '?' } }
$realOk = Approval $RealStage; $otherOk = Approval $Other
if ((($realOk -eq 'no') -eq ($otherOk -eq 'no')) -or $realOk -eq '?' -or $otherOk -eq '?') { Quit "exactly one of the two stages must be approved: real '$realOk', other '$otherOk'" }
if ($otherOk -ne 'no' -and "$(Resolve-Path $Other)" -like 'C:\Users\micge\Documents\*') { Quit "a sim-only approved stage must not sit in Documents: its line would reach the real prod" }
if ($realOk -ne 'no') { $Approved = $RealStage; $DryOnly = $Other } else { $Approved = $Other; $DryOnly = $RealStage }
$Mine = if ($realOk -ne 'no') { $Stage } else { $Stage0 }       # the copy of the stage Michael pastes from
Write-Host "== the real stage: approved '$realOk'; the other: '$otherOk'"
# ---- 1. the stubs -------------------------------------------------------------------------------------------------
Add-Type -TypeDefinition (Get-Content -Raw -Path $StubSrc) -Language CSharp -OutputAssembly (Join-Path $StubDir 'ssh.exe') -OutputType ConsoleApplication
Copy-Item (Join-Path $StubDir 'ssh.exe') (Join-Path $StubDir 'scp.exe')

# ---- 2. the fake prod and the stage copies ---------------------------------------------------------------------------
if (-not $env:SIM_DB_PW) { Quit "SIM_DB_PW is not set" }
$env:WSLENV = 'SIM_DB_PW'
$upOut = Fake @('up-data'); $upOut | ForEach-Object { Write-Host "   $_" }
$env:SIM_DB_PW = ''
if (-not ($upOut | Where-Object { $_ -match '^SIM=' })) { Quit "the fake prod did not come up" }
$Before = (Fake @('tables')) -join "`n"
if ($Before -notmatch 'configurator_drafts\|14\|' -or $Before -notmatch 'calculations\|29\|') { Quit "the mirror is not seeded: $Before" }
$hostLine = "`$Vm     = 'mickeyger@192.168.0.251'"
foreach ($pair in @(@($Approved, $Stage), @($DryOnly, $Stage0))) {
  Copy-Item -Recurse $pair[0] $pair[1]
  $f = Join-Path $pair[1] 'run_data.ps1'
  $orig = [System.IO.File]::ReadAllText($f)
  if (([regex]::Matches($orig, '192\.168\.0\.251')).Count -ne 1 -or -not $orig.Contains($hostLine)) { Quit "run_data.ps1: the one host line was not found exactly once" }
  [System.IO.File]::WriteAllText($f, $orig.Replace($hostLine, "`$Vm     = 'stubuser@127.0.0.9'"), (New-Object System.Text.ASCIIEncoding))
}
Ok "both stages copied; their ONE host line pointed at stubuser@127.0.0.9 (nothing else changed)"
$env:PATH = "$StubDir;$env:PATH"
$env:RT9_STUB_REQ = $Req
$env:RT9_STUB_FWD = WslPath (Join-Path $PSScriptRoot 'forward.sh')
$env:USERPROFILE = $Home2           # the line writes to <USERPROFILE>\Downloads: the sim's, never Michael's
$resolved = Invoke-Paste '(Get-Command ssh).Source; (Get-Command scp).Source' 'stubs-resolve'
if (@($resolved | Where-Object { $_ -like "$StubDir*" }).Count -ne 2) { Quit "ssh/scp do not resolve to the stubs: $resolved" }
Ok "ssh and scp resolve to the stubs in a fresh powershell.exe"

# ---- 3. the runbook's blocks ------------------------------------------------------------------------------------------
$md = [System.IO.File]::ReadAllText($Runbook, [System.Text.Encoding]::UTF8)
$rx = 'PASTE INTO: (?<win>[^\r\n]+)\r?\n```\r?\n(?<cmd>[^\r\n]+)\r?\n```\r?\nFIRST LINE YOU SHOULD SEE: (?<first>[^\r\n]+)\r?\nIT WILL ASK FOR: (?<asks>[^\r\n]+)\r?\nWHEN IT ENDS: (?<ends>[^\r\n]+)\r?\nIF YOU SEE "STOP": (?<stop>[^\r\n]+)'
$all = @([regex]::Matches($md, $rx))
$blocks = @{}
foreach ($m in $all) { if ($m.Groups['cmd'].Value -match 'run_data\.ps1" (\w+)$') { $blocks[$Matches[1]] = $m } }
if ($all.Count -ne 4 -or $blocks.Count -ne 3) { Quit "the runbook has $($all.Count) blocks, $($blocks.Count) of this kit; expected 4 and 3" }
$ell = [string][char]0x2026; $arr = [string][char]0x2192
function Cut($s) { foreach ($m in @(" $ell", " $arr", $ell, $arr)) { $i = $s.IndexOf($m); if ($i -ge 0) { $s = $s.Substring(0, $i) } }; $s.TrimEnd() }
function Run-Block([string]$step, [string]$to, [string]$label) {
  $cmd = $blocks[$step].Groups['cmd'].Value
  if ($cmd -match '[^\x20-\x7e]' -or $cmd -match '<[a-z]+>' -or -not $cmd.Contains($RealStage)) { Bad "the $step line is not plain ASCII naming the stage: $cmd" }
  return ,(Invoke-Paste ($cmd.Replace($RealStage, $to)) $label)
}
function Check-Done([string]$step, $out, [string]$end) {
  $first = ($out | Where-Object { $_.Trim() -ne '' } | Select-Object -First 1)
  $marks = @($out | Where-Object { $_ -like '########*' })
  $said = $marks[$marks.Count - 2]; $last = $marks[$marks.Count - 1]
  $wantFirst = Cut $blocks[$step].Groups['first'].Value
  $rep = @(Get-ChildItem (Join-Path $Home2 'Downloads') -Filter "rt15-$step-*.txt" | Sort-Object LastWriteTime)
  $inRep = $rep.Count -and ((Get-Content -Encoding UTF8 $rep[$rep.Count - 1].FullName) -contains $said)
  $left = Fake @('ls')
  if ($Script:LastRc -eq 0 -and "$first".StartsWith($wantFirst) -and "$said".StartsWith($end) -and "$last" -eq '######## Copy the whole window and paste it back to the CA.' -and $inRep -and $left.Count -eq 0) {
    Ok "$step`: first line as in the runbook; '$said'; the report reached Downloads; prod /tmp empty"
  } else { Bad "$step`: exit $Script:LastRc; first '$first'; said '$said'; last '$last'; in report $inRep; /tmp $($left -join ',')"; $out | Select-Object -Last 30 | ForEach-Object { Write-Host "        | $_" } }
}
function Check-Stop([string]$label, $out, [string]$want, [string]$after) {
  if ($Script:LastRc -eq 1 -and ($out -match $want) -and ($out -match $after)) { Ok "$label`: $(@($out -match $want)[0]); '$after'" }
  else { Bad "$label`: exit $Script:LastRc"; $out | Select-Object -Last 20 | ForEach-Object { Write-Host "        | $_" } }
}

Write-Host "== the blocks, as pasted"
$out = Run-Block 'dryrun' $Mine 'dryrun'
Check-Done 'dryrun' $out (Cut $blocks['dryrun'].Groups['ends'].Value)
if (((Fake @('tables')) -join "`n") -eq $Before) { Ok "the dry-run changed nothing: the six tables row for row as before" } else { Bad "a table changed" }
$out = Run-Block 'apply' $Stage0 'apply-not-approved'
Check-Stop 'apply from a dryrun-only stage' $out 'STOP \[NOT YET\]' 'this run changed nothing on prod'
$out = Run-Block 'apply' $Stage 'apply'
Check-Done 'apply' $out (Cut $blocks['apply'].Groups['ends'].Value)
$kept = Fake @('kept')
if (@($kept -match 'journal_prod').Count -eq 2 -and @($kept -match 'before_apply_.*dump$').Count -eq 1) { Ok "kept on prod: $($kept -join ', ')" } else { Bad "kept: $($kept -join ', ')" }
$after = Fake @('tables')
if (($after -match '^calculations') -join '' -eq (($Before -split "`n") -match '^calculations') -join '' -and ($after -join "`n") -ne $Before) { Ok "the change is in; the saved costings are as before" } else { Bad "tables: $($after -join '; ')" }
$out = Run-Block 'dryrun' $Mine 'dryrun-after'
Check-Done 'dryrun' $out '######## DONE (dryrun): the change is ALREADY on prod'
$out = Run-Block 'revert' $Stage 'revert'
Check-Done 'revert' $out (Cut $blocks['revert'].Groups['ends'].Value)
if (((Fake @('tables')) -join "`n") -eq $Before) { Ok "after the revert the six tables are row for row as at the start" } else { Bad "not as at the start" }

# ---- 4. the controls --------------------------------------------------------------------------------------------------
Write-Host "== the controls"
$line = $blocks['apply'].Groups['cmd'].Value.Replace($RealStage, $Stage)
$n0 = @(Get-ChildItem $Req -Filter '*.req').Count
$out = Invoke-Paste ($line -replace 'apply$', 'aply') 'nc-step'
Check-Stop 'a step nobody knows' $out 'STOP \[STEP\]: the line must end with dryrun, apply or revert' 'nothing was changed on prod'
$T2 = Join-Path $Work 'tampered'; Copy-Item -Recurse $Stage $T2; Add-Content -Path (Join-Path $T2 'icb-rt15-data.tar') -Value 'x'
$out = Run-Block 'apply' $T2 'nc-tampered'
Check-Stop 'a tampered kit' $out 'STOP \[KIT\]' 'nothing was changed on prod'
if (@(Get-ChildItem $Req -Filter '*.req').Count -eq $n0) { Ok "   neither called ssh or scp at all" } else { Bad "   ssh or scp was called" }
Fake @('hostname', 'icb-mes-dev') | Out-Null
$out = Invoke-Paste $line 'nc-wrong-machine'
Check-Stop 'the wrong machine' $out "STOP \[WHERE\]: ssh stubuser@127.0.0.9 reached 'icb-mes-dev'" 'nothing was changed on prod'
$left = Fake @('ls'); if (($left -join ',') -eq 'icb-rt15-data-vm.sh') { Ok "   it got the helper only, never the kit" } else { Bad "   it holds $($left -join ', ')" }
Fake @('hostname', 'icb-mes-prod') | Out-Null
$env:RT9_STUB_DOWN = '1'
$out = Invoke-Paste $line 'nc-vpn-down'
$env:RT9_STUB_DOWN = ''
Check-Stop 'the VPN down' $out 'STOP \[WHERE\].*connect the VPN' 'nothing was changed on prod'
Fake @('state', 'sudo_refuses', 'on') | Out-Null
$out = Invoke-Paste $line 'nc-password'
Fake @('state', 'sudo_refuses', 'off') | Out-Null
Check-Stop 'the password refused' $out 'STOP \[NOT RUN\]: the step did not start' 'nothing was changed on prod'
Fake @('state', 'ssh_drops', 'on') | Out-Null
$out = Invoke-Paste $line 'nc-dropped'
Fake @('state', 'ssh_drops', 'off') | Out-Null
Check-Stop 'the connection lost while it works' $out 'STOP \[LOST\]' 'paste the DRYRUN line'
if (-not ($out -match 'nothing was changed on prod')) { Ok "   it does not claim that nothing was changed" } else { Bad "   it claims nothing was changed" }
$out = Run-Block 'dryrun' $Mine 'dryrun-after-lost'
Check-Done 'dryrun' $out '######## DONE (dryrun): the change is ALREADY on prod'
$out = Run-Block 'revert' $Stage 'revert-2'
Check-Done 'revert' $out (Cut $blocks['revert'].Groups['ends'].Value)
$cmds = @(Fake @('log'))
$odd = @($cmds | Where-Object { $_ -notmatch '^(sudo )?bash /tmp/icb-rt15-data(-vm\.sh|/rt15_data\.sh) (where|unpack|readback|dryrun|apply|revert)$' })
if ($cmds.Count -gt 20 -and $odd.Count -eq 0) { Ok "all $($cmds.Count) commands prod ran were a file by path and one word" } else { Bad "remote commands: $($odd -join '; ')" }

# ---- 5. the end ---------------------------------------------------------------------------------------------------------
if (((Fake @('tables')) -join "`n") -eq $Before) { Ok "the six tables are row for row as at the start" } else { Bad "the mirror is not as at the start" }
$new = @(Compare-Object $UntrackedBefore (Untracked) | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" })
if ($new.Count -eq 0) { Ok "Michael's clone: the untracked list is the same before and after ($(@($UntrackedBefore).Count) entries)" } else { Bad "Michael's clone changed: $($new -join '; ')" }
Fake @('down') | ForEach-Object { Write-Host "   $_" }
Write-Host ""
Write-Host "== $Script:Pass passed, $Script:Fail failed (pastes and their output: $Work)"
if ($Script:Fail -gt 0) { exit 1 } else { exit 0 }
