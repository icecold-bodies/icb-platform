# RT14 — the v1.64.0 kit's simulation results (RT14_RETURN_1)

Both sims run the COMMITTED kit from the branch (the real `mkstage_window.sh` and `mkstage.sh` stage it from a sim
origin carrying the branch merged onto `backport/v1.39-base` at `e53aef8` and an annotated `v1.64.0` tag). Nothing here
reaches prod: the fake prod lives in WSL under `/root` (a sticky `/tmp` under `fs.protected_regular=2`, the kit owned by
the ssh user, uid 1500, as on prod), and the PowerShell 5.1 sim's ssh/scp are native stand-ins that refuse any host but
`stubuser@127.0.0.9` and run nothing without their settings (both proven below). Michael's `:8000` is his: block C is
proven against a stand-in that serves his clone's files (`ps51/fake8000.py`, 127.0.0.1:8013) in both states, and pasted
verbatim against the real one only because it answered (read only); block A runs on a scratch git repo with a stand-in
npm that refuses any other folder. Michael's clone read 186 entries / `389f7a4a` before and after every run.
Re-run them with:

- WSL (from PowerShell): `wsl -u root -- bash /mnt/c/Users/micge/Documents/icb-platform-rt14/ops/prod-release-v1.64.0/sim/run_all.sh rt14/release-v1.64.0`
- PowerShell 5.1: `powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\micge\Documents\icb-platform-rt14\ops\prod-release-v1.64.0\sim\ps51\run_blocks.ps1`

**The audit in the sim is prod's shape:** each pack's cells are RT12's 18 Nov OUTCOME table (All 2 702 = FLAG 16,
ACCEPTED 107, PASS 2 027, SKIP 476, UNVERIFIABLE 76; smoke 234 = 3 / 27 / 159 / 45), and an accepted cell reads EXPIRED
while the DEPLOYED prod list's review_by has passed (as `compare._mark` does) — so the All before reads EXPIRED 134 and
the All after ACCEPTED 134, and the gate must pass exactly that.

**verify, run BEFORE the deploy, fails on exactly 16** (the happy scenario): `HEAD`, `TAG_LOCAL`, `DESCRIBE`, `LIST`
(the deployed list reads `review_by=2026-11-30`), `V_calculator.js`, `DISK_calculator.js`, `SPA_MARK_DISK`, and per
door `VERSION_x`, `calculator.js_x` ("not probed": the new bytes are not on disk, so no door is asked for `?v=193`) and
`SPA_MARK_x`. `calculator2.js` passes at `?v=129` on every door; the letterhead gate passes (v1.63.0 logs it False).
Cloudflare was asked for a new `?v=` before the deploy: 0 times. No dependency warning in the dry run or the deploy;
pip mentioned nowhere; weasyprint absent from the venv before and after.

**What the sims found and fixed:** (1) the first batch's `happy` row expected the deploy's audit-list line after its
traceback count; the deploy prints it first — the row's order, not the kit, was wrong; (2) the PowerShell 5.1 sim's
first run stopped at step 1 with `STOP [DISK]: C: has 2.3 GB free` — the guard working on THIS laptop's real drive
(see RT14_RETURN_1, surprise 2): the sim's own pastes now play 12 GB when the laptop is under 5 GB, and say so; its
disk NC still plays 2.3 GB; (3) the WSL batch now runs in groups that stop under 1.5 GB free on C:.

## WSL — the release kit and the All kit, 28 scenarios (sim/run_all.sh)

Run in four groups (C: free before each: 2 301, 2 299, 2 279, 2 278 MB; after the last: 2 307 MB — the sims took no more
of C:), kit `baa35ff`:

