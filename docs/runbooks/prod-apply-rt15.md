# RT15 — the FINN / Birch plywood changeover on prod

**What it does:** writes the change list Burt signed (`docs/audit/rt15_2026-12/manifest_finn.yaml`) to prod's price and
template tables, in one transaction. Data only: no code, no migration, no restart, no `?v=`. Saved costings are not
touched; a new quote opens on the FINN floors.

**Tool:** `backend/tools/audit_pricing_corrections.py`. Every entry carries the exact value prod must hold today. One value
that moved, a draft someone saved, or a line the list does not know about: nothing at all is written. The journal puts
every row back byte for byte.

**Kit:** `ops/prod-rt15/rt15_data.sh` (dryrun, apply, revert) and `run_data.ps1` (the laptop line), staged by
`ops/prod-rt15/mkstage_data.sh` from a commit on origin into `C:\Users\micge\Documents\icb-rt15-stage\data`.
A stage made `dryrun-only` refuses apply and revert on prod.

**Proof:** `docs/audit/rt15_2026-12/MIRROR_PROOF.txt` (the manifest on prod's own rows, for three sets of answers),
`ops/prod-rt15/sim/run_data_sim.sh` (this kit on a fake prod with the real database), `sim/ps51/run_data_blocks.ps1` (the
blocks below, pasted into Windows PowerShell 5.1), `backend/tests/test_rt15_finn_tool.py`, `test_ops_rt15_data.py`.

## Before the window (the CA) — done 15 Dec 2026

1. Burt signed on 15 Dec (`RT15_RULING_2`): questions 1, 2 and 3 yes, 4 no (the PF floor choice stays on the meat
   hangers), 5 out (Manni Rigids CB untouched). His answers are in `docs/audit/rt15_2026-12/answers.yaml`;
   `changelist/manifest.py` made `manifest_finn.yaml` from them (sha256 `211ec6bf75eb`) and `changelist/prove.py` proved
   that exact file on the mirror (`MIRROR_PROOF.txt`).
2. The stage in `C:\Users\micge\Documents\icb-rt15-stage\data` is marked `approved: Burt signed 15 Dec 2026 RT15_RULING_2`
   and was rehearsed as staged. Its `STAGED_FROM.txt` names the commit; `STAGE_SHA256SUMS` its three files.

## Step 1 — the dry-run (read only, any time)

It answers one question: is prod still exactly where the list says? Run it when the CA asks, and again at the start of the
window.

📋 PASTE INTO: PowerShell (your laptop)          ← or: Command Prompt
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt15-stage\data\run_data.ps1" dryrun
```
FIRST LINE YOU SHOULD SEE: ######## RT15 FINN plywood: dryrun (read only) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head a0fac11 …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE (dryrun, read only): prod is exactly where the list says. … → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed; paste it back to me

The DONE line must carry these numbers, exactly: **19 to apply, 0 already applied. materials: 22 to apply, 0 already
applied. removed lines: 5 to apply, 0 already applied. draft edits: 2 to apply, 0 already applied.** Other numbers: stop
there and paste the window back to me.

## Step 2 — the window starts (outside quoting hours)

1. The BA has sent the sales pause note. Nobody saves a costing for the next five minutes.
2. Everybody closes **Body Templates > Settings** (`/admin/settings`). That page writes the body's whole settings back when it
   is left: a tab opened before the change would put the old floor buttons back.
3. Anybody with a new costing on screen reloads it afterwards: it was priced with the old floors.

## Step 3 — the apply

About a minute. It backs up first, writes everything or nothing, and checks itself afterwards.

📋 PASTE INTO: PowerShell (your laptop)          ← or: Command Prompt
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt15-stage\data\run_data.ps1" apply
```
FIRST LINE YOU SHOULD SEE: ######## RT15 FINN plywood: apply . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head a0fac11 …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE (apply): THE CHANGE IS ON PROD. … → copy the whole window and paste it back to me
IF YOU SEE "STOP": the line under it says whether prod was changed; do not paste it again, paste the window back to me

The DONE line must read **26 changes on 15 lines (0 bom_override_history rows, 2 draft(s), 22 material(s), 5 line(s)
removed)**, and the line above it **saved costings: all … are byte for byte as before; every pending one replays as before**.

## Step 4 — look at it on prod

Open `https://192.168.0.251/mes-app/` (the address sales use on the LAN), new costing:

| Body | What you should see |
| --- | --- |
| MEAT HANGER LARGE | FLOOR DECK opens on **21MM FINN PLYWOOD**, the other two off. FLOOR has one board, 21MM FINN PLYWOOD at R 487.10 |
| ICECREAM BODY MEDIUM | no plywood buttons under FLOOR; one board, 18MM FINN PLYWOOD at R 402.61 |
| FREEZER MEDIUM | one board, 12MM FINN PLYWOOD at R 306.17 |
| EXPLOSIVE UP TO 2.7 | one board, 12MM FINN PLYWOOD at R 306.17 (it was 9 mm PF at R 358.40) |
| EXPLOSIVE 2.7 TO 4.8 | rear double doors on 4MM PF PLYWOOD at R 68.79 (it was 6 mm PF) |

Then open any costing saved before today: the same floor, the same total. Tell me what you saw, body by body.

## Step 5 — the closing read (read only)

The read of 14 December again. Its result rebuilds the audit's snapshot, so the audit compares against today's prod (H3).

📋 PASTE INTO: PowerShell (your laptop)          ← or: Command Prompt
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt15-stage\discovery\run_discovery.ps1"
```
FIRST LINE YOU SHOULD SEE: ######## RT15 prod read (read only) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head a0fac11 …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - read only. Result: … → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed; paste it back to me

## Only if the BA says so — the revert

Puts every row back as it was before step 3. It refuses if somebody changed one of those rows since.

📋 PASTE INTO: PowerShell (your laptop)          ← or: Command Prompt
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt15-stage\data\run_data.ps1" revert
```
FIRST LINE YOU SHOULD SEE: ######## RT15 FINN plywood: revert . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head a0fac11 …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE (revert): the change is undone; every value is as it was before the apply → copy the whole window and paste it back to me
IF YOU SEE "STOP": the line under it says whether prod was changed; do not paste it again, paste the window back to me

## What stays on prod

`/var/backups/icb-rt15-2026-12/` (root only): the backup taken before the write (`before_apply_*.dump`, checked), the
journal (`pricing_corrections_journal_prod_*.json`) and its provenance note (manifest, tool and backup sha256, the stage's
commit, who approved). `/tmp` holds nothing afterwards; the line reads that back.

## OUTCOME

(to be written after the window)
