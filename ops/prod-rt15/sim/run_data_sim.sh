#!/bin/bash
# RT15 apply kit — the rehearsal: the STAGED kit (mkstage_data.sh's output, byte for byte) on a fake prod whose database
# is the local prod mirror (fakeprod.sh fp_data: real Postgres, the real tool, the deployed v1.64.0 app). As root in WSL:
#
#     SIM_DB_PW=... bash ops/prod-rt15/sim/run_data_sim.sh <approved stage, as /mnt/c/...> <dryrun-only stage>
#
# First, on Windows: changelist/prove.py <read> <out> seed (prod's rows, the 14 drafts, 28 saved quotes and a repair).
# Every scenario compares the six pricing / costing tables, row for row, with what they were before it. The sim folder
# goes at the end.
set -u
STAGE=${1:?usage: run_data_sim.sh <approved stage> <dryrun-only stage>}
STAGE0=${2:?the dryrun-only stage}
HERE=$(cd "$(dirname "$0")" && pwd)
for s in "$STAGE" "$STAGE0"; do [ -f "$s/icb-rt15-data.tar" ] && [ -f "$s/rt15_data_vm.sh" ] || { echo "SIM: no staged kit in $s"; exit 2; }; done
SIM=/root/rt15datasim-$(date +%s)
mkdir -p "$SIM" || exit 2
# shellcheck disable=SC1091
. "$HERE/fakeprod.sh"
trap 'rm -rf "$SIM" "${SIM_WIN:-/nonexistent}"' EXIT
fp_data || exit 2
URL="postgresql://icb_app:$SIM_DB_PW@127.0.0.1:5432/icb_platform"
KEEP=$SIM/var/backups/icb-rt15-2026-12
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  ok    $*"; }
bad() { FAIL=$((FAIL + 1)); echo "  FAIL  $*"; }
sql() { PGOPTIONS='' "$SIM/bin/psql" "$URL" -XAtq -v ON_ERROR_STOP=1 -c "$1"; }
T='materials bill_of_materials configurator_drafts price_history bom_override_history calculations'
tables() { local t; for t in $T; do sql "select '$t', count(*), md5(string_agg(md5(x::text), '' order by id)) from icb_costings.$t x"; done; }
n_lists() { awk -v want="$1" '/^[a-z_]+:/ { k = $1 } k == want ":" && /^  - finding: / { n++ } END { print n + 0 }' "$SIM/manifest"; }

tar -xOf "$STAGE/icb-rt15-data.tar" icb-rt15-data/stage/manifest_finn.yaml > "$SIM/manifest"
C=$(n_lists changes); M=$(n_lists materials); R=$(n_lists remove); D=$(n_lists draft_edits)
BEFORE=$(tables)
[ "$(sql 'select count(*) from icb_costings.configurator_drafts')" = 14 ] && [ "$(sql 'select count(*) from icb_costings.calculations')" = 29 ] \
  || { echo "SIM: the mirror is not seeded (changelist/prove.py ... seed)"; exit 2; }
echo "== fake prod: head $(cut -c1-7 "$SIMSTATE/head"), the mirror: $(tr '\n' ' ' <<< "$BEFORE" | sed 's/|[0-9a-f]\{32\}//g')"
echo "== the plan in the stage: $C changes, $M materials, $R removed lines, $D draft edits"

