#!/bin/bash
# RT14 sims — the throw-away prod, shared by run_sim.sh (the release kit's scenarios and the All kit's) and
# ps51/fakeprod_up.sh (the window lines from Windows PowerShell 5.1). SOURCED, as root in WSL, with:
#     SIM   an empty folder under /root (removed by the caller)      KIT   the kit branch      REPO  the Windows repo
#
# fp_origin   the sim origin: backport/v1.39-base + the kit branch, tags v1.63.0 and an annotated v1.64.0 on its head
#             (built once per kit commit under /root/rt14sim-cache/<sha>, then copied: the clone off /mnt/c is slow).
#             After the release (the real annotated v1.64.0 exists in REPO) the target is the real tag's commit and the
#             kit branch rides beside the base as refs/heads/sim-kit (RT9's post-release mode: the sim never re-tags).
# fp_stage    the REAL ops/prod-release-v1.64.0/mkstage_window.sh -> $SIM/stageout/window
# fp_prod     the fake prod at v1.63.0 (443a7b7): repo, venv / dist / node_modules stubs, env file, a database at 0053
#             with the 4G factor and 72 saved costings (each with its own row digest), a running service that logged
#             the letterhead gate False at its start (v1.63.0 has #230) and whose journal holds OLD tracebacks (19
#             Oct's kind: a CHAINED anyio.WouldBlock -> anyio.EndOfStream -> starlette.requests.ClientDisconnect —
#             listed with every class, never counted), the stub commands. The audit's CLI writes cells the way the
#             deployed prod list makes them: an accepted cell reads EXPIRED while the list's review_by has passed
#             (v1.63.0's 2026-11-30, today) and ACCEPTED once the deploy brings #238's 2027-02-28 — the one change the
#             All gate allows. prod's /tmp: sticky 1777 under fs.protected_regular=2 (WSL2 = prod); the ssh user
#             mickeyger (uid 1500) in the fake /etc/passwd, so the kits run as prod runs them (RT10's lesson, 23 Oct).
# fp_run      one command line run as prod would: private mount + UTS namespaces (hostname icb-mes-prod) where /opt,
#             /etc, /var/tmp, /var/backups and /tmp are bind-mounted from $SIM — nothing outside $SIM is touched. A
#             line that starts with `sudo ` runs as root (the sudo stub execs the rest); any other line runs as
#             mickeyger (uid 1500, HOME=/tmp), as ssh would run it on prod.
# fp_click_all  Michael clicks Admin -> Costing audit -> All and it finishes: the page's newest All run starts NOW.
G="git -c safe.directory=*"
HOSTNAME_SIM=${HOSTNAME_SIM:-icb-mes-prod}
SIM_UID=1500

fp_origin() {
  local ksha cache w post=0
  ksha=$($G -C "$REPO" rev-parse "$KIT^{commit}") || { echo "SIM: no branch $KIT in $REPO"; return 1; }
  PREV=$($G -C "$REPO" rev-parse "v1.63.0^{commit}") || return 1
  [ "${PREV:0:7}" = 443a7b7 ] || { echo "SIM: v1.63.0 is ${PREV:0:7}, prod runs 443a7b7"; return 1; }
  $G -C "$REPO" rev-parse -q --verify refs/tags/v1.64.0 > /dev/null && post=1
  cache=${RT14SIM_CACHE:-/root/rt14sim-cache}/$ksha
  if [ ! -d "$cache/origin.git" ]; then
    rm -rf "$cache"; mkdir -p "$cache"
    $G clone -q --bare --single-branch --branch backport/v1.39-base "$REPO" "$cache/origin.git" || return 1
    $G -C "$cache/origin.git" fetch -q "$REPO" "+refs/remotes/origin/backport/v1.39-base:refs/heads/backport/v1.39-base" \
      "+refs/tags/v1.63.0:refs/tags/v1.63.0" || return 1
    [ $post = 1 ] && { $G -C "$cache/origin.git" fetch -q "$REPO" "+refs/tags/v1.64.0:refs/tags/v1.64.0" || return 1; }
    w=$cache/work; git clone -q "$cache/origin.git" "$w" || return 1
    git -C "$w" -c advice.detachedHead=false checkout -q -B backport/v1.39-base origin/backport/v1.39-base
    $G -C "$w" fetch -q "$REPO" "$KIT" || return 1
    if [ $post = 1 ]; then
      git -C "$w" push -q origin "FETCH_HEAD:refs/heads/sim-kit" || return 1
    else
      git -C "$w" -c user.email=sim@x -c user.name=sim merge -q --no-edit FETCH_HEAD || return 1
      git -C "$w" push -q origin backport/v1.39-base || return 1
      git -C "$w" -c user.email=sim@x -c user.name=sim tag -a v1.64.0 -m "sim v1.64.0" HEAD && git -C "$w" push -q origin v1.64.0 || return 1
    fi
    rm -rf "$w"
  fi
  cp -a "$cache/origin.git" "$SIM/origin.git" || return 1
  git clone -q "$SIM/origin.git" "$SIM/work" || return 1
  git -C "$SIM/work" fetch -q origin --tags
  if git -C "$SIM/work" rev-parse -q --verify origin/sim-kit > /dev/null; then
    git -C "$SIM/work" -c advice.detachedHead=false checkout -q -B sim-kit origin/sim-kit
    TARGET=$(git -C "$SIM/work" rev-parse "v1.64.0^{commit}")
  else
    git -C "$SIM/work" -c advice.detachedHead=false checkout -q -B backport/v1.39-base origin/backport/v1.39-base
    TARGET=$(git -C "$SIM/work" rev-parse HEAD)
  fi
  KITHEAD=$(git -C "$SIM/work" rev-parse HEAD)
  echo "   prev ${PREV:0:7}  target ${TARGET:0:7}  tag $(git -C "$SIM/work" rev-parse v1.64.0 | cut -c1-12)  kit head ${KITHEAD:0:7}"
}