```
== kit rt14/release-v1.64.0 = baa35ff (every scenario stages from this commit)
PASS  happy
PASS  moved
PASS  wrongplace
PASS  wrongdb
PASS  staleboot
PASS  unstamped
PASS  nobackup
== 7 passed, 0 failed
== kit rt14/release-v1.64.0 = baa35ff (every scenario stages from this commit)
PASS  pgdumpfail
PASS  traceback
PASS  routeopen
PASS  cfstale
PASS  cfcached
PASS  resume
PASS  saved
== 7 passed, 0 failed
== kit rt14/release-v1.64.0 = baa35ff (every scenario stages from this commit)
PASS  deleted
PASS  factor
PASS  autologin
PASS  noenv
PASS  notag
PASS  nonpm
PASS  nobuild
== 7 passed, 0 failed
== kit rt14/release-v1.64.0 = baa35ff (every scenario stages from this commit)
PASS  weasyprint
PASS  weasyprintpre
PASS  allold
PASS  allorder
PASS  allearly
PASS  cellmoved
PASS  teeslow
== 7 passed, 0 failed
```

**28 passed, 0 failed.** The five new scenarios' telling lines:

**allold** (an old page run cannot be the All before; the All after then has no All before to compare with):

```
   (allold) the page's newest All run started an hour before the window's copy
PAGE_EQUALS_CLI: no — the newest page run started before the window's copy (2026-12-10T16:07:15+02:00): click All first, then run again
######## STOP [PAGE]: no usable page run (see above) — click All, wait for it to finish, run again
   (click All) page run #61 started 16:08:14
PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)
######## STOP [BEFORE_AFTER]: no All before in this kit read PAGE = CLI — the All before comes before the deploy
```

**allorder** (the All after pasted before the deploy STOPs [ORDER]; in order, it passes):

```
   (click All) page run #61 started 16:09:20
######## STOP [ORDER]: no restart mark (/tmp/icb-release-v1.64.0/.deploy_restart_epoch): the deploy has not run on this boot — the All after comes after the deploy
   (click All) page run #62 started 16:09:25
PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)
   (click All) page run #63 started 16:10:16
PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)
cells: before 2936, after 2936; the same 2802, renewed 134 (review_by 2026-11-30 -> 2027-02-28 only), moved 0, before only 0, after only 0, EXPIRED after 0
BEFORE_EQUALS_AFTER: yes (2802 the same, 134 renewed, of 2936 cells)
######## DONE (post): PAGE = CLI, and the All after = the All before — tell the CA: /tmp/icb-rt2-all/out-post-20261210-161018
   out-post-20261210-161018: ######## DONE (post): PAGE = CLI, and the All after = the All before — tell the CA: /tmp/icb-rt2-all/out-post-20261210-161018
```

