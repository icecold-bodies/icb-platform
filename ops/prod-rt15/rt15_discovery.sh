#!/usr/bin/env bash
# RT15 §3.0 — what prod holds today, for the FINN plywood change list. READ ONLY. Michael runs ONE line on his laptop
# (run_discovery.ps1): it copies this kit to prod /tmp, runs THIS file by path under sudo over `ssh -t`, fetches the
# result, and reads back that prod /tmp holds nothing of it afterwards. On the VM itself:
#
#     sudo bash /tmp/icb-rt15-discovery/rt15_discovery.sh
#
# Its FIRST output line names the machine, the database (name and host), the git HEAD and the boot time, and it
# refuses unless they are prod's and the kit was stamped after the last boot (ops/lib/icb_where.sh). Then:
#   1. all.json — the 15-body pricing snapshot, by the DEPLOYED exporter (an allow-list: a table outside it, or a
#      personal-looking column, refuses the whole export). It is what the change list is computed from, and what the
#      local prod mirror is loaded with;
#   2. rt15_prod.json — rt15_plywood.py under the deployed venv's python: every plywood material and who uses it, the
#      floor radio choices, the price changes since 1 Oct, the live costings by QUOTE NUMBER only (G4: no names);
#   3. both files in one tar, handed to the sudo user; the SUMMARY line; the DONE line.
# Every database session is read-only (PGOPTIONS default_transaction_read_only=on, asserted by psql and by the python).
# No service is touched; nothing under /opt/icb-platform changes. Never prints a value from the environment file.
#
# When this file ends — DONE or STOP — it removes its own kit (/tmp/icb-rt15-discovery and its .tar, by exact name).
# Deliberately no bare `set -e`: every check is a loud STOP.
set -u
set -o pipefail
BASE=/tmp/icb-rt15-discovery
KIT_DIR=$BASE          # lib/icb_where.sh's reboot guard: KIT_DIR/.staged_at (written by the copy) must post-date the last boot
ICB_LANE=RT15
REPO=/opt/icb-platform
ENVF=/etc/icb/backend.env
PY=$REPO/.venv/bin/python
REPORT=/tmp/icb-rt15-discovery-report.txt
BACK=/tmp/icb-rt15-discovery-back.tar
OUT=$BASE/out

stop() { echo; echo "######## STOP [$1]: $2"; echo "######## read only: nothing was changed on prod. Copy the whole window and paste it back to the CA."; exit 1; }
say()  { echo "== $*"; }

