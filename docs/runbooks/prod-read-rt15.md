# RT15 §3.0 — the read-only prod read for the FINN / Birch plywood change list

**What it answers:** what prod holds today for every plywood line on the 14 bodies. The committed snapshot is October's
and prices were edited by hand on 18 Nov, so the change list Burt signs is built from this read, never the snapshot.

It brings back, read only:
- `all.json`: the 15-body pricing snapshot, by the deployed exporter (the same shape as CI's). The local prod mirror is
  loaded with it, and the per-body cost impact is computed on it by the real engine;
- `rt15_prod.json`: every plywood and kick-plate material in the catalogue and every body that uses it; what else points
  at them (counts only); the 14 bodies' floor radio choices; the price changes since 1 Oct (when and what, not who);
  the live costings on the 14 bodies by **quote number** only, with their frozen plywood lines.

No names (G4): no customer, contact, rep, user, note or free-hand text is read into either file. `rt15_plywood.py`
checks its own finished file against an allow-list and refuses to write it otherwise. Every database session is
read-only. No service is touched. The kit removes itself, and the line reads back that prod `/tmp` holds nothing of it.

Kit: `ops/prod-rt15/`, staged by `bash ops/prod-rt15/mkstage_discovery.sh C:/Users/micge/Documents/icb-rt15-stage/discovery
<commit>` from a commit that is on origin. Tests: `backend/tests/test_ops_rt15.py`. Sims: `ops/prod-rt15/sim/` (WSL
scenarios, and the Windows PowerShell 5.1 run of the block below).

## The one step

Run it at any time: it reads only. VPN on if you are off the LAN.

**1 — the read**

📋 PASTE INTO: PowerShell (your laptop)          ← or: Command Prompt
```
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\micge\Documents\icb-rt15-stage\discovery\run_discovery.ps1"
```
FIRST LINE YOU SHOULD SEE: ######## RT15 prod read (read only) . machine LAPTOP-DGJ0U6RQ -> icb-mes-prod . head a0fac11 …
IT WILL ASK FOR: the VM password (sudo); nothing shows while you type
WHEN IT ENDS: ######## DONE - read only. Result: … → copy the whole window and paste it back to me
IF YOU SEE "STOP": nothing was changed; paste it back to me