reset() {
  find "$SIM/tmp" -mindepth 1 -delete
  rm -f "$SIMSTATE"/{dump_fail,die,after_apply}
  echo icb-mes-prod > "$SIMSTATE/hostname"; echo 0053 > "$SIMSTATE/alembic"
}
# the laptop line's four remote commands; $1 = the step, $2 = the stage, $3 = a hook between unpack and the step
line() {
  local stage=${2:-$STAGE} hook=${3:-}
  cp "$stage/icb-rt15-data.tar" "$SIM/tmp/" && cp "$stage/rt15_data_vm.sh" "$SIM/tmp/icb-rt15-data-vm.sh"
  W=$(fp_run "bash /tmp/icb-rt15-data-vm.sh where" 2>&1)
  U=$(fp_run "bash /tmp/icb-rt15-data-vm.sh unpack" 2>&1); URC=$?
  [ -n "$hook" ] && eval "$hook"
  S=$(fp_run "sudo bash /tmp/icb-rt15-data/rt15_data.sh $1" 2>&1); SRC=$?
  after_line
}
after_line() {
  REP=$(cat "$SIM/tmp/icb-rt15-data-report.txt" 2>/dev/null)
  rm -rf "$SIM/got"; mkdir -p "$SIM/got"; [ -s "$SIM/tmp/icb-rt15-data-back.tar" ] && tar -C "$SIM/got" -xf "$SIM/tmp/icb-rt15-data-back.tar"
  KITLEFT=$(ls -A "$SIM/tmp" | grep -E '^icb-rt15-data(\.tar)?$' | tr '\n' ' ')
  RB=$(fp_run "bash /tmp/icb-rt15-data-vm.sh readback" 2>&1); RRC=$?
  LEFT=$(ls -A "$SIM/tmp" | tr '\n' ' ')
  NOW=$(tables)
}
clean() { [ -z "$KITLEFT" ] && [ "$RRC" = 0 ] && [ -z "$LEFT" ]; }
show() { echo "$S" | tail -n "${1:-12}" | cut -c1-300 | sed 's/^/        | /'; }
journals() { find "$KEEP" -name 'pricing_corrections_journal_prod_*.json' 2>/dev/null | wc -l; }
same() { [ "$NOW" = "$BEFORE" ]; }
done_() { # $1 label, $2 the DONE line's start
  if [ "$SRC" = 0 ] && grep -q "^######## DONE $2" <<< "$S" && grep -q "^######## DONE $2" <<< "$REP" && clean; then ok "$1: $(grep '^######## DONE' <<< "$S")"; else bad "$1: exit $SRC, left '$LEFT'"; show 25; fi
}
stopped() { # $1 label, $2 tag, $3 a phrase of the STOP line, $4 what it must say about prod
  if [ "$SRC" = 1 ] && grep -q "^######## STOP \[$2\]: .*$3" <<< "$S" && grep -q "^######## $4" <<< "$S" && grep -q "^######## STOP \[$2\]" <<< "$REP" && clean; then
    ok "$1: STOP [$2] ($3); it says \"$4\"; the kit removed itself, /tmp empty"
  else bad "$1: exit $SRC, kit left '$KITLEFT', /tmp '$LEFT'"; show 14; fi
}
NOTHING="this run changed nothing on prod"

echo "== 1. the dry-run"
reset; line dryrun "$STAGE0"
done_ "the dry-run, from the dryrun-only stage" "(dryrun, read only): prod is exactly where the list says. $C to apply, 0 already applied. materials: $M to apply"
head -n1 <<< "$S" | grep -q '^######## RT15 FINN plywood: dryrun (read only) · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head a0fac11 ' \
  && ok "its first line names the step, the machine, the database and the head" || bad "first line: $(head -n1 <<< "$S")"
same && ok "nothing changed: the six tables row for row as before" || bad "a table changed"
[ ! -e "$KEEP" ] && ok "no backup folder, no journal" || bad "$KEEP exists after a dry-run"
grep -q "$SIM_DB_PW\|postgresql://\|postgresql+psycopg://" <<< "$S$REP" && bad "the password or the URL reached the window" || ok "no password and no URL in the window or the report"