main() {
  local url='' ro alembic rc summary
  if [ -r "$ENVF" ]; then
    # only DATABASE_URL is taken, in a subshell, and it is never printed
    url=$( set -a; . "$ENVF" >/dev/null 2>&1; printf '%s' "${DATABASE_URL:-}" )
    url=${url/postgresql+psycopg:/postgresql:}
  fi
  export PGOPTIONS='-c default_transaction_read_only=on'     # every session below is read-only (libpq reads it)
  # shellcheck disable=SC1091
  . "$BASE/lib/icb_where.sh" 2>/dev/null || { echo "######## RT15 prod read (read only) · machine $(hostname -s) · db ? · head ?"; stop KIT "lib/icb_where.sh missing: paste the same line again"; }
  # shellcheck disable=SC1091
  . "$BASE/expected.env" 2>/dev/null || true
  icb_where "prod read (read only)" "$REPO" "$url"
  [ "$(id -u)" = 0 ] || stop KIT "run with sudo (the env file is root-readable only)"
  [ -n "$url" ] || stop KIT "DATABASE_URL not found in $ENVF"
  for v in EXPECT_MACHINE EXPECT_DB EXPECT_DBHOST EXPECT_HEADS EXPECT_ALEMBIC STAGED_FROM; do
    [ -n "${!v:-}" ] || stop KIT "expected.env has no $v"
  done
  icb_where_check || stop WHERE "$WHERE_WHY"
  ( cd "$BASE" && sha256sum -c --quiet SHA256SUMS ) || stop KIT "the kit's files do not match its SHA256SUMS: paste the same line again"
  ro=$(psql "$url" -XAtc "select current_setting('transaction_read_only')" 2>&1) || stop DB "cannot open a session: $ro"
  [ "$ro" = on ] || stop DB "the session is not read-only ($ro)"
  alembic=$(psql "$url" -XAtc "select string_agg(version_num, ',') from alembic_version" 2>&1) || stop DB "cannot read alembic_version"
  [ "$alembic" = "$EXPECT_ALEMBIC" ] || stop DB "alembic_version is '$alembic', this read expects $EXPECT_ALEMBIC"
  mkdir -m 700 "$OUT" || stop KIT "cannot create $OUT"
  say "prod: alembic $alembic · every session read-only · kit staged from ${STAGED_FROM:0:7} · $(date '+%Y-%m-%d %H:%M:%S %Z')"

  say "1. the pricing snapshot of the 15 bodies (the deployed exporter: pricing tables only)"
  # the app's Settings read DATABASE_URL and SESSION_SECRET from the ENVIRONMENT, as the service does: loaded silently,
  # in this subshell only (RT7, 16 Oct: the first discovery paste stopped on exactly this)
  ( set -a; . "$ENVF" >/dev/null 2>&1; set +a
    export PGOPTIONS='-c default_transaction_read_only=on' PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=$REPO/backend
    cd "$REPO/backend" && "$PY" "$BASE/rt15_snapshot.py" "$OUT/all.json" ) > "$BASE/snapshot.txt" 2>&1; rc=$?
  sed 's/^/   /' "$BASE/snapshot.txt"
  [ "$rc" = 0 ] && [ -s "$OUT/all.json" ] || stop SNAPSHOT "the pricing snapshot did not run (exit $rc): $(tail -n1 "$BASE/snapshot.txt")"

  say "2. plywood: materials, lines, radio choices, price changes, live costings (quote numbers only, in the file)"
  ( cd /tmp && RT15_DB_URL="$url" PYTHONDONTWRITEBYTECODE=1 "$PY" -I "$BASE/rt15_plywood.py" "$OUT/rt15_prod.json" ) > "$BASE/plywood.txt" 2>&1; rc=$?
  sed 's/^/   /' "$BASE/plywood.txt"
  [ "$rc" = 0 ] && [ -s "$OUT/rt15_prod.json" ] || stop PLYWOOD "the plywood read did not run (exit $rc): $(tail -n1 "$BASE/plywood.txt")"
  summary=$(sed -n 's/^SUMMARY: //p' "$BASE/plywood.txt" | tail -n1)
  [ -n "$summary" ] || stop PLYWOOD "the plywood read printed no SUMMARY line"

  cp "$BASE/plywood.txt" "$BASE/snapshot.txt" "$BASE/expected.env" "$OUT/" || stop OUT "cannot copy the texts beside the files"
  ( cd "$OUT" && sha256sum all.json rt15_prod.json plywood.txt snapshot.txt expected.env > SHA256SUMS.out ) || stop OUT "sha256sum failed"
  tar -C "$OUT" -cf "$BACK" . || stop OUT "cannot write $BACK"
  [ -z "$(find "$REPO" -name __pycache__ -newer "$BASE/.staged_at" 2>/dev/null | head -n1)" ] || echo "   !! a __pycache__ appeared under $REPO: tell the CA"
  say "the result: $(stat -c %s "$BACK") bytes, sha256 $(sha256sum "$BACK" | cut -c1-12)..."
  echo
  echo "######## DONE (read only): $summary"
}

for f in "$REPORT" "$BACK"; do
  [ -L "$f" ] && { echo "######## STOP [KIT]: $f is a symbolic link: refusing to write through it"; exit 1; }
  rm -f -- "$f"
  ( set -C; : > "$f" ) 2>/dev/null || { echo "######## STOP [KIT]: cannot create $f"; exit 1; }
  chmod 600 "$f"
done
main 2>&1 | tee -a "$REPORT"
rc=${PIPESTATUS[0]}
# the kit goes now, DONE or STOP; the report and the result stay only until the laptop has them (then rt15_vm.sh readback)
rm -rf --one-file-system -- "$BASE" "$BASE.tar"
if [ -e "$BASE" ] || [ -e "$BASE.tar" ]; then kit="STILL THERE"; else kit="removed"; fi
# written BEFORE the files are handed to the sudo user: prod's fs.protected_regular=2 refuses even root an O_CREAT open
# of a file another user owns in the sticky /tmp (RT10_RULING_3)
echo "== the kit on prod (/tmp/icb-rt15-discovery and its .tar): $kit; the report and the result wait in /tmp for the laptop" | tee -a "$REPORT"
owner=${SUDO_USER:-}
for f in "$REPORT" "$BACK"; do
  if [ -n "$owner" ] && [ "$owner" != root ]; then chown "$owner" "$f" 2>/dev/null || true; fi
  chmod 600 "$f"
done
exit "$rc"
