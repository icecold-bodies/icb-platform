#!/bin/bash
# RT15 prod read sims — the throw-away prod, shared by run_sim.sh (WSL scenarios) and ps51/ (the paste block from
# Windows PowerShell 5.1). SOURCED, as root in WSL, with SIM = an empty folder under /root (removed by the caller).
#
# fp_prod   the fake prod: /opt/icb-platform at v1.64.0 (a depth-1 fetch of the tag from Michael's clone: a READ —
#           nothing is written there), a venv python stand-in that runs the REAL rt15_plywood.py on a fake psycopg
#           (sim/fakepy) over the fixture rows in $SIMSTATE/fixture.json, the env file, a psql stand-in, sudo
# fp_run    one command line run as prod would: private mount + UTS namespaces (hostname from $SIMSTATE/hostname),
#           /opt, /etc and /tmp bind-mounted from $SIM — nothing outside $SIM is touched
REPO_WIN=${REPO_WIN:-/mnt/c/Users/micge/Documents/icb-platform}
SIMKIT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

fp_prod() {
  export SIMSTATE=$SIM/state
  mkdir -p "$SIM"/{bin,opt/icb-platform,tmp,state,fakepy} || return 1
  # prod's /tmp: root-owned, world-writable, sticky — with the kernel's fs.protected_regular=2 (WSL2 = prod), root
  # may not O_CREAT-open a file another user owns there (RT10_RULING_3: the 23 Oct "tee: Permission denied")
  chmod 1777 "$SIM/tmp" || return 1
  cp -a "$SIMKIT/fakepy/." "$SIM/fakepy/" || return 1
  ( cd "$SIM/opt/icb-platform" && git init -q && git -c protocol.file.allow=always fetch -q --depth 1 "file://$REPO_WIN" refs/tags/v1.64.0 \
      && git -c advice.detachedHead=false checkout -q --detach 'FETCH_HEAD^{commit}' ) || { echo "SIM: could not fetch v1.64.0"; return 1; }
  git -C "$SIM/opt/icb-platform" rev-parse HEAD > "$SIMSTATE/head"
  mkdir -p "$SIM/opt/icb-platform/.venv/bin" "$SIM/opt/icb-platform/backend"
  cat > "$SIM/opt/icb-platform/.venv/bin/python" <<'EOF'
#!/bin/bash
# the deployed venv's python, as the read calls it: rt15_plywood.py runs for REAL on the fake psycopg; the deployed
# exporter (rt15_snapshot.py) is stood in for: it must have the app's environment and a read-only session, as the real
# one does, and its own code is proven against a real database (backend/tests/test_ops_rt15.py). Anything else fails.
for a in "$@"; do case "$a" in
  */rt15_snapshot.py)
    [ -f "$SIMSTATE/snap_fail" ] && { echo "Traceback (most recent call last):"; echo "RuntimeError: snapshot would carry personal-looking column(s) (sim), refusing to export"; exit 1; }
    [ -n "${DATABASE_URL:-}" ] && [ -n "${SESSION_SECRET:-}" ] || { echo "pydantic: DATABASE_URL / SESSION_SECRET missing"; exit 1; }
    case "${PGOPTIONS:-}" in *default_transaction_read_only=on*) ;; *) echo "not read only"; exit 1 ;; esac
    [ "$PWD" = /opt/icb-platform/backend ] && [ "${PYTHONPATH:-}" = /opt/icb-platform/backend ] || { echo "wrong folder $PWD"; exit 1; }
    for out in "$@"; do :; done
    echo '{"trailer_ids": [12], "tables": {}}' > "$out"; echo "[snapshot] all.json: trailer_types 15"; exit 0 ;;
  */rt15_plywood.py)
    [ -f "$SIMSTATE/py_fail" ] && { echo "Traceback (most recent call last):"; echo "psycopg.OperationalError: (sim) connection refused"; exit 1; }
    [ "$1" = -I ] || { echo "python stub: rt15_plywood.py must run with -I"; exit 4; }
    shift
    exec python3 -c 'import runpy, sys; sys.path.insert(0, sys.argv[1]); sys.argv = sys.argv[2:]; runpy.run_path(sys.argv[0], run_name="__main__")' \
      "$SIMFAKEPY" "$@" ;;
