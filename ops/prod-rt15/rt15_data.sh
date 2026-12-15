#!/usr/bin/env bash
# RT15 — the FINN plywood changeover on PROD (docs/audit/rt15_2026-12/manifest_finn.yaml), by the correction tool
# (backend/tools/audit_pricing_corrections.py). Michael runs ONE line per step on his laptop (run_data.ps1 <mode>); it
# copies this kit to prod /tmp and runs THIS file by path under sudo over `ssh -t`:
#
#     sudo bash /tmp/icb-rt15-data/rt15_data.sh dryrun     READ ONLY: is prod still exactly where the list says?
#     sudo bash /tmp/icb-rt15-data/rt15_data.sh apply      the change (only from a stage marked approved)
#     sudo bash /tmp/icb-rt15-data/rt15_data.sh revert     undo it, byte for byte (same)
#
# Its FIRST line names the machine, database, git HEAD and boot time, and it refuses unless they are prod's and the kit
# was staged after the last boot (ops/lib/icb_where.sh). Then:
#   dryrun  the tool's dry-run in a read-only session. The plan must be the reviewed one, to the count.
#   apply   1. the same dry-run; 2. a fingerprint of every saved costing and the replay of every pending one; 3. a checked
#           backup (ops/lib/icb_backup.sh); 4. the tool's apply: ONE transaction, every guard checked first (one value
#           that moved = nothing is written), read back before it commits, journaled; 5. a second dry-run finds nothing
#           left; 6. the fingerprint and the replay again: identical.
#   revert  the one journal not yet undone, by the tool (it refuses if a value moved since); then the dry-run must show
#           the whole plan again, and the saved costings are identical.
# Backup, journal and provenance stay in /var/backups/icb-rt15-2026-12 (root only). No service is touched, nothing under
# /opt/icb-platform changes, no saved costing is written. Never prints a value from the environment file.
#
# When it ends, DONE or STOP, it removes its own kit. A STOP says whether prod was changed. No bare `set -e`.
set -u
set -o pipefail
MODE=${1:-}
BASE=/tmp/icb-rt15-data
KIT_DIR=$BASE          # lib/icb_where.sh's reboot guard: KIT_DIR/.staged_at (written by the copy) must post-date the last boot
ICB_LANE=RT15
REPO=/opt/icb-platform
ENVF=/etc/icb/backend.env
PY=$REPO/.venv/bin/python
KEEP=/var/backups/icb-rt15-2026-12
REPORT=/tmp/icb-rt15-data-report.txt
BACK=/tmp/icb-rt15-data-back.tar
OUT=$BASE/out
TOOL=$BASE/stage/audit_pricing_corrections.py
MANIFEST=$BASE/stage/manifest_finn.yaml
TABLES="icb_costings.materials icb_costings.bill_of_materials icb_costings.configurator_drafts icb_costings.price_history icb_costings.bom_override_history icb_costings.calculations"
STATE="this run changed nothing on prod"
case "$MODE" in dryrun|apply|revert) ;; *) echo "usage: sudo bash $0 dryrun | apply | revert"; exit 1 ;; esac

stop() { echo; echo "######## STOP [$1]: $2"; echo "######## $STATE. Copy the whole window and paste it back to the CA."; exit 1; }
say()  { echo "== $*"; }

RO='-c default_transaction_read_only=on'
q() { PGOPTIONS=$RO psql "$URL" -XAtq -F' ' -v ON_ERROR_STOP=1 -c "$1"; }
# The app's Settings read DATABASE_URL and SESSION_SECRET from the ENVIRONMENT, as the service does: loaded silently, in
# a subshell only. $1 = the PGOPTIONS of the session: $RO for everything but the one write.
deployed() { local opts=$1; shift
  ( set -a; . "$ENVF" >/dev/null 2>&1; set +a
    export PGOPTIONS=$opts PYTHONDONTWRITEBYTECODE=1 PYTHONIOENCODING=utf-8 PYTHONPATH=$REPO/backend
    cd "$REPO/backend" && "$PY" "$@" ); }
dry()    { deployed "$RO" "$TOOL" --target prod --manifest "$MANIFEST" > "$1" 2>&1; }
counts() { grep -E '^(materials: |removed lines: |draft edits: )?[0-9]+ to apply, [0-9]+ already applied\.$' "$1" | paste -sd'|'; }