echo "== 2. refusals before anything is written"
reset; line apply "$STAGE0"; stopped "apply from a stage nobody approved" "NOT YET" "waits for Burt's signature" "$NOTHING"; same && ok "   nothing changed" || bad "   a table changed"
reset; line revert "$STAGE"; stopped "revert with nothing applied" PLAN "nothing to undo" "$NOTHING"
reset; echo icb-mes-dev > "$SIMSTATE/hostname"; line apply; stopped "the wrong machine" WHERE "machine is 'icb-mes-dev'" "$NOTHING"
reset; echo 0054 > "$SIMSTATE/alembic"; line apply; stopped "another schema head" DB "alembic_version is '0054'" "$NOTHING"
reset; line apply "$STAGE" 'echo "# x" >> "$SIM/tmp/icb-rt15-data/stage/manifest_finn.yaml"'; stopped "a changed manifest in the kit" KIT "do not match its SHA256SUMS" "$NOTHING"
reset; line apply "$STAGE" 'echo 1 > "$SIM/tmp/icb-rt15-data/.staged_at"'; stopped "a kit staged before the last boot" WHERE "before this machine.s last boot" "$NOTHING"
reset; touch "$SIMSTATE/dump_fail"; line apply; stopped "the backup fails" BACKUP "pg_dump exited 1" "$NOTHING"
same && [ "$(journals)" = 0 ] && ok "   nothing changed after all of them, no journal" || bad "   a table changed, or a journal exists"
reset; sql "update icb_costings.materials set price_per_unit = 375.85 where id = 1016"; MOVED=$(tables)
line apply; stopped "a price moved by one cent since the list" GUARD "something moved since the list was made" "$NOTHING"
grep -q "material 1016 .*GUARD .* price_per_unit is 375.85, not 375.84" <<< "$S" && [ "$NOW" = "$MOVED" ] && ok "   the window names it; nothing else was written" || { bad "   not named, or something was written"; show 12; }
sql "update icb_costings.materials set price_per_unit = 375.84 where id = 1016"
[ "$(tables)" = "$BEFORE" ] && ok "   (put back)" || bad "   the mirror is not back"
reset; touch "$SIMSTATE/die"; line apply; stopped "the machine goes down between the writes and the commit" APPLY "the apply failed (exit 137)" "the apply did not finish: whether prod was changed is NOT known until the dry-run"
same && [ "$(journals)" = 0 ] && ok "   the database rolled it back: nothing changed" || bad "   a table changed, or a journal exists"
reset; line dryrun; done_ "   and the dry-run says so" "(dryrun, read only): prod is exactly where the list says"

echo "== 3. the apply"
rm -rf "$KEEP"; reset; line apply
done_ "the apply" "(apply): THE CHANGE IS ON PROD. "
APPLIED=$NOW
same && bad "nothing changed at all" || ok "the tables moved: $(diff <(echo "$BEFORE") <(echo "$NOW") | grep '^>' | cut -d'|' -f1 | tr -d '> ' | tr '\n' ' ')"
[ "$(grep '^calculations' <<< "$NOW")" = "$(grep '^calculations' <<< "$BEFORE")" ] && grep -q "saved costings: all 29 are byte for byte as before; every pending one replays as before" <<< "$S" \
  && ok "the 29 saved costings are byte for byte as before, and the window says so" || bad "saved costings"
grep -q "materials: 0 to apply, $M already applied. removed lines: 0 to apply, $R already applied. draft edits: 0 to apply, $D already applied." <<< "$S" && ok "the second dry-run found nothing left" || bad "second dry-run"
[ "$(grep -cE '^   +[0-9]+MM FINN PLYWOOD +R [0-9.]+ per m²  on [0-9]+ lines' <<< "$S")" = 5 ] && ok "the window lists the five FINN records: $(grep -E '^   +[0-9]+MM FINN PLYWOOD' <<< "$S" | sed 's/  */ /g' | tr '\n' ';')" || { bad "the FINN records are not listed"; show 12; }
J=$(find "$KEEP" -name 'pricing_corrections_journal_prod_*.json'); B=$(find "$KEEP" -name 'before_apply_*.dump')
[ "$(wc -l <<< "$J")" = 1 ] && [ -s "${J%.json}.provenance.txt" ] && [ -s "$B" ] && [ "$(stat -c %a "$KEEP")" = 700 ] && grep -q "$(sha256sum "$B" | cut -d' ' -f1)" "${J%.json}.provenance.txt" \
  && ok "kept on prod, root only: the journal, its provenance note, the checked backup ($(stat -c %s "$B") bytes)" || bad "kept: $(ls -la "$KEEP" 2>&1)"