esac; done
echo "python stub: unknown call: $*"; exit 4
EOF
  chmod +x "$SIM/opt/icb-platform/.venv/bin/python"
  cp -a /etc "$SIM/etc" 2>/dev/null; mkdir -p "$SIM/etc/icb"
  # prod's sudo user, so the kit's chown of the report is real (the fake /etc is the one bind-mounted in fp_run)
  grep -q '^mickeyger:' "$SIM/etc/passwd" || echo 'mickeyger:x:1500:1500::/nonexistent:/usr/sbin/nologin' >> "$SIM/etc/passwd"
  grep -q '^mickeyger:' "$SIM/etc/group" || echo 'mickeyger:x:1500:' >> "$SIM/etc/group"
  printf '%s\n' 'DATABASE_URL=postgresql+psycopg://icb_app:sim-not-real@127.0.0.1:5432/icb_platform' \
    'SESSION_SECRET=sim-not-real' 'MES_DEMO_AUTOLOGIN_USER=' 'ICB_ENVIRONMENT=prod' > "$SIM/etc/icb/backend.env"
  chmod 600 "$SIM/etc/icb/backend.env"
  echo icb-mes-prod > "$SIMSTATE/hostname"; echo icb_platform > "$SIMSTATE/dbname"; echo 0053 > "$SIMSTATE/alembic"
  cp "$SIMKIT/fixture.json" "$SIMSTATE/fixture.json"
  cat > "$SIM/bin/psql" <<'EOF'
#!/bin/bash
# Answers exactly the read-only SQL the check sends; anything else is a loud failure.
S=$SIMSTATE; sql=
while [ $# -gt 0 ]; do case "$1" in -c|-[A-Za-z]*c) sql=$2 ;; esac; shift; done
case "${PGOPTIONS:-}" in *default_transaction_read_only=on*) ro=on ;; *) ro=off ;; esac
[ -f "$S/not_read_only" ] && ro=off
case "$sql" in
  *current_database*) cat "$S/dbname" ;;
  *transaction_read_only*) echo "$ro" ;;
  *alembic_version*) [ "$ro" = on ] || { echo "psql stub: NOT a read-only session"; exit 3; }; cat "$S/alembic" ;;
  *) echo "psql stub: unknown SQL: $sql"; exit 3 ;;
esac
EOF
  cat > "$SIM/bin/sudo" <<'EOF'
#!/bin/bash
while [ $# -gt 0 ]; do case "$1" in -u) shift 2;; -n|-E|-H) shift;; -*) shift;; *) break;; esac; done
export SUDO_USER=mickeyger          # as prod's sudo sets it: the user who typed the password
[ -f "$SIMSTATE/sudo_refuses" ] && { echo "sudo: 3 incorrect password attempts" >&2; exit 1; }
exec "$@"
EOF
  chmod +x "$SIM/bin/"*
  printf 'SIM=%s\nSIMSTATE=%s\n' "$SIM" "$SIMSTATE" > "$SIM/fp.env"
}

# fp_data  the apply kit's prod: fp_prod, with psql / pg_dump / pg_restore / the venv python handed to the REAL Windows ones
#           on the local prod mirror (icb_prodmirror, loaded and given saved quotes by changelist/prove.py ... seed). The
#           tool, the deployed app (v1.64.0) and the database are real; only the NAME icb_platform stands for the mirror.
#           The stand-ins are the files in winbin/; files cross by copy ($SIM_WIN/x): a Windows program cannot open root's
#           files in WSL. Needs SIM_DB_PW (the local dev role's password) in the environment.
fp_data() {
  fp_prod || return 1
  SIM_WIN=/mnt/c/Users/micge/AppData/Local/Temp/rt15/datasim-$(basename "$SIM")
  mkdir -p "$SIM_WIN/x" "$SIM_WIN/repo" "$SIM/var/backups" || return 1
  git -C "$SIM/opt/icb-platform" archive HEAD backend | tar -x -C "$SIM_WIN/repo" || return 1
  sed -i "s#sim-not-real@#${SIM_DB_PW:?the local dev role password}@#" "$SIM/etc/icb/backend.env"
  cp "$SIMKIT/win_tool.py" "$SIM_WIN/win_tool.py" || return 1
  cp "$SIMKIT"/winbin/{rt15_win,psql,pg_dump,pg_restore} "$SIM/bin/" || return 1
  cp "$SIMKIT/winbin/python" "$SIM/opt/icb-platform/.venv/bin/python" || return 1
  chmod +x "$SIM/bin/"* "$SIM/opt/icb-platform/.venv/bin/python"
  SIMBIN=$SIM/bin; export SIM_WIN SIMBIN
  printf 'SIM=%s\nSIMSTATE=%s\nexport SIM_WIN=%s SIMBIN=%s\n' "$SIM" "$SIMSTATE" "$SIM_WIN" "$SIMBIN" > "$SIM/fp.env"
}

fp_run() { # $1 = one command line, run as prod runs it
  FP_CMD=$1 FP_SIM=$SIM SIMSTATE=$SIMSTATE SIMFAKEPY=$SIM/fakepy unshare -m -u bash -c '
    hostname "$(cat "$SIMSTATE/hostname")" &&
    mount --bind "$FP_SIM/opt" /opt && mount --bind "$FP_SIM/etc" /etc && mount --bind "$FP_SIM/tmp" /tmp &&
    { [ ! -d "$FP_SIM/var/backups" ] || mount --bind "$FP_SIM/var/backups" /var/backups; } &&
    export PATH="$FP_SIM/bin:$PATH" && cd /tmp && bash -c "$FP_CMD"'
}