fp_stage() {
  ( cd "$SIM/work" && bash ops/prod-release-v1.64.0/mkstage_window.sh "$SIM/stageout/window" "$TARGET" ) > "$SIM/stage.log" 2>&1 \
    || { cat "$SIM/stage.log"; echo "SIM: the window did not stage"; return 1; }
  grep -E '^(staged|calculator|spa|deps|audit)' "$SIM/stage.log"
}

fp_prod() {
  export SIMSTATE=$SIM/state
  mkdir -p "$SIM"/{bin,opt,vartmp,varbackups/postgres,tmp,state}
  # prod's /tmp: root-owned, world-writable, sticky — with the kernel's fs.protected_regular=2 (WSL2 = prod), root
  # cannot O_CREAT-open a file there that another user owns (RT10's tee line, 23 Oct). The kits write under their
  # own folders only; this makes the sim fail where they would not.
  chmod 1777 "$SIM/tmp" || return 1
  chmod 777 "$SIM/state" || return 1          # the stubs' state (not sticky: curl appends its log as any user)
  git clone -q "$SIM/origin.git" "$SIM/opt/icb-platform" || return 1
  ( cd "$SIM/opt/icb-platform" || exit 1
    git -c advice.detachedHead=false checkout -q -B backport/v1.39-base "$PREV" && git branch -q -u origin/backport/v1.39-base
    git tag -d v1.64.0 > /dev/null 2>&1      # as the real VM: the tag arrives with the deploy's fetch
    mkdir -p frontend/dist/assets frontend/node_modules .venv/bin
    echo 'console.log("spa v1.63.0")' > frontend/dist/assets/index-I5Myzg-I.js
    echo '<script type="module" src="/mes-app/assets/index-I5Myzg-I.js"></script>' > frontend/dist/index.html
  ) || return 1
  cat > "$SIM/opt/icb-platform/.venv/bin/python" <<'EOF'
#!/bin/bash
# the deployed tools, as the kits call them: the audit list (stdin program), the All packs (sim_audit.py: cells as the
# DEPLOYED prod list makes them), the page-vs-CLI compare (the page's newest All run = $SIMSTATE/page_started), the
# REAL All gate (python3), the door report. Anything else is a loud failure.
S=$SIMSTATE
if [ "${1:-}" = - ]; then
  prog=$(cat)
  case "$prog" in *load_accepted_doc*)
    R=/opt/icb-platform/backend
    grep -q 'def load_accepted_doc' "$R/tools/costing_audit/accepted.py" \
      || { echo "ImportError: cannot import name 'load_accepted_doc' from 'tools.costing_audit.accepted'"; exit 1; }
    L=$R/tests/costing_audit/accepted_differences.prod.yaml
    n=$(grep -c '^- body:' "$L"); pair=$(sed -n 's/^ *snapshot_sha256: *\([0-9a-f]*\).*/\1/p' "$L" | head -n1)
    dates=$(sed -n "s/^  review_by: '\(.*\)'.*/\1/p" "$L" | sort -u | paste -sd, -)
    have=$(tr -d '\r' < "$R/tests/costing_audit/mes_snapshot/all.json" | sha256sum | cut -d' ' -f1)
    [ "$pair" = "$have" ] && same=pair=snapshot || same=pair!=snapshot
    echo "$n $pair $same review_by=$dates"
    exit 0 ;;
  esac
  echo "python stub: unknown stdin program"; exit 4