**allearly** (nobody clicks All after the deploy: the newest page run is the All before's):

```
   (click All) page run #61 started 16:11:10
PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)
   (allearly) nobody clicks All after the deploy: the newest page run is the All before's
PAGE_EQUALS_CLI: no — the newest page run started before this deploy's restart (2026-12-10T16:11:26+02:00): click All first, then run again
######## STOP [PAGE]: no usable page run (see above) — click All, wait for it to finish, run again
```

**cellmoved** (a tester's edit moves one freezers cell by a cent between the All before and the All after):

```
   (click All) page run #61 started 16:12:35
PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)
   (click All) page run #62 started 16:13:24
   (cellmoved) a tester's edit moves one freezers cell by a cent
PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)
cells: before 2936, after 2936; the same 2801, renewed 134 (review_by 2026-11-30 -> 2027-02-28 only), moved 1, before only 0, after only 0, EXPIRED after 0
   MOVED freezers | freezers-016 | S4: before ('PASS', None, 1100.0, 1100.0) · after ('PASS', None, 1100.0, 1100.01)
BEFORE_EQUALS_AFTER: no (2801 the same, 134 renewed, of 2936 cells)
######## STOP [BEFORE_AFTER]: a cell moved between the All before and the All after (named above) — change nothing
```

**teeslow** (tee holds every line until its input closes, then writes them 2 s later; every step's last line must still come before the line returns):

```
######## PREFLIGHT PASSED — tell the CA: /tmp/icb-release-v1.64.0/out-preflight-20261210-161352
   -> exit 0
######## VERIFY: 16 check(s) failed — tell the CA: /tmp/icb-release-v1.64.0/out-verify-20261210-161359
   -> exit 1
######## DONE (pre): PAGE = CLI — tell the CA: /tmp/icb-rt2-all/out-pre-20261210-161407
   -> exit 0
######## DEPLOYED — tell the CA: /tmp/icb-release-v1.64.0/out-deploy-20261210-161411  (next: All after — the p
   -> exit 0
######## DONE (post): PAGE = CLI, and the All after = the All before — tell the CA: /tmp/icb-rt2-all/out-post-
   -> exit 0
######## VERIFY: 0 check(s) failed — tell the CA: /tmp/icb-release-v1.64.0/out-verify-20261210-161504
   -> exit 0
######## ALREADY DEPLOYED, all asserts PASS — tell the CA: /tmp/icb-release-v1.64.0/out-deploy-20261210-161511
   -> exit 0
```


The happy scenario's telling lines (preflight, verify before, the All before, the deploy, the All after, verify after,
the second deploy; the sim's own tallies):

```
######## RT14 release v1.64.0 preflight · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head 443a7b7 · boot 2026-12-10 15:35:41 SAST · 2026-12-10 15:47:21 SAST
== served bytes today: calculator.js ?v=192 and calculator2.js ?v=129 (the pages on disk) = disk = v1.63.0's blobs, on the three doors in order; the SPA served = disk, without RT13's mark yet
== today, on the three doors in order: v1.63.0 answers, and RT4's no-session gate holds (no route is new in this release: no 404 is allowed)
== tracebacks (read only: the old code runs, nothing is counted)
== weasyprint is NOT in prod's venv (RT11 is parked; no manifest changes in this range)
######## PREFLIGHT PASSED — tell the CA: /tmp/icb-release-v1.64.0/out-preflight-20261210-154721
######## RT14 release v1.64.0 verify · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head 443a7b7 · boot 2026-12-10 15:35:41 SAST · 2026-12-10 15:47:26 SAST
   FAIL HEAD = '443a7b720cddac317daf8404096fd28033c9da8f' (want baa35ff5f3cc4feeaed0f765facae8b162700342)
   FAIL TAG_LOCAL = 'missing' (want 8bbd95d1fb7fa055118b3c831b77b5e73abab886)
   FAIL DESCRIBE = 'v1.63.0' (want v1.64.0)
   FAIL LIST = '7 336dd05e24138dfa56e94b85e3d719ae6a1cdb466480c0cf52b614ec388ddd5c pair=snapshot review_by=2026-11-30' (want 7 336dd05e24138dfa56e94b85e3d719ae6a1cdb466480c0cf52b614ec388ddd5c pair=snapshot review_by=2027-02-28)
   FAIL V_calculator.js = '192' (want 193)
   FAIL DISK_calculator.js = '9d2eb371677c7764288aa3177e4b1b98f42b6c29d74207baa84f17f475917a0c' (want 73751fbeb35f5dcfeb9b11d3300b5035c994d6e1b81af87f4dec5b453f5c9d95)
   FAIL SPA_MARK_DISK = '0' (want ~^[1-9][0-9]*$)
   FAIL VERSION_LOCAL = 'v1.63.0' (want v1.64.0)
   FAIL calculator.js_LOCAL = 'not probed (the page on disk loads ?v=192, its bytes 73751fbeb35f are not on disk yet)' (want 73751fbeb35f5dcfeb9b11d3300b5035c994d6e1b81af87f4dec5b453f5c9d95)
   FAIL SPA_MARK_LOCAL = '0' (want ~^[1-9][0-9]*$)
   FAIL VERSION_LAN = 'v1.63.0' (want v1.64.0)
   FAIL calculator.js_LAN = 'not probed (the page on disk loads ?v=192, its bytes 73751fbeb35f are not on disk yet)' (want 73751fbeb35f5dcfeb9b11d3300b5035c994d6e1b81af87f4dec5b453f5c9d95)
   FAIL SPA_MARK_LAN = '0' (want ~^[1-9][0-9]*$)
   FAIL VERSION_CF = 'v1.63.0' (want v1.64.0)
   FAIL calculator.js_CF = 'not probed (the page on disk loads ?v=192, its bytes 73751fbeb35f are not on disk yet)' (want 73751fbeb35f5dcfeb9b11d3300b5035c994d6e1b81af87f4dec5b453f5c9d95)
   FAIL SPA_MARK_CF = '0' (want ~^[1-9][0-9]*$)
######## VERIFY: 16 check(s) failed — tell the CA: /tmp/icb-release-v1.64.0/out-verify-20261210-154726
   -> exit 1
== Cloudflare asked for calculator.js?v=193 before the deploy (want 0): 0
   (click All) page run #61 started 15:47:31

################ All before (the page's All, then the CLI)
######## RT14 All pre (read only) · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head 443a7b7 · boot 2026-12-10 15:35:41 SAST · 2026-12-10 15:47:33 SAST
== prod: db=icb_platform alembic=0053 code=443a7b7 label=pre staged=baa35ff  2026-12-10T15:47:33+02:00
== 1. the five packs, --env prod (the deployed code, read-only sessions)
   smoke exit=1  - Cells: EXPIRED 27 · FLAG 3 · PASS 159 · SKIP 45
   chillers exit=0  - Cells: PASS 590 · SKIP 126
   freezers exit=1  - Cells: EXPIRED 64 · FLAG 16 · PASS 493 · SKIP 117
   icecream exit=1  - Cells: EXPIRED 40 · PASS 416 · SKIP 116 · UNVERIFIABLE 40
   explosive exit=1  - Cells: EXPIRED 3 · PASS 528 · SKIP 117 · UNVERIFIABLE 36
== NOTE: unaccepted cells in: smoke freezers icecream explosive (reported, not a stop: the window table says which are expected)
== 2. the page's newest All against the CLI
   last data change on prod (a data-kit apply or revert journal in /var/backups/icb-rt2-2026-10 /var/backups/icb-rt4-2026-10 /var/backups/icb-rt5-2026-10 /var/backups/icb-rt6-2026-10): 2026-10-15T14:00:00+02:00
   the window's copy: 2026-12-10T15:47:20+02:00 — the page run must have started after it
page run #61: All, flagged, started 2026-12-10T15:47:31+02:00 (sim)
PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)

######## DONE (pre): PAGE = CLI — tell the CA: /tmp/icb-rt2-all/out-pre-20261210-154733
   -> exit 0
######## RT14 release v1.64.0 deploy · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head 443a7b7 · boot 2026-12-10 15:35:41 SAST · 2026-12-10 15:47:35 SAST
== 7. the repo's deploy script — dry run
== 8. deploy (fast-forward, its own backup, npm run build, restart, health, completion record)
== 9. post-deploy asserts: the disk first, then the three doors in order (waiting 20 s for all workers to log startup)
== the SPA on disk: rebuilt by this deploy (a new bundle, not assets/index-I5Myzg-I.js 0e1003a6f27f607252c02a521b8c1507dfc58b9fdf828129cae345e2e1d3103e), carrying RT13's mark 'qty set for this quote'
audit list    7 336dd05e24138dfa56e94b85e3d719ae6a1cdb466480c0cf52b614ec388ddd5c pair=snapshot review_by=2027-02-28 (entries, pair sha256, pair = the deployed snapshot, review_by: #238 renewed 7 from 2026-11-30)
######## DEPLOYED — tell the CA: /tmp/icb-release-v1.64.0/out-deploy-20261210-154735  (next: All after — the page's All first, then the CLI)
   -> exit 0
   (click All) page run #62 started 15:48:10

################ All after (the page's All, then the CLI, then the gate)
######## RT14 All post (read only) · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head baa35ff · boot 2026-12-10 15:35:41 SAST · 2026-12-10 15:48:12 SAST
== prod: db=icb_platform alembic=0053 code=baa35ff label=post staged=baa35ff  2026-12-10T15:48:12+02:00
== 1. the five packs, --env prod (the deployed code, read-only sessions)
   smoke exit=1  - Cells: ACCEPTED 27 · FLAG 3 · PASS 159 · SKIP 45
   chillers exit=0  - Cells: PASS 590 · SKIP 126
   freezers exit=1  - Cells: ACCEPTED 64 · FLAG 16 · PASS 493 · SKIP 117
   icecream exit=0  - Cells: ACCEPTED 40 · PASS 416 · SKIP 116 · UNVERIFIABLE 40
   explosive exit=0  - Cells: ACCEPTED 3 · PASS 528 · SKIP 117 · UNVERIFIABLE 36
== NOTE: unaccepted cells in: smoke freezers (reported, not a stop: the window table says which are expected)
== 2. the page's newest All against the CLI
   last data change on prod (a data-kit apply or revert journal in /var/backups/icb-rt2-2026-10 /var/backups/icb-rt4-2026-10 /var/backups/icb-rt5-2026-10 /var/backups/icb-rt6-2026-10): 2026-10-15T14:00:00+02:00
   this deploy's restart: 2026-12-10T15:47:37+02:00 — the page run must have started after it
page run #62: All, flagged, started 2026-12-10T15:48:10+02:00 (sim)
PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)
== 3. the All after against the All before, cell for cell (the CLI's five packs; RT14_DISPATCH default 2)
   the All before: /tmp/icb-rt2-all/out-pre-20261210-154733
All before: /tmp/icb-rt2-all/out-pre-20261210-154733/reports
All after:  /tmp/icb-rt2-all/out-post-20261210-154812/reports
the one allowed change: EXPIRED -> ACCEPTED, the cell's entry the same but review_by 2026-11-30 -> 2027-02-28 (#238)

   smoke      before PASS 159  SKIP 45  EXPIRED 27  FLAG 3  (cells 234)
              after  PASS 159  ACCEPTED 27  SKIP 45  FLAG 3  (cells 234)
   chillers   before PASS 590  SKIP 126  (cells 716)
              after  PASS 590  SKIP 126  (cells 716)
   freezers   before PASS 493  SKIP 117  EXPIRED 64  FLAG 16  (cells 690)
              after  PASS 493  ACCEPTED 64  SKIP 117  FLAG 16  (cells 690)
   icecream   before PASS 416  SKIP 116  UNVERIFIABLE 40  EXPIRED 40  (cells 612)
              after  PASS 416  ACCEPTED 40  SKIP 116  UNVERIFIABLE 40  (cells 612)
   explosive  before PASS 528  SKIP 117  UNVERIFIABLE 36  EXPIRED 3  (cells 684)
              after  PASS 528  ACCEPTED 3  SKIP 117  UNVERIFIABLE 36  (cells 684)

cells: before 2936, after 2936; the same 2802, renewed 134 (review_by 2026-11-30 -> 2027-02-28 only), moved 0, before only 0, after only 0, EXPIRED after 0
BEFORE_EQUALS_AFTER: yes (2802 the same, 134 renewed, of 2936 cells)

######## DONE (post): PAGE = CLI, and the All after = the All before — tell the CA: /tmp/icb-rt2-all/out-post-20261210-154812
   -> exit 0
######## RT14 release v1.64.0 verify · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head baa35ff · boot 2026-12-10 15:35:41 SAST · 2026-12-10 15:48:14 SAST
######## VERIFY: 0 check(s) failed — tell the CA: /tmp/icb-release-v1.64.0/out-verify-20261210-154814
   -> exit 0
######## ALREADY DEPLOYED, all asserts PASS — tell the CA: /tmp/icb-release-v1.64.0/out-deploy-20261210-154818
   -> exit 0

== sim state: prod HEAD baa35ff, describe v1.64.0, alembic 0053, record 'completed baa35ff5f3cc4feeaed0f765facae8b162700342', spa index-RT141796910456
== backups: icb_platform_20261209-0230.dump.gz icb_platform_pre-v1.64.0_20261210-154735.dump   (the kit's pg_dump ran at alembic 0053); npm builds: 1
== the doors, in the order the kit asked (first request per door for /health/version): 127.0.0.1 192.168.0.251 mes.icecoldgrp.online 
== root-owned __pycache__ the kits left in the repo (want 0): 0
== 'Permission denied' anywhere in the kits' out folders (sticky /tmp, protected_regular=2; want 0): 0
== files the kits wrote directly in /tmp (want none): 
== 'exception line not found' in the kit's out folders (want 0): 0
== pip mentioned anywhere in the kit's out folders (want 0): 0
```

## Windows PowerShell 5.1 — every runbook block (sim/ps51/run_blocks.ps1, kit ed593e6)

```
  ok    stage copied from the real mkstage_window.sh; the ONE host line pointed at stubuser@127.0.0.9 (nothing else changed)
  ok    ssh, scp and npm.cmd resolve to the stubs in a fresh powershell.exe (<work>\stub\ssh.exe, <work>\stub\scp.exe, <work>\stub\npm.cmd)
== the runbook has 12 paste blocks
  ok    every block's command line is plain printable ASCII with no <placeholder> (12 blocks)
  ok    the acceptance says, on its own line: Do not click Accept, Update, Save or Apply.
  ok    the runbook has exactly the 9 staged-line blocks (copy, preflight, all-before, deploy, all-after, doors, verify, fetch, cleanup)
  ok    block A (scratch clone at the tag, nothing on the port): exit 0; it ended '######## DONE - MES app rebuilt: index-SIM154208649.js carries RT13's mark. Copy the whole window and paste it back to the CA, then go to block B.'
  ok    block A (NC: a build without RT13's mark): exit 1; it ended '######## STOP [MARK]: the new build does not carry RT13's mark - do not start :8000; paste this whole window back to the CA.'
  ok    block A (NC: the clone is not at the tag): exit 1; it ended '######## STOP [HEAD]: the clone is at 'fc36f56', not the release v1.64.0 (1f610c9) - paste this window back to the CA. Nothing was changed.'
  ok    block C (stand-in says v1.63.0 (before the merge)): 4 byte checks 'same: yes' (calculator.js, calculator2.js, SPA bundle, SPA text); exit 1; it ended '######## STOP [VERSION]: :8000 says {"version":"v1.63.0","environment":"unset"}, not v1.64.0 - the python that runs started before the clone moved: close the start.bat window, start it again, then paste this line again'
  ok    block C (stand-in says v1.64.0 (after the merge)): 4 byte checks 'same: yes' (calculator.js, calculator2.js, SPA bundle, SPA text); exit 0; it ended '######## DONE - :8000 serves v1.64.0 (calculator.js and calculator2.js = the clone, SPA index-IMy2Lt6K.js = the clone, with RT13's text). Copy the whole window and paste it back to the CA.'
  ok    block A (NC: :8000 still running): exit 1; it ended '######## STOP [RUNNING]: port 8013 is still in use - close the start.bat window (Ctrl+C in it, then close it), then paste this line again. Nothing was changed.'
  info  block C verbatim against Michael's real :8000 ({"version":"v1.63.0","environment":"unset"}): exit 1; '######## STOP [VERSION]: :8000 says {"version":"v1.63.0","environment":"unset"}, not v1.64.0 - the python that runs started before the clone moved: close the start.bat window, start it again, then paste this line again'
  ok    :8000 start line (block B) names Michael's own start.bat by its full path (it exists; not run here: :8000 is Michael's)
  info  this laptop's C: has 2.2 GB free (under 5: Michael's step 1 would STOP [DISK] now); the sim's pastes play 12.0 GB
== the window, in order (the page's All clicks are played by click_all.sh; the view-only acceptance is a browser step), then the close
  ok    block 'copy': exit 0, 4 ssh/scp call(s); first line = the runbook; end = the runbook
  ok    block 'preflight': exit 0, 3 ssh/scp call(s); first line = the runbook; end = the runbook
   (browser)    (click All) page run #61 started 15:42:53
  ok    block 'all-before': exit 0, 3 ssh/scp call(s); first line = the runbook; end = the runbook
  ok    block 'deploy': exit 0, 3 ssh/scp call(s); first line = the runbook; end = the runbook
   (browser)    (click All) page run #62 started 15:43:39
  ok    block 'all-after': exit 0, 3 ssh/scp call(s); first line = the runbook; end = the runbook
  ok    block 'doors': exit 0, 3 ssh/scp call(s); first line = the runbook; end = the runbook
  ok    block 'verify': exit 0, 3 ssh/scp call(s); first line = the runbook; end = the runbook
  ok    block 'fetch': exit 0, 5 ssh/scp call(s); first line = the runbook; end = the runbook
  ok    block 'cleanup': exit 0, 4 ssh/scp call(s); first line = the runbook; end = the runbook
  ok    the deploy block: SPA rebuilt to a new bundle, 72 rows recorded by id, no dependency warning, no 'Permission denied', its ######## DEPLOYED line on the screen
  ok    the All after block: 2936 cells, 134 renewed EXPIRED -> ACCEPTED, 0 moved, and its ######## DONE (post) line on the screen
  ok    the window's tar holds exactly its 6 out folders
== the fake prod's /tmp after the cleanup block, and negative controls
  ok    after the cleanup block the fake prod's /tmp holds no kit name; only icb-deploy.sh's own anchors (icb-rollback-20261118-195505.txt 0, icb-rollback-20261210-154302.txt 0)
  ok    no 'Permission denied' in any kit's out folder on the sticky fake /tmp (fs.protected_regular as prod)
  ok    RT8's fault reproduced: exit 0 and the inline double-quoted ssh argument ran nothing (ssh received: "<work>\stub\ssh.exe" -o BatchMode=yes stubuser@127.0.0.9 "bash -c 'set -u; echo "######## NC ran"; echo second'")
  ok    positive control: a plain argument (no inner double quotes) runs
  ok    a wrong step word: STOP [STEP], exit 1, nothing run
  ok    the VPN down: STOP [WHERE] with the VPN hint, exit 1
  ok    a refused login: STOP [WHERE] carries ssh's own words ('Connection closed by ...') and the retry hint
  ok    C: under 5 GB free: STOP [DISK] with the plain message, exit 1, no ssh/scp call
  ok    a tampered rt14_vm.sh: STOP [KIT] before any ssh, exit 1
  ok    the stub without RT14_STUB_REQ refuses (exit 255)
  ok    Michael's clone: the untracked list is the same before and after the run (121 entries)
  ok    Michael's clone: frontend\dist\index.html is the same before and after (block A built the scratch clone only)
== 36 passed, 0 failed (pastes and their output: <work>)
```

## Tests (local, icb_test, kit baa35ff)

- `backend/tests/test_ops_rt14.py`: 23 passed (each check with its negative control).
- The ops tests that read the shared kits (rt6, rt7, rt9, rt10, rt11, rt12, rt14, `test_rt2_all_compare.py`,
  `test_rt2_manifest_d_defaults.py`): 153 passed.
- The full backend suite (journeys aside): 1 612 passed, 29 skipped, 0 failed.
- Michael's clone: 186 entries / `389f7a4a` before the sims, after the PowerShell 5.1 runs and after the WSL batch —
  identical.