saved() { # $1 = before | after: every saved costing's fingerprint, and the replay of the pending ones
  q "select id, md5(c::text) from icb_costings.calculations c order by id" > "$OUT/costings_$1.txt" || return 1
  [ -s "$OUT/costings_$1.txt" ] || return 1
  ICB_NAMED_QUOTES='' deployed "$RO" "$BASE/stage/rt8_frozen_check.py" "$OUT/replay_$1" > "$OUT/replay_$1.log" 2>&1 || { tail -n3 "$OUT/replay_$1.log"; return 1; }
  grep -v '^repairs: ' "$OUT/replay_$1/summary.txt" > "$OUT/replay_$1.txt" && [ -s "$OUT/replay_$1.txt" ]
}
saved_same() {
  saved after || stop SAVED "the saved costings could not be read after the change"
  local n moved
  n=$(wc -l < "$OUT/costings_before.txt")
  # a costing saved or edited by someone while this ran is named by number; this kit writes none
  moved=$(comm -23 <(sort "$OUT/costings_before.txt") <(sort "$OUT/costings_after.txt") | cut -d' ' -f1 | paste -sd,)
  [ -z "$moved" ] || stop SAVED "$(tr ',' '\n' <<< "$moved" | wc -l) of $n saved costings are not as they were (row ids $moved): was someone saving?"
  cmp -s "$OUT/replay_before.txt" "$OUT/replay_after.txt" || stop SAVED "the replay of the pending costings is not the same as before: was someone saving?"
  say "saved costings: all $n are byte for byte as before; every pending one replays as before"
  echo "   before: $(grep '^repairs: ' "$OUT/replay_before/summary.txt")"
  echo "   now:    $(grep '^repairs: ' "$OUT/replay_after/summary.txt")"
}
backup() {
  mkdir -p "$KEEP" && chmod 700 "$KEEP" || stop BACKUP "cannot create $KEEP"
  BK=$KEEP/before_${MODE}_$(date +%Y%m%d-%H%M%S).dump
  # shellcheck disable=SC2086
  icb_backup "$BK" custom "$URL" $TABLES || stop BACKUP "$ICB_BACKUP_WHY"
}