fi
case "$*" in
  *"import yaml"*) echo 6.0.2 ;;
  # RT12_RULING_1: the kit asks whether weasyprint is in the venv without importing it (find_spec); absent on prod
  # (RT11 parked); the `weasyprint` flag models a venv that gained it
  *'find_spec("weasyprint")'*) [ -f "$S/weasyprint" ] && echo present || echo absent ;;
  --version) echo "Python 3.12.3" ;;
  "-m tools.costing_audit run "*)
    p=; out=; stem=; while [ $# -gt 0 ]; do case "$1" in --pack) p=$2;; --out) out=$2;; --stem) stem=$2;; esac; shift; done
    exec /usr/bin/python3 -I /opt/icb-platform/.venv/sim_audit.py "$p" "$out" "$stem" ;;
  *rt2_all_compare.py*)
    nb=${5:-0}; what=${6:-the last data change}
    [ -s "$S/page_started" ] || { echo "PAGE_EQUALS_CLI: no — no finished 'All' run on the page. Click Admin -> Costing audit -> All first."; exit 2; }
    st=$(cat "$S/page_started"); n=$(cat "$S/page_run_no")
    echo "page run #$n: All, flagged, started $(date -d "@$st" -Is) (sim)"
    if [ "$nb" -gt 0 ] && [ "$st" -lt "$nb" ]; then
      echo "PAGE_EQUALS_CLI: no — the newest page run started before $what ($(date -d "@$nb" -Is)): click All first, then run again"; exit 2
    fi
    echo "PAGE_EQUALS_CLI: yes (2702 of 2702 cells identical) (sim)"; exit 0 ;;
  *rt2_all_gate.py*) exec /usr/bin/python3 -I "$@" ;;
  *rt1_door_report.py*) echo "   (sim) 14 bodies"; echo "SUMMARY: 14 OK" ;;
  *) echo "python stub: unknown call: $*"; exit 4 ;;
esac
EOF
  cat > "$SIM/opt/icb-platform/.venv/sim_audit.py" <<'EOF'
"""The sim's `tools.costing_audit run --pack <p> --env prod`: the cells a pack makes, the way the DEPLOYED prod list
makes them, in prod's own shape on 18 Nov (RT12's OUTCOME table: All 2 702 = FLAG 16, ACCEPTED 107, PASS 2 027, SKIP
476, UNVERIFIABLE 76; smoke 234 = 3 / 27 / 159 / 45). An accepted cell reads EXPIRED while the list's review_by has
passed and ACCEPTED otherwise (compare._mark). The `cellmoved` flag moves one freezers cell by a cent (a tester's edit
mid-window)."""
import json, os, re, sys
from datetime import date
from pathlib import Path

#        FLAG ACCEPTED PASS SKIP UNVERIFIABLE
SHAPE = {"smoke": (3, 27, 159, 45, 0), "chillers": (0, 0, 590, 126, 0), "freezers": (16, 64, 493, 117, 0),
         "icecream": (0, 40, 416, 116, 40), "explosive": (0, 3, 528, 117, 36)}
pack, out, stem = sys.argv[1:4]
L = Path("/opt/icb-platform/backend/tests/costing_audit/accepted_differences.prod.yaml").read_text(encoding="utf-8")
review = sorted(set(re.findall(r"^  review_by: '([0-9-]+)'", L, re.M)))[0]
expired = date.today() > date.fromisoformat(review)
flag, acc, npass, skip, unver = SHAPE[pack]
kinds = ["ACC"] * acc + ["FLAG"] * flag + ["PASS"] * npass + ["SKIP"] * skip + ["UNVERIFIABLE"] * unver
cells = []
for i, k in enumerate(kinds):
    c = {"scenario_id": f"{pack}-{i // 6:03d}", "section_excel": f"S{i % 6}", "section_mes": f"S{i % 6}",
         "sheet": pack, "status": k, "base_status": None, "excel_total": 1000.0 + i, "mes_total": 1000.0 + i,
         "reason": None}
    if k == "ACC":
        c["base_status"] = "FLAG"
        c["mes_total"] = 1000.0 + i + 12.34
        c["accepted"] = {"index": i % 7, "body": pack, "section": f"S{i % 6}", "variant": "*", "kind": "tolerated",
                         "cause": None, "mechanism": "sim", "refs": ["sim"], "reason": "sim", "owner": "Burt",
                         "review_by": review, "pinned": 12.34}
        c["status"] = "EXPIRED" if expired else "ACCEPTED"
        c["reason"] = f"accepted entry {i % 7} review_by {review} has passed" if expired else "sim difference"
    elif k == "FLAG":
        c["mes_total"] = 1000.0 + i + 99.0; c["reason"] = "sim flag"
    elif k == "SKIP":
        c["mes_total"] = None; c["reason"] = "sim skip"
    elif k == "UNVERIFIABLE":
        c["excel_total"] = None; c["reason"] = "sim unverifiable"
    if pack == "freezers" and i == 100 and os.path.exists(os.path.join(os.environ.get("SIMSTATE", "/nonexistent"), "cellmoved")):
        c["mes_total"] = round(c["mes_total"] + 0.01, 2)
    cells.append(c)
