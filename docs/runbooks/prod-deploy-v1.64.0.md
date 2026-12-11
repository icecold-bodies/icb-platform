# Prod deploy: v1.64.0 (RT14): edit a line's quantity for one quote (RT13 Phase 1)

Committed BEFORE the run (D3). The OUTCOME is appended after the window. Dispatch `RT14_DISPATCH_release_v1.64.0`
(10 Dec 2026); rulings `RT14_RULING_<n>`. Built by RT13 (#237 `e53aef8` = the base tip, #238 `134a5b8`) after RT12's
close (#236 `debe5d8`); released by RT14, a fresh release CA (D1). Asked for by Michael, so that Nadie (role `full`)
can use "Edit quantity for this quote" on prod.

## What ships (prod `443a7b7` = v1.63.0 → the v1.64.0 squash commit)

- **The app code (RT13 Phase 1, #237):** `formula_engine.py` (a line's `qty_override` is the quantity costed),
  `routers/calculator.py`, `services/frozen_quote.py`, `services/qty_override.py` (new); the templates
  `calculator.html` and `results.html`; the calculator's script **`calculator.js?v=192 → ?v=193`**;
  **`calculator2.js` stays `?v=129`** (its template and file do not change: checked at `?v=129` before and after).
- **The MES app (SPA, `frontend/`) changes** (one file: the costing page, `CostingDetail.tsx`, marks a quantity set for
  this quote): the deploy **rebuilds it** (`npm run build`). The new bundle has a new name and carries RT13's text
  `qty set for this quote`; the kit checks both, on disk and on the three doors.
- **#238:** the costing audit's accepted lists are **re-dated** — the prod list's 7 entries `review_by 2026-11-30 →
  2027-02-28` and nothing else in the list (`mkstage.sh` refuses any other change in it, and any move of the CI
  snapshot or the golden). **This is not inert on prod** (`RT14_RETURN_1`): prod's audit page and the CLI read this
  list, and since 1 December every cell its entries cover reads **EXPIRED**. After the deploy those cells read
  **ACCEPTED** again — the one change the All gate allows (see Expected numbers).
- **No migration** (alembic stays **0053**), **no new route** (the probe list is v1.63.0's, 47 lines; `mkstage.sh`
  refuses a range that declares a route), **no dependency manifest** (no pip; the deploy tool must not warn — a
  warning is a STOP), **WeasyPrint stays absent** (RT11 parked: the letterhead gate reads False and the results page
  keeps "Official quotes are issued from SAP."). Python changes, so the service **restarts** (a few seconds without
  the app).
- **Also in the range** (not app code): RT12's close #236 (the v1.63.0 window's evidence and OUTCOME), RT13's tests
  and journey, and this release PR: `backend/VERSION` → `v1.64.0`, the CHANGELOG entry, this runbook,
  `ops/prod-release-v1.64.0/`, and the shared All kit's RT14 changes (`ops/prod-rt2/`).
- **Target SHA:** the squash commit of this release PR, on `backport/v1.39-base` at `e53aef8`. **RT13 Phase 2 must not
  be in the range:** `mkstage.sh` STOPs if any file other than this PR's own changed after `e53aef8`. Every expected
  value is derived from that commit by the stager; the OUTCOME names it.

## Behaviour a user can notice (for the BA's note to the sales team, after the window)

- **"Edit quantity for this quote"** on the calculator: right-click a material line; it sits under "Edit price for
  this quote". It sets that line's quantity for this one quote only and asks for a reason (5 characters or more); the
  body template and every other quote are unchanged.
- **A quantity set for a quote is marked wherever the quote is checked:** a red `*` on the Qty, the calculated quantity
  struck through below it, and the reason with the line — on the calculator, the costing report and the costing's page
  in the MES app. It is kept on Save, Edit, a new revision and "Update to today's prices".
- **A quote with no quantity set looks and prices exactly as before.**
- **Everyone reloads after the update** (Ctrl+F5): the MES app and the calculator's script changed. A tab opened before
  the update still runs the old script (the BA tells the sales team).

## Expected numbers

- **The audit gate (RT12_RULING_3, ratified default 2): All AFTER = All BEFORE, cell for cell, on today's data**, with
  PAGE = CLI each time, across the packs (All 2 702 + smoke 234 = 2 936 cells). `rt2_all.sh post` compares the two
  itself (`rt2_all_gate.py`): every cell's status, base status, accepted entry and Excel and MES totals to the cent.
  **The one change allowed is #238's re-dating:** a cell that reads **EXPIRED** before reads **ACCEPTED** after, on
  the same accepted entry with `review_by 2026-11-30 → 2027-02-28` and nothing else moved; after the deploy **no cell
  reads EXPIRED**. Any other difference is `STOP [BEFORE_AFTER]`, with the cells named.
- **Today's counts are recorded by step 3, not predicted.** Prod is UAT (people edit data), so the table below is
  prod's state on 18 Nov (RT12's OUTCOME), with its ACCEPTED column read as EXPIRED since 1 Dec. It is a guide only:
  if step 3 reads differently, that is today's data, and step 5 must equal step 3 (the EXPIRED → ACCEPTED re-dating
  aside).

| pack | FLAG | EXPIRED before (= ACCEPTED after) | PASS | SKIP | UNVERIFIABLE |
|---|---|---|---|---|---|
| chillers | 0 | 0 | 590 | 126 | — |
| freezers | 16 | 64 | 493 | 117 | — |
| icecream | 0 | 40 | 416 | 116 | 40 |
| explosive | 0 | 3 | 528 | 117 | 36 |
| **All (2 702)** | **16** | **107** | 2 027 | 476 | 76 |
| smoke (234) | 3 | 27 | 159 | 45 | — |

- **The fresh All before:** step 3's page run must have **started after the window's copy** (step 1), so an old page
  run cannot be the All before (`STOP [PAGE]`). **The All after:** step 5's page run must have **started after this
  deploy's restart** (RT12's queued finding 1: its first after-run passed on the pre-deploy page run #53). Run before
  the deploy, step 5 is `STOP [ORDER]`.
- **The no-session probes: 47 per door**, before and after. **No route is new in this range**, so no 404 is allowed at
  any time.
- **Tracebacks are counted from this deploy's own restart** (RT7's lesson). Earlier ones are listed with their time
  and exception class only (never the message: G4), every class of a chained one, and never counted.
- **No dependency change:** the deploy tool's dry run and deploy must **not** print "dependency manifests changed";
  the kit STOPs if they do, or if any pip install is mentioned. **prod's venv must not hold weasyprint** before or
  after (`WEASYPRINT_IN_VENV = absent`); **the gate logs False** at the new service's start (`LETTERHEAD_GATE`).
- **verify, if run before the deploy, fails on exactly 16** (the simulation's list; the window does not run it):
  `HEAD`, `TAG_LOCAL`, `DESCRIBE`; `LIST` (the deployed list still reads `review_by=2026-11-30`); `V_calculator.js`,
  `DISK_calculator.js`; `SPA_MARK_DISK`; and per door `VERSION_x`, `calculator.js_x` ("not probed": the new bytes are
  not on disk, so no door is asked for `?v=193`) and `SPA_MARK_x`. `calculator2.js` passes on every door at `?v=129`,
  and the letterhead gate passes (v1.63.0 logs it False).
- **The saved costings do not move during the window:** the deploy records their count + md5 (whole rows) and every
  row's md5 by id; step 8 must read the same after the view-only acceptance. If it does not, the kit names the rows
  itself — `id | quote (first word) | created | version | status | deleted Y/N`, nothing else (G4).
- **The three doors, in order (D4): 127.0.0.1 → LAN → Cloudflare.** `/health/version` =
  `{"version":"v1.64.0","environment":"prod"}`; `calculator.js?v=193` and `calculator2.js?v=129` served = the release's
  bytes; the SPA bundle served = the one the deploy built, carrying RT13's text. No new `?v=` is asked of Cloudflare
  before the bytes are on disk.

## The kits (committed, staged byte-exact from the merge commit by ONE script)

`bash ops/prod-release-v1.64.0/mkstage_window.sh C:/Users/micge/Documents/icb-rt14-stage/window <merge-sha>` (the CA,
after the tag is on origin) stages three kits, each with `lib/`, the place it must run (`icb-mes-prod`,
`icb_platform @ 127.0.0.1:5432`, the HEADs it may see) and the reboot guard; each kit's first line names RT14:

| kit | runs | over |
|---|---|---|
| `icb-release-v1.64.0` | `release.sh preflight / deploy / verify` | v1.63.0 (and v1.64.0 after the deploy) |
| `icb-rt2-all` | `rt2_all.sh pre / post` (+ `rt2_all_gate.py`: the after against the before) | either |
| `icb-rt2-doors` | `rt2_doors.sh` | either |

Beside the tars, **Michael's lines** (ASCII, filled in by the stager, each run by its full path from PowerShell):
`run_window_copy.ps1` (step 1), `run_window_step.ps1` (steps 2–6 and 8: ssh to the VM, then the staged kit BY PATH
under sudo), `run_window_fetch.ps1` (step 9) and `run_window_cleanup.ps1` (step 10, the close), with
`window_common.ps1` and `rt14_vm.sh` — the VM side, which every line copies to prod as `/tmp/icb-rt14-vm.sh` and runs
by path. No line hands a script to ssh as an argument (RT8's PowerShell 5.1 quoting fault) and no scp runs `-q`
(RT9). The `:8000` lines (blocks A and C) are the committed `ops/prod-release-v1.64.0/local/build_mes_app.ps1` and
`local/check_8000.ps1`, copied to `C:\Users\micge\Documents\icb-rt14-stage\local\`.

**Every kit now waits for its own output before it exits** (RT12's queued finding 2: step 8's last line was lost on
screen when bash exited before `tee` had drained under `ssh -t`): the `########` line at the end of each step is on the
screen before the window line returns.

**Prod `/tmp`:** clean of RT12's kits since its close (19 Nov); the deploy tool's own `/tmp/icb-rollback-<ts>.txt`
anchors are left alone. The kits write only under their own folders (prod runs `fs.protected_regular=2`).

## How Michael runs each step

One step, one block. Paste the line into the window named, exactly as written. Wait for the `########` line at the
end, then copy the whole window and paste it back to the CA; run the next step only when the CA says "next".

### Before the window (after the merge, the tag and the CA's fast-forward of your clone)

**A. Rebuild the MES app.** First close the window where :8000 runs now (press Ctrl+C in it, then close it): the
build cannot write while :8000 holds the files. The line refuses to start while anything still listens on port 8000.

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\local\build_mes_app.ps1"
```
FIRST LINE YOU SHOULD SEE: ######## RT14 rebuild the MES app . clone C:\Users\micge\Documents\icb-platform . port 8000 . …
IT WILL ASK FOR: nothing
WHEN IT ENDS: ######## DONE - MES app rebuilt: … carries RT13's mark. … → copy the whole window and paste it back to me, then go to B
IF YOU SEE "STOP": nothing was changed (RUNNING: close the :8000 window first; HEAD: tell me); paste it back to me

**B. Start :8000 again.**

📋 PASTE INTO: Command Prompt (a new window; leave it open afterwards, it is :8000)
```
"C:\Users\micge\Documents\icb-platform\scripts\start.bat"
```
FIRST LINE YOU SHOULD SEE: [start] Applying migrations (alembic upgrade head)...
IT WILL ASK FOR: nothing
WHEN IT ENDS: it does not end: it keeps running once it shows "Application startup complete." → leave it open and go to C
IF YOU SEE "STOP": there is no STOP line here; if you see "Traceback" or "ERROR", paste the window back to me

**C. Check :8000** (read only: what it serves = what your clone holds, and its version).

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\local\check_8000.ps1"
```
FIRST LINE YOU SHOULD SEE: ######## RT14 :8000 check (read only) . http://127.0.0.1:8000 . clone C:\Users\micge\Documents\icb-platform . …
IT WILL ASK FOR: nothing
WHEN IT ENDS: ######## DONE - :8000 serves v1.64.0 (calculator.js and calculator2.js = the clone, SPA … = the clone, with RT13's text). → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed; it says what to do (usually: close the start.bat window and do B again); paste it back to me

### The window (Michael's time, OUTSIDE quoting hours; the BA asks the sales team to pause first; no quote is saved during it)

**1. Copy the kits to prod** (the VPN must be up). The line first reads your C: drive's free space: **under 5 GB it
STOPs before anything reaches prod** (free some space — your Downloads folder holds earlier window tars — then paste it
again). With enough space its second line is the window line, and the kits go over:
`######## RT14 window copy (step 1) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head 443a7b7 . boot …`

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_copy.ps1"
```
FIRST LINE YOU SHOULD SEE: == C: free: … GB (the window needs 5 GB or more)
IT WILL ASK FOR: nothing (no sudo in this step)
WHEN IT ENDS: ######## DONE - step 1: the kits are in prod /tmp, verified and stamped … → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing ran on prod; paste it back to me (if it says the login was refused, paste the same line again once; if it says DISK, free space first)

**2. Preflight** (read only). On prod it ends `######## PREFLIGHT PASSED`: v1.63.0 on the three doors,
`calculator.js?v=192` and `calculator2.js?v=129` = disk on the three doors, the SPA served = disk (without RT13's text
yet), 47 probes per door (no 404), the 4G factor, weasyprint absent from the venv, npm and node_modules present, the
tag on origin.

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_step.ps1" preflight
```
FIRST LINE YOU SHOULD SEE: ######## RT14 window step 2 preflight (read only) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head 443a7b7 . boot …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - step 2 (preflight) ended with exit 0. → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed (read only); paste it back to me

**3. All BEFORE — fresh, immediately before the deploy.** First, in the browser: open
`https://192.168.0.251/admin/costing-audit` (the address bar starts with `192.168.0.251`) → **All** → Run, and wait
until it finishes. A run from before step 1 does not count: the line STOPs on it. Then:

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_step.ps1" all-before
```
FIRST LINE YOU SHOULD SEE: ######## RT14 window step 3 All before (read only) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head 443a7b7 . boot …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - step 3 (all-before) ended with exit 0. → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed (read only); paste it back to me

On prod it ends `######## DONE (pre): PAGE = CLI`. Its counts are today's state of prod's audit, recorded for the
OUTCOME; the accepted differences read EXPIRED (their review date passed on 30 Nov).

**4. Deploy** (the service restarts once: a few seconds without the app; the SPA build runs first, about a minute).
On prod: the checked backup (size and sha256 read back), no migration, **no dependency warning**, `npm run build`, the
restart, 0 tracebacks since it, weasyprint still absent from the venv, the gate logged False, the audit list re-dated
(`review_by=2027-02-28`), `calculator.js?v=193` and `calculator2.js?v=129` on disk, the SPA rebuilt under a new name
with RT13's text, then 127.0.0.1, LAN and Cloudflare each `{"version":"v1.64.0","environment":"prod"}`, no TEST
banner, both scripts = the release's bytes, the SPA bundle = the one built, 47 probes; it ends `######## DEPLOYED`.

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_step.ps1" deploy
```
FIRST LINE YOU SHOULD SEE: ######## RT14 window step 4 deploy . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head 443a7b7 . boot …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - step 4 (deploy) ended with exit 0. → copy the whole window and paste it back to me
IF YOU SEE "STOP": run nothing else (not even this line again) until I answer; paste it back to me

**5. All AFTER.** First, in the browser: `https://192.168.0.251/admin/costing-audit` (the address bar starts with
`192.168.0.251`) → **All** → Run **again**, after step 4 ended, and wait until it finishes. A run from before the
deploy's restart does not count: the line STOPs on it. Then:

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_step.ps1" all-after
```
FIRST LINE YOU SHOULD SEE: ######## RT14 window step 5 All after (read only) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - step 5 (all-after) ended with exit 0. → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed (read only); paste it back to me

On prod it ends `######## DONE (post): PAGE = CLI, and the All after = the All before`: every cell as in step 3, the
EXPIRED ones now ACCEPTED (the re-dating only), none EXPIRED.

**6. Doors** (RT2's rear-door report, read only). On prod: `SUMMARY: 14 OK`.

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_step.ps1" doors
```
FIRST LINE YOU SHOULD SEE: ######## RT14 window step 6 doors (read only) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - step 6 (doors) ended with exit 0. → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed (read only); paste it back to me

**7. The view-only acceptance — in the browser, nothing to paste, NOTHING SAVED** (ratified default 5). Log in as a
user with the role `full` (Nadie's role). Close every MES and calculator tab opened before the deploy. Every address
below starts with `mes.icecoldgrp.online` in the address bar (Cloudflare's door, not the LAN address); press Ctrl+F5
once each page loads.

Do not click Accept, Update, Save or Apply.

- **A results page still says SAP:** open `https://mes.icecoldgrp.online/mes-app/costings`, and on any body costing's
  row click **View**. Where a "Generate Quote" button would be, the page says **"Official quotes are issued from
  SAP."**
- **The new menu item:** open `https://mes.icecoldgrp.online/mes/calculator` and choose any body in **Body Type**; wait
  for its material lines. Right-click any material line: the menu shows **"Edit quantity for this quote"** directly
  under **"Edit price for this quote"**. Open the menu only — press Esc to close it; do not click the item.
- **A saved costing without a changed quantity is unchanged:** back on the costings list, click any saved costing's
  row. Its lines show no red `*` and no "qty set for this quote" note, and its total is the one on the list.

Then tell the CA what you saw (a screenshot of each is fine). Nothing is saved; step 8 proves it.

**8. Verify** (read only), after the acceptance: everything as at the deploy, plus
`PASS QUOTES_UNCHANGED_SINCE_DEPLOY` (no quote was saved; if one was, the rows are named by id) and 0 tracebacks
since the restart (the pages of step 7 included). On prod it ends `######## VERIFY: 0 check(s) failed`.

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_step.ps1" verify
```
FIRST LINE YOU SHOULD SEE: ######## RT14 window step 8 verify (read only) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - step 8 (verify) ended with exit 0. → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed (read only); paste it back to me

**9. Fetch** the window's records to your Downloads folder (one tar).

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_fetch.ps1"
```
FIRST LINE YOU SHOULD SEE: ######## RT14 window fetch (step 9) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head …
IT WILL ASK FOR: nothing (no sudo in this step)
WHEN IT ENDS: ######## DONE - step 9: … (the tar's full path in your Downloads folder) → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed; paste it back to me

### The close (only on the CA's word, after the fetch)

**10. Remove the window's kits from prod `/tmp`** by exact name (the list is in `rt14_vm.sh`: the three kits, their
tars, the window start mark), then read every name back. Not touched: `/tmp/icb-rollback-<ts>.txt`, which the repo's
own `icb-deploy.sh` writes on every deploy (its rollback anchor).

📋 PASTE INTO: PowerShell (your laptop)
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt14-stage\window\run_window_cleanup.ps1"
```
FIRST LINE YOU SHOULD SEE: ######## RT14 window close (step 10): prod /tmp cleanup . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - step 10: prod /tmp: every RT14 window name removed and read back absent … → copy the whole window and paste it back to me
IF YOU SEE "STOP": some names may already be gone; paste it back to me

## If a step STOPs

- **Steps 1–3:** nothing has changed on prod. The CA reads the STOP line and answers; the window can move.
- **Step 3 `STOP [PAGE]`** (the page's newest All started before step 1): click All, wait for it to finish, paste
  step 3 again.
- **Step 4 (deploy) STOPs before `8. deploy`:** nothing has moved (the backup may exist: it stays). After `8. deploy`
  started, the code may have moved: run the same step-4 line again **only on the CA's word** — it says `RESUME` and
  re-runs the deploy script's idempotent steps (the SPA build among them), then every check.
- **`STOP [DRYRUN]` or `STOP [DEPLOY]` naming a dependency warning:** this release changes no manifest; nothing is
  installed. Run nothing else; the CA reports it.
- **`STOP [SPA_REBUILT]`** (the bundle name did not change after `DEPLOYED`): the build did not run; the code has
  moved. The same step-4 line again, on the CA's word: the RESUME path rebuilds it.
- **A STOP on a Cloudflare check after the checks passed on 127.0.0.1 and LAN** (`VERSION_CF`, `calculator.js_CF`,
  `calculator2.js_CF`): the edge still serves the old answer. A `calculator*.js_CF` STOP would mean someone fetched the
  new `?v=` through Cloudflare before the deploy: Michael purges the Cloudflare cache, then step 8 (verify) re-checks.
  (`SPA_CF` cannot go stale: the rebuilt bundle has a new name.)
- **Step 5 `STOP [PAGE]`** (the page's newest All started before the deploy's restart): click All again, wait, paste
  step 5 again. **`STOP [ORDER]`**: step 5 was pasted before step 4 ended. **`STOP [BEFORE_AFTER]`**: a cell moved
  between step 3 and step 5 (named on the screen) — someone changed data during the window, or the release moved a
  price; read only, the CA decides with the BA.
- **Steps 6–9:** read only; the CA decides. A `QUOTES_UNCHANGED_SINCE_DEPLOY` FAIL in step 8 comes with the rows named
  by id: the CA reports them to the BA; nothing is deleted in the window.

## Rollback (decided before the run)

- **The code:** back to `443a7b7`: `sudo -u icb git -C /opt/icb-platform reset --hard 443a7b7`, then the SPA (this
  range changed `frontend/`): `sudo -u icb bash -lc 'cd /opt/icb-platform/frontend && npm run build'`, then
  `sudo systemctl restart icb-backend`; then `/health/version` = v1.63.0 on the three doors. No migration, no data
  moved, nothing installed: nothing else to undo. A browser that loaded `?v=193` gets `?v=192` again from the old
  template, and the old SPA bundle name from the rebuilt `dist/index.html`. The audit's accepted cells read EXPIRED
  again (the old list's review date). No quote is saved in the window, so none carries a set quantity if the
  rollback is made in it.
- **The full restore** (only if the above fails): `icb_platform_pre-v1.64.0_<ts>.dump` (pg_dump -Fc, written and
  checked by step 4).

## Simulation

| sim | how | result |
|---|---|---|
| the release kit and the All kit, 28 scenarios | WSL: `ops/prod-release-v1.64.0/sim/run_all.sh` (the real `mkstage_window.sh` + `mkstage.sh`, the real `deploy/prod/icb-deploy.sh`, `rt2_all.sh` and `rt2_all_gate.py`; stub doors that answer for the RUNNING code, a Cloudflare edge that keeps the first bytes per URL, a sticky `/tmp` under `fs.protected_regular=2` with the kits owned by the ssh user, prod's chained tracebacks, audit cells shaped as prod's 18 Nov table that read EXPIRED under the old list and ACCEPTED under the new, a slow `tee`) | `sim/RESULTS.md` |
| every paste block above | Windows PowerShell 5.1: `ops/prod-release-v1.64.0/sim/ps51/run_blocks.ps1` — reads THIS runbook's blocks and pastes each into a new PowerShell 5.1 window against a fake prod in WSL (native ssh/scp stand-ins, so the quoting is PowerShell 5.1's own); block A against a scratch clone with a stand-in npm; block C against a stand-in for :8000 that serves Michael's clone's files | `sim/RESULTS.md` |

## OUTCOME

**11 Dec 2026, 06:11–06:42 SAST: prod = v1.64.0 `a0fac11` (tag `v1.64.0` `8a08976`), alembic 0053.** Every release
check passed on 127.0.0.1, then LAN, then Cloudflare, and no step stopped. **The costing audit changed in exactly the
one way RT14_RULING_1 allows:** of 2 936 cells, 2 802 are the same and 134 are renewed. A renewed cell was EXPIRED
before and is ACCEPTED after, on the same accepted entry, with `review_by 2026-11-30 → 2027-02-28` and every other
field unchanged. 0 cells moved and 0 read EXPIRED after. PAGE = CLI on 2 702 / 2 702 both times. **No quote was saved
during the window** (106 saved costings, unchanged). Evidence: `docs/audit/rt14_2026-12/prod/window_20261211/`. It
holds the kits' out folders without the HTML and JSON reports, plus every `run.log`, added with `-f` because the repo
ignores `*.log`. The window tar is `Downloads\rt14-window-back-20261211-064050.tar`, sha256 `812f3d3dbe9d…`,
12 656 640 B.

**Before the window:**
- **The merge (RT14_RULING_1: GO, Q1 ratified):** #239 was the only PR merged after the ruling. It is squash
  **`a0fac11`** (11 Dec 03:34:51 UTC), parent `e53aef8` (#237). Its tree `328f8d18…` is the tested head `829d05e`'s
  tree, on the same parent. So CI's 7 / 7 on `829d05e` covers exactly these bytes: build & test on ubuntu-24.04 and
  windows-latest, and the costing audit × 5. RT13 Phase 2 is not in the range: `443a7b7..a0fac11` holds #236, #238,
  #237 and #239 (108 files: no migration, no dependency manifest, one `frontend/` file).
- **Tag:** `v1.64.0` = tag object `8a08976`, local = origin, peeling to `a0fac11`.
- **:8000:** Michael's clone was fast-forwarded `e53aef8 → a0fac11`. None of its 186 local entries is a file the merge
  brings, and they are byte-identical before and after (`389f7a4a`). Michael ran blocks A–C before 05:45. My read-back
  of block C at 05:44:58: `DONE`, v1.64.0; both calculator scripts and the SPA bundle `index-IMy2Lt6K.js`
  (`63d8fad0acad…`, with RT13's text) = his clone. Prod's bundle rebuilt at step 4 has the same name and the same
  bytes.
- **Kits:** staged from `a0fac11` by `mkstage_window.sh` (release `c90965cc`, all `8e479d5c`, doors `b904fabf`, vm
  `985e6550`).
- **The sims on the squash commit:** WSL 28 / 28 (kit `v1.64.0` = `a0fac11`) and PowerShell 5.1 36 / 36. The 5.1 run
  first stopped in its own setup, before any block, because it was given the tag name as its kit (queued finding 1).
  Re-run with the commit, it passed. Michael's clone was byte-identical after both.
- **The window's time:** Michael named it at 05:45 on 11 Dec ("now"), before quoting hours, with no users on the
  system.
- **C: (RT14_RETURN_1, Surprise 2):** with Michael's yes, the WSL disk file was trimmed and compacted on 10 Dec
  (8.39 → 7.23 → 4.34 GB; C: 2.2 → 6.63 → 9.51 GB free). Step 1 read 30.4 GB free.

| # | step (time) | result |
|---|---|---|
| 1 | copy (06:11:32) | 3 kits (sha256 = the staged tars) verified and stamped; window mark 06:11:34. Prod head `443a7b7`, boot `2026-11-17 06:46:19` (no reboot since RT12) |
| 2 | preflight (06:12:35) | **PASSED**: 0053, `443a7b7`, no tracked modifications, autologin empty, `ICB_ENVIRONMENT=prod`, the factor exactly `1.3170731707317074`; `calculator.js?v=192` `9d2eb371…` and `calculator2.js?v=129` `bb218b79…` = disk on the three doors; the SPA `index-I5Myzg-I.js` `b53fac84…` = disk × 3, without RT13's text; v1.63.0 × 3; 47 / 47 × 3, no new route; 0 tracebacks; weasyprint absent; npm and node_modules present; the tag on origin (`8a08976`); **106 saved costings** (`9c506e27…`) |
| 3 | All before (06:14:52) | page **#55** (started 06:14:21, after the copy) = CLI **2 702 / 2 702**. Every pack = RT12's 18 Nov counts, with ACCEPTED read **EXPIRED** (table below) |
| 4 | deploy (06:17:05; on prod 06:17:11–06:18:30) | **DEPLOYED `443a7b7 → a0fac11`**. Backup `icb_platform_pre-v1.64.0_20261211-061711.dump`, 4 361 245 B, sha256 `2e2e8d3b…`, checked and read back. No migration. **No dependency warning** in the dry run or the deploy; no pip run; weasyprint absent. `npm run build`: `index-I5Myzg-I.js → index-IMy2Lt6K.js` (`63d8fad0…`, RT13's text × 1). Restart 06:17:44 (pid 160580 → 177102): 4 workers, 0 bootstrap failed, **0 tracebacks since** (0 in the 14 days before). **The gate logged False.** The audit list: 7 entries, `review_by=2027-02-28`, pair = the deployed snapshot. Disk: `?v=193` `73751fbe…`, `?v=129` `bb218b79…` (unchanged). Then **127.0.0.1 → LAN → Cloudflare**: `{"version":"v1.64.0","environment":"prod"}`, no TEST banner, both scripts = the release's bytes, the SPA = the one built, **47 / 47**. The factor, the golden month 2026-09 and the 106 saved costings were unchanged. The fetch printed `! [rejected] v1.47.1` (prod's own tag, left alone; queued finding 2) |
| 5 | All after (06:21:20) | page **#56** (started 06:20:17, after the restart at 06:17:44, which the line names) = CLI **2 702 / 2 702**. The gate (`rt2_all_gate.py`): **2 936 / 2 936 cells, the same 2 802, renewed 134, moved 0, EXPIRED after 0** |
| 6 | doors (06:25:31) | **SUMMARY: 14 OK; no exceptions** |
| 7 | view-only acceptance (browser, ≈06:26–06:38) | As Nadie (role `full`) on `https://mes.icecoldgrp.online`, with v1.64.0 in the sidebar. The results page of N10030/12/2026 REV 0 (record 144, MEAT HANGER SMALL-MEDIUM) says **"Official quotes are issued from SAP."** where Generate Quote was (its ✓ Accepted / ✗ Declined pair = the pending buttons). In the calculator, right-clicking SB 51111 DOOR SET shows **"Edit quantity for this quote"** directly under "Edit price for this quote"; the menu was opened only and closed with Esc. Record 144's costing view shows no red `*` and no "qty set for this quote" note; its selling price R195 673,18 = the results page; Pending. Nothing was clicked or saved |
| 8 | verify (06:39:06) | **0 checks failed**, and the closing `######## VERIFY: 0 check(s) failed` line reached the screen this time. v1.64.0 / prod, both scripts, the SPA, 47 / 47 on the three doors; **0 tracebacks since the restart** (step 7's pages included); weasyprint absent; the gate False; **`QUOTES_UNCHANGED_SINCE_DEPLOY = 106 9c506e27…`** |
| 9 | fetch (06:40:50) | the tar above (6 out folders); the prod copy removed. Read back on the laptop: size, sha256, 6 folders, each `run.log` ending with its `########` line |
| 10 | close (06:42:08) | prod `/tmp`, removed by exact name and read back absent on a second connection: `icb-release-v1.64.0{,.tar}`, `icb-rt2-all{,.tar}`, `icb-rt2-doors{,.tar}`, `icb-rt14-window.started`; the helper `icb-rt14-vm.sh` removed itself. Left as ruled: `/tmp/icb-rollback-20261211-061717.txt` (the deploy tool's own anchor) |

**Prod's audit on 11 Dec 2026, before → after the deploy.** Only the EXPIRED → ACCEPTED column changed:

| pack | FLAG | EXPIRED → ACCEPTED | PASS | SKIP | UNVERIFIABLE |
|---|---|---|---|---|---|
| chillers | 0 | 0 | 590 | 126 | — |
| freezers | **16** | **64** | 493 | 117 | — |
| icecream | 0 | **40** | 416 | 116 | 40 |
| explosive | 0 | **3** | 528 | 117 | 36 |
| **All (2 702)** | **16** | **107** | 2 027 | 476 | 76 |
| smoke (234) | **3** | **27** | 159 | 45 | — |

**The one allowed change, re-proved from the committed reports:**
- In each pack's CSV, every column except `status` and `reason` is identical before and after, for all 2 936 cells.
- 2 802 rows are byte-identical.
- The other 134 go from `EXPIRED` / "accepted entry N review_by 2026-11-30 has passed" to `ACCEPTED` / empty, under
  entries 0, 1, 2, 3, 4 and 6.

**The All after's five CSV reports are byte-identical to RT12's of 18 Nov** (sha256 smoke `e201dfa3…`, chillers
`62503edc…`, freezers `98ee10da…`, icecream `3a26c481…`, explosive `91e16ca2…`). Prod's audit is back exactly where it
stood on 18 Nov. The 134 cells read EXPIRED from 1 Dec until this deploy's restart (11 Dec 06:17:44).

**RT12's queued fixes, on prod:**
- **The page run after the restart:** step 5 named "this deploy's restart: 06:17:44" and took page run #56 (06:20:17).
  A run from before it STOPs (sims `allearly`, `allorder`).
- **The last line:** every step's `########` line reached the screen, and every `run.log` ends with it.
- **The acceptance as behaviour:** step 7 named what a `full` user sees, not record numbers; Michael picked the
  records.

**Queued for the BA (found in this window, not fixed here):**
1. **Once the tag exists, the 5.1 sim takes a branch or a commit as its kit, not the tag name.** `fakeprod.sh`
   fetches `$KIT` and pushes `FETCH_HEAD` as the branch `sim-kit`. Given `v1.64.0`, `FETCH_HEAD` is the annotated tag
   object, which a branch cannot hold ("SIM STOP: the fake prod did not come up", before any block). The WSL runner
   resolves `$KIT^{commit}` first. Fix for the next kit: fetch the resolved commit.
2. **Prod's clone holds a stale local tag `v1.47.1`.** Every deploy's fetch since RT2 prints `! [rejected] v1.47.1 ->
   v1.47.1 (would clobber existing tag)` (RT2, RT3, RT5, RT7, RT12, RT14). Origin's `v1.47.1` is tag `6ddf776` →
   `b75e5c4`. It is harmless, because the kit checks `v1.64.0` by object. Tidying it (delete prod's local tag, fetch
   again) is an ops decision, not taken here.
3. **The service restarted on 10 Dec 06:20:23 without a deploy.** The previous deploy was 18 Nov, and prod's boot is
   still 17 Nov 06:46:19, so this was a service restart, not a reboot. For the queued 06:02-restart item.
4. **Accepted entry 5 (FREEZER MEDIUM ROOF, `roof_floor_eps`, E-02) is spent.** All of its listed cells read PASS
   before and after, with Excel and MES within cents of each other. The 134 renewed cells rest on entries 0–4 and 6.
   For the data-check lane with Burt: retire entry 5, or say why it stays.
5. **Two body drafts were saved on prod after 18 Nov:** CHILLER 2.3 METER (30 Nov 09:44) and MEAT HANGER LARGE
   (23 Nov 07:50). This is UAT, and both still open with their rear door (step 6: OK). For the same lane.
6. **Build notices** in `npm run build` (information): the Browserslist data is 7 months old; npm 12 is available; the
   main chunk is over 500 kB.