main() {
  local rc p journal
  URL=''
  if [ -r "$ENVF" ]; then
    # only DATABASE_URL is taken, in a subshell, and it is never printed
    URL=$( set -a; . "$ENVF" >/dev/null 2>&1; printf '%s' "${DATABASE_URL:-}" )
    URL=${URL/postgresql+psycopg:/postgresql:}
  fi
  # shellcheck disable=SC1091
  . "$BASE/lib/icb_where.sh" 2>/dev/null || { echo "######## RT15 FINN plywood: $MODE · machine $(hostname -s) · db ? · head ?"; stop KIT "lib/icb_where.sh missing: paste the same line again"; }
  # shellcheck disable=SC1091
  . "$BASE/expected.env" 2>/dev/null || true
  PGOPTIONS=$RO icb_where "FINN plywood: $MODE$([ "$MODE" = dryrun ] && echo ' (read only)')" "$REPO" "$URL"
  [ "$(id -u)" = 0 ] || stop KIT "run with sudo (the env file is root-readable only)"
  [ -n "$URL" ] || stop KIT "DATABASE_URL not found in $ENVF"
  for v in EXPECT_MACHINE EXPECT_DB EXPECT_DBHOST EXPECT_HEADS EXPECT_ALEMBIC STAGED_FROM PLAN_TODO PLAN_DONE MANIFEST_SHA APPROVED; do
    [ -n "${!v:-}" ] || stop KIT "expected.env has no $v"
  done
  icb_where_check || stop WHERE "$WHERE_WHY"
  ( cd "$BASE" && sha256sum -c --quiet SHA256SUMS ) || stop KIT "the kit's files do not match its SHA256SUMS: paste the same line again"
  # shellcheck disable=SC1091
  . "$BASE/lib/icb_backup.sh" || stop KIT "lib/icb_backup.sh unreadable"
  if [ "$MODE" != dryrun ] && [ "$APPROVED" = no ]; then
    stop "NOT YET" "this stage is for the dry-run only: the change waits for Burt's signature and the BA's ruling"
  fi
  p=$(q "select string_agg(version_num, ',') from alembic_version" 2>&1) || stop DB "cannot read alembic_version: $p"
  [ "$p" = "$EXPECT_ALEMBIC" ] || stop DB "alembic_version is '$p', this step expects $EXPECT_ALEMBIC"
  [ -z "$(git -c safe.directory=$REPO -C $REPO status --porcelain --untracked-files=no)" ] || stop CODE "prod has modified tracked files"
  deployed "$RO" -c "import yaml, psycopg, app.formula_engine, app.database, app.services.sections" || stop CODE "the deployed app does not import"
  mkdir -m 700 "$OUT" || stop KIT "cannot create $OUT"
  say "prod: alembic $p · kit staged from ${STAGED_FROM:0:7} · manifest ${MANIFEST_SHA:0:12} · approved: $APPROVED · $(date '+%Y-%m-%d %H:%M:%S %Z')"

  say "the dry-run (read only): is every value where the list says?"
  dry "$OUT/dryrun.txt"; rc=$?
  cat "$OUT/dryrun.txt"
  [ "$rc" = 0 ] || stop GUARD "the dry-run refused (exit $rc): something moved since the list was made, see the lines above"
  p=$(counts "$OUT/dryrun.txt")

  if [ "$MODE" = revert ]; then revert "$p"; return; fi
  if [ "$p" = "$PLAN_DONE" ]; then
    STATE="the change is on prod since an earlier run; this one changed nothing"
    echo; echo "######## DONE ($MODE): the change is ALREADY on prod, nothing left to apply"; return
  fi
  [ "$p" = "$PLAN_TODO" ] || stop PLAN "the plan is '$p', the reviewed one is '$PLAN_TODO'"
  if [ "$MODE" = dryrun ]; then echo; echo "######## DONE (dryrun, read only): prod is exactly where the list says. ${p//|/ }"; return; fi

  say "the saved costings before"
  saved before || stop SAVED "the saved costings could not be read"
  echo "   $(wc -l < "$OUT/costings_before.txt") saved costings fingerprinted; $(head -n1 "$OUT/replay_before.txt")"
  say "the backup"
  backup
  say "the apply: one transaction"
  STATE="the apply did not finish: whether prod was changed is NOT known until the dry-run is run again"
  deployed '' "$TOOL" --target prod --manifest "$MANIFEST" --apply --out-dir "$KEEP" > "$OUT/apply.txt" 2>&1; rc=$?
  grep -E '^(APPLIED|ABORT|STOP|  - )' "$OUT/apply.txt" || tail -n 5 "$OUT/apply.txt"
  if [ "$rc" = 2 ]; then STATE="this run changed nothing on prod"; stop GUARD "the apply refused (exit 2): it rolled back, nothing was written"; fi
  [ "$rc" = 0 ] || stop APPLY "the apply failed (exit $rc)"
  journal=$(sed -n 's/^APPLIED .* Journal: //p' "$OUT/apply.txt")
  STATE="THE CHANGE IS ON PROD (journal ${journal:-?}); do nothing more until the CA answers"
  [ -s "$journal" ] || stop JOURNAL "applied, but its journal is not at '$journal'"
  { echo "journal      $(basename "$journal")  sha256 $(sha256sum "$journal" | cut -d' ' -f1)"
    echo "manifest     sha256 $MANIFEST_SHA"
    echo "tool         sha256 $(sha256sum "$TOOL" | cut -d' ' -f1)"
    echo "staged_from  $STAGED_FROM"; echo "approved     $APPROVED"; echo "prod_code    $WHERE_HEAD"
    echo "backup       $(basename "$BK")  sha256 $ICB_BACKUP_SHA"; } > "${journal%.json}.provenance.txt" || stop JOURNAL "the provenance note was not written"
  cp "$journal" "${journal%.json}.provenance.txt" "$OUT/"
  say "the second dry-run: nothing may be left"
  dry "$OUT/after.txt"; rc=$?
  [ "$rc" = 0 ] && [ "$(counts "$OUT/after.txt")" = "$PLAN_DONE" ] || { tail -n 12 "$OUT/after.txt"; stop AFTER "the second dry-run is not '$PLAN_DONE'"; }
  echo "   $(counts "$OUT/after.txt" | sed 's/|/ /g')"
  saved_same
  say "the FINN records now:"
  q "select '   '||rpad(name, 20)||' R '||to_char(price_per_unit, 'FM990.00')||' per '||unit_of_measure||'  on '||(select count(*) from icb_costings.bill_of_materials b where b.material_id = m.id)||' lines' from icb_costings.materials m where is_active and name ~ '^[0-9]+MM FINN PLYWOOD\$' and exists (select 1 from icb_costings.bill_of_materials b where b.material_id = m.id and not b.is_body_option) order by price_per_unit"
  echo; echo "######## DONE (apply): THE CHANGE IS ON PROD. $(sed -n 's/^APPLIED \(.*)\)\. Journal.*/\1/p' "$OUT/apply.txt"); journal $(basename "$journal")"
}