Path(out, f"{stem}.json").write_text(json.dumps({"pack": pack, "cells": cells}), encoding="utf-8")
cnt = {}
for c in cells:
    cnt[c["status"]] = cnt.get(c["status"], 0) + 1
Path(out, f"{stem}.md").write_text(f"# {pack}\n- Cells: " + " · ".join(f"{k} {v}" for k, v in sorted(cnt.items())) + "\n",
                                   encoding="utf-8")
sys.exit(1 if (cnt.get("FLAG") or cnt.get("EXPIRED")) else 0)
EOF
  cat > "$SIM/opt/icb-platform/.venv/bin/alembic" <<'EOF'
#!/bin/bash
# v1.64.0 migrates nothing: icb-deploy.sh's RESUME path still runs `alembic upgrade head` (a no-op at head)
case "$1" in
  upgrade) echo "INFO  [alembic] (stub) already at head $(cat "$SIMSTATE/alembic")" ;;
  current) echo "$(cat "$SIMSTATE/alembic") (head)" ;;
esac
EOF
  chmod +x "$SIM/opt/icb-platform/.venv/bin/"*
  cp -a /etc "$SIM/etc" && mkdir -p "$SIM/etc/icb"
  # prod's ssh user, so a kit's uid checks are real (the fake /etc is the one bind-mounted in fp_run)
  grep -q '^mickeyger:' "$SIM/etc/passwd" || echo "mickeyger:x:$SIM_UID:$SIM_UID::/tmp:/bin/bash" >> "$SIM/etc/passwd"
  grep -q '^mickeyger:' "$SIM/etc/group" || echo "mickeyger:x:$SIM_UID:" >> "$SIM/etc/group"
  # prod's env file since RT6: ICB_ENVIRONMENT=prod; MES_DEMO_AUTOLOGIN_USER present and EMPTY; a duplicate key
  printf '%s\n' 'DATABASE_URL=postgresql+psycopg://icb_app:sim-not-real@127.0.0.1:5432/icb_platform' \
    'SESSION_SECRET=sim-not-real' 'SMTP_URL=' 'SMTP_URL=smtp://x' 'MES_DEMO_AUTOLOGIN_USER=' 'ICB_ENVIRONMENT=prod' > "$SIM/etc/icb/backend.env"
  chmod 600 "$SIM/etc/icb/backend.env"
  echo "completed $PREV" > "$SIM/vartmp/icb-deploy-state"
  echo x > "$SIM/varbackups/postgres/icb_platform_20261209-0230.dump.gz"
  echo 0053 > "$SIMSTATE/alembic"; echo 1.3170731707317074 > "$SIMSTATE/factor"; echo icb_platform > "$SIMSTATE/dbname"
  echo "72 0f1e2d3c4b5a69788796a5b4c3d2e1f0" > "$SIMSTATE/quotes"
  echo "$TARGET" > "$SIMSTATE/target"; : > "$SIMSTATE/absent_prev"      # no route is new in v1.64.0
  echo 41877 > "$SIMSTATE/pid"; echo "Wed 2026-11-18 19:55:02 SAST" > "$SIMSTATE/aet"
  echo "$PREV" > "$SIMSTATE/live_code"; echo prod > "$SIMSTATE/live_env"
  echo 60 > "$SIMSTATE/page_run_no"; : > "$SIMSTATE/page_started"
  local now old; now=$(date +%s); old=$(( now - 3 * 86400 ))
  : > "$SIMSTATE/journal"
  # 19 Oct's kind of pre-existing traceback, BEFORE the running service started: a CHAIN of three (RT9's list read the
  # first two as "(exception line not found)"; RT12's names every class) — listed, never counted
  jl() { local ep=$1; shift; printf '%s %s\n' "$ep" "$@" >> "$SIMSTATE/journal"; }
  jl "$old" "Traceback (most recent call last):"
  jl "$old" '  File "/opt/icb-platform/.venv/lib/python3.12/site-packages/anyio/streams/memory.py", line 98, in receive'
  jl "$old" '    return self.receive_nowait()'
  jl "$old" '           ^^^^^^^^^^^^^^^^^^^^^'
  jl "$old" 'anyio.WouldBlock'
  jl "$old" ''
  jl "$old" 'During handling of the above exception, another exception occurred:'
  jl "$old" ''
  jl "$old" "Traceback (most recent call last):"
  jl "$old" '  File "/opt/icb-platform/.venv/lib/python3.12/site-packages/starlette/middleware/base.py", line 159, in call_next'
  jl "$old" '    message = await recv_stream.receive()'
  jl "$old" 'anyio.EndOfStream'
  jl "$old" ''
  jl "$old" 'During handling of the above exception, another exception occurred:'
  jl "$old" ''
  jl "$old" "Traceback (most recent call last):"
  jl "$old" '  File "/opt/icb-platform/.venv/lib/python3.12/site-packages/starlette/middleware/base.py", line 161, in call_next'
  jl "$old" '    raise app_exc'
  jl "$old" 'starlette.requests.ClientDisconnect'
  sleep 2
  awk '{ printf "%d\n", $1 * 1000000 }' /proc/uptime > "$SIMSTATE/mono"
  now=$(date +%s); for i in 1 2 3 4; do echo "$now INFO:     Application startup complete." >> "$SIMSTATE/journal"; done
  # v1.63.0 (RT10 #230) logs the letterhead gate at its start: False (weasyprint absent)
  for i in 1 2 3 4; do echo "$now INFO:     Letterhead quote (Generate Quote) available: False" >> "$SIMSTATE/journal"; done
  # and one UNDER the running v1.63.0, after its start: listed, not counted
  jl "$((now + 1))" "Traceback (most recent call last):"
  jl "$((now + 1))" "starlette.requests.ClientDisconnect"
  sleep 2
  bash "$SIM/work/ops/prod-release-v1.64.0/sim/stubs.sh" "$SIM/bin"
  chmod 666 "$SIMSTATE"/* 2>/dev/null
  printf 'SIM=%s\nSIMSTATE=%s\nHOSTNAME_SIM=%s\n' "$SIM" "$SIMSTATE" "$HOSTNAME_SIM" > "$SIM/fp.env"
}

fp_click_all() { # the page's All: a new run that starts now and finishes (the sim reads only its start)
  sleep 1; date +%s > "$SIMSTATE/page_started"; echo $(( $(cat "$SIMSTATE/page_run_no") + 1 )) > "$SIMSTATE/page_run_no"
  echo "   (click All) page run #$(cat "$SIMSTATE/page_run_no") started $(date -d "@$(cat "$SIMSTATE/page_started")" '+%H:%M:%S')"; sleep 1
}

fp_run() { # $1 = one command line, run as prod runs it (each run 1 s apart: the kits' out folders are per second).
  # `sudo ...` runs as root (the sudo stub execs the rest); anything else runs as mickeyger (uid 1500), as ssh does.
  sleep 1
  local as_root=0; case "$1" in "sudo "*) as_root=1 ;; esac
  FP_CMD=$1 FP_SIM=$SIM FP_HOST=$HOSTNAME_SIM FP_ROOT=$as_root FP_UID=$SIM_UID SIMSTATE=$SIMSTATE unshare -m -u bash -c '
    hostname "$FP_HOST" &&
    mount --bind "$FP_SIM/opt" /opt && mount --bind "$FP_SIM/etc" /etc && mount --bind "$FP_SIM/vartmp" /var/tmp &&
    mount --bind "$FP_SIM/varbackups" /var/backups && mount --bind "$FP_SIM/tmp" /tmp &&
    export PATH="$FP_SIM/bin:$PATH" && cd /tmp &&
    if [ "$FP_ROOT" = 1 ]; then bash -c "$FP_CMD"
    else HOME=/tmp setpriv --reuid="$FP_UID" --regid="$FP_UID" --clear-groups bash -c "$FP_CMD"; fi'
}
fp_root() { fp_run "sudo $1"; }   # a line the sim itself needs as root (an edge fetch, say)