[ -f "$SIM/got/$(basename "$J")" ] && [ -f "$SIM/got/dryrun.txt" ] && ok "the laptop's result holds the journal and the tool's texts" || bad "result: $(ls "$SIM/got")"
reset; line dryrun; done_ "a dry-run afterwards" "(dryrun): the change is ALREADY on prod"
reset; line apply; done_ "a second apply" "(apply): the change is ALREADY on prod"
[ "$NOW" = "$APPLIED" ] && [ "$(journals)" = 1 ] && ok "   it wrote nothing and left one journal" || bad "   something moved"

echo "== 4. the revert"
reset; sql "update icb_costings.materials set price_per_unit = 403 where id = 337"; MOVED=$(tables)
line revert; stopped "a FINN price changed by hand since the apply" GUARD "something moved" "$NOTHING"
[ "$NOW" = "$MOVED" ] && ok "   nothing was written" || bad "   something was written"
sql "update icb_costings.materials set price_per_unit = 402.61 where id = 337"
reset; line revert; done_ "the revert" "(revert): the change is undone; every value is as it was before the apply"
same && ok "the six tables are row for row as before the apply" || { bad "not as before"; diff <(echo "$BEFORE") <(echo "$NOW") | sed 's/^/        | /'; }
reset; line revert; stopped "a second revert" PLAN "nothing to undo" "$NOTHING"

echo "== 5. the window is cut off while it works"
reset
cp "$STAGE/icb-rt15-data.tar" "$SIM/tmp/" && cp "$STAGE/rt15_data_vm.sh" "$SIM/tmp/icb-rt15-data-vm.sh"
fp_run "bash /tmp/icb-rt15-data-vm.sh unpack" > /dev/null 2>&1
export -f fp_run; export SIM
setsid script -qfec "bash -c 'fp_run \"sudo bash /tmp/icb-rt15-data/rt15_data.sh apply\"'" /dev/null > "$SIM/window.txt" 2>&1 &
PID=$!
for _ in $(seq 1 240); do grep -q '^== the backup' "$SIM/tmp/icb-rt15-data-report.txt" 2>/dev/null && break; sleep 0.5; done
kill -KILL "$PID" 2>/dev/null; wait "$PID" 2>/dev/null           # the terminal goes: the kernel hangs up on what runs in it
for _ in $(seq 1 360); do [ -e "$SIM/tmp/icb-rt15-data" ] || break; sleep 0.5; done; sleep 2
grep -q '^######## DONE' "$SIM/window.txt" && bad "the window was not cut off" || ok "the window died after '$(grep '^== ' "$SIM/window.txt" | tail -n1 | tr -d '\r')'"
S=$(cat "$SIM/tmp/icb-rt15-data-report.txt"); SRC=0; after_line
done_ "the apply went on without it and finished its report" "(apply): THE CHANGE IS ON PROD"
reset; line dryrun; done_ "the dry-run, pasted afterwards, says where prod is" "(dryrun): the change is ALREADY on prod"

echo "== 6. someone saves while the change runs"
reset; line revert; done_ "(undone first)" "(revert)"
CALC=$(sql "select min(id) from icb_costings.calculations"); reset
echo "PGOPTIONS='' \"\$SIMBIN/psql\" '$URL' -XAtq -c \"update icb_costings.calculations set updated_at = now() where id = $CALC\"" > "$SIMSTATE/after_apply"
WAS=$(sql "select coalesce(updated_at::text, '') from icb_costings.calculations where id = $CALC")
line apply; stopped "a saved costing edited in the same minute" SAVED "1 of 29 saved costings are not as they were (row ids $CALC)" "THE CHANGE IS ON PROD (journal "
sql "update icb_costings.calculations set updated_at = nullif('$WAS', '')::timestamp where id = $CALC"
reset; line revert; done_ "the revert still works" "(revert)"
same && ok "the six tables are row for row as at the start" || { bad "the mirror is not as at the start"; diff <(echo "$BEFORE") <(echo "$NOW") | sed 's/^/        | /'; }
[ -z "$(git -C "$SIM/opt/icb-platform" status --porcelain --untracked-files=no)" ] && ok "prod's tracked files are untouched" || bad "a tracked file changed"

echo "== $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