revert() { # $1 = the dry-run's plan line
  local rc journals journal
  [ "$1" = "$PLAN_DONE" ] || stop PLAN "the plan is '$1': the whole change is not on prod, so there is nothing to undo as one piece"
  STATE="the change is still on prod, exactly as it was applied"
  journals=$(for j in "$KEEP"/pricing_corrections_journal_prod_*.json; do [ -f "$j" ] && [ ! -e "$j.reverted" ] && echo "$j"; done)
  [ "$(grep -c . <<< "$journals")" = 1 ] || stop JOURNAL "expected exactly one journal to undo in $KEEP, found: ${journals:-none}"
  journal=$journals
  grep -q "\"manifest_sha256\": \"$MANIFEST_SHA\"" "$journal" || stop JOURNAL "$(basename "$journal") is not this manifest's"
  say "the saved costings before"
  saved before || stop SAVED "the saved costings could not be read"
  say "the backup"
  backup
  say "the revert of $(basename "$journal"): one transaction"
  STATE="the revert did not finish: whether prod was changed is NOT known until the dry-run is run again"
  deployed '' "$TOOL" --target prod --revert "$journal" --out-dir "$KEEP" > "$OUT/revert.txt" 2>&1; rc=$?
  cat "$OUT/revert.txt"
  if [ "$rc" = 2 ]; then STATE="the change is still on prod, exactly as it was applied"; stop REVERT "the revert refused (exit 2): nothing was written"; fi
  [ "$rc" = 0 ] || stop REVERT "the revert failed (exit $rc)"
  STATE="THE CHANGE IS UNDONE on prod; do nothing more until the CA answers"
  : > "$journal.reverted" || stop JOURNAL "cannot mark the journal as undone"
  say "the dry-run again: the whole plan must be back"
  dry "$OUT/after.txt"; rc=$?
  [ "$rc" = 0 ] && [ "$(counts "$OUT/after.txt")" = "$PLAN_TODO" ] || { tail -n 12 "$OUT/after.txt"; stop AFTER "after the revert the plan is not '$PLAN_TODO'"; }
  saved_same
  echo; echo "######## DONE (revert): the change is undone; every value is as it was before the apply"
}

# a dropped connection must not cut a write in half: the run goes on and finishes its report without the window
[ "$MODE" = dryrun ] || trap '' HUP
for f in "$REPORT" "$BACK"; do
  [ -L "$f" ] && { echo "######## STOP [KIT]: $f is a symbolic link: refusing to write through it"; exit 1; }
  rm -f -- "$f"
  ( set -C; : > "$f" ) 2>/dev/null || { echo "######## STOP [KIT]: cannot create $f"; exit 1; }
  chmod 600 "$f"
done
main 2>&1 | tee -a "$REPORT"
rc=${PIPESTATUS[0]}
# what the CA needs, for the laptop: the tool's texts, the journal, the fingerprints (row ids only)
[ -d "$OUT" ] && cp "$BASE/expected.env" "$OUT/" && tar -C "$OUT" -cf "$BACK" . 2>/dev/null
rm -rf --one-file-system -- "$BASE" "$BASE.tar"
if [ -e "$BASE" ] || [ -e "$BASE.tar" ]; then kit="STILL THERE"; else kit="removed"; fi
# written BEFORE the files are handed to the sudo user (fs.protected_regular=2, RT10_RULING_3)
echo "== the kit on prod ($BASE and its .tar): $kit; the report and the result wait in /tmp for the laptop" | tee -a "$REPORT"
owner=${SUDO_USER:-}
for f in "$REPORT" "$BACK"; do
  if [ -n "$owner" ] && [ "$owner" != root ]; then chown "$owner" "$f" 2>/dev/null || true; fi
  chmod 600 "$f"
done
exit "$rc"
