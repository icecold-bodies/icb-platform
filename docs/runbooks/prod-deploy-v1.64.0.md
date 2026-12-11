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
