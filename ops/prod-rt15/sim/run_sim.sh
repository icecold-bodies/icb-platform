#!/bin/bash
# RT15 prod read — the WSL scenarios: the STAGED kit (mkstage_discovery.sh's output, byte for byte) on a fake prod
# (fakeprod.sh). As root in WSL:
#
#     bash ops/prod-rt15/sim/run_sim.sh /mnt/c/Users/micge/Documents/icb-rt15-stage/discovery
#
# Every scenario starts from an empty fake /tmp, copies the stage's tar + helper there, and runs the line's four
# remote commands as prod would (where; unpack; sudo the check; readback). The happy path must end DONE with the
# fixture's exact SUMMARY, the result handed over, the kit gone and /tmp empty after the readback; every other scenario must STOP for its
# own reason, still remove the kit, and leave /tmp empty after the readback. The sim folder is removed at the end
# (the WSL disk lesson).
set -u
STAGE=${1:?usage: run_sim.sh <stage dir, as /mnt/c/...>}
HERE=$(cd "$(dirname "$0")" && pwd)
[ -f "$STAGE/icb-rt15-discovery.tar" ] && [ -f "$STAGE/rt15_vm.sh" ] || { echo "SIM: no staged kit in $STAGE"; exit 2; }
SIM=/root/rt15sim-$(date +%s)
mkdir -p "$SIM" || exit 2
trap 'rm -rf "$SIM"' EXIT
# shellcheck disable=SC1091
. "$HERE/fakeprod.sh"
fp_prod || exit 2
echo "== fake prod: head $(cut -c1-7 "$SIMSTATE/head"), $(wc -c < "$STAGE/icb-rt15-discovery.tar") byte kit from $STAGE"
PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  ok    $*"; }
bad() { FAIL=$((FAIL + 1)); echo "  FAIL  $*"; }

reset() {
  find "$SIM/tmp" -mindepth 1 -delete
  rm -f "$SIMSTATE"/{not_read_only,py_fail,snap_fail}
  echo icb-mes-prod > "$SIMSTATE/hostname"; echo 0053 > "$SIMSTATE/alembic"
  cp "$SIMKIT/fixture.json" "$SIMSTATE/fixture.json"
  cp "$STAGE/icb-rt15-discovery.tar" "$STAGE/rt15_vm.sh" "$SIM/tmp/" && mv "$SIM/tmp/rt15_vm.sh" "$SIM/tmp/icb-rt15-vm.sh"
}
# the line's four remote commands; $1 = a hook run between unpack and the check (the scenario's change)
line() {
  local hook=${1:-}
  W=$(fp_run "bash /tmp/icb-rt15-vm.sh where" 2>&1)
  U=$(fp_run "bash /tmp/icb-rt15-vm.sh unpack" 2>&1); URC=$?
  [ -n "$hook" ] && eval "$hook"
  C=$(fp_run "sudo bash /tmp/icb-rt15-discovery/rt15_discovery.sh" 2>&1); CRC=$?
  REP=$(cat "$SIM/tmp/icb-rt15-discovery-report.txt" 2>/dev/null)
  ROWNER=$(stat -c %u "$SIM/tmp/icb-rt15-discovery-report.txt" 2>/dev/null)
  rm -rf "$SIM/got"; mkdir -p "$SIM/got"; BACKSIZE=$(stat -c %s "$SIM/tmp/icb-rt15-discovery-back.tar" 2>/dev/null || echo none)
  BOWNER=$(stat -c '%u %a' "$SIM/tmp/icb-rt15-discovery-back.tar" 2>/dev/null)
  [ "$BACKSIZE" != none ] && [ "$BACKSIZE" != 0 ] && tar -C "$SIM/got" -xf "$SIM/tmp/icb-rt15-discovery-back.tar"
  KITLEFT=$(ls -A "$SIM/tmp" | grep -E '^icb-rt15-discovery(\.tar)?$' | tr '\n' ' ')
  R=$(fp_run "bash /tmp/icb-rt15-vm.sh readback" 2>&1); RRC=$?
  LEFT=$(ls -A "$SIM/tmp" | tr '\n' ' ')
}
expect_stop() { # $1 label, $2 the STOP tag, $3 a phrase the STOP line must carry
  if [ "$CRC" = 1 ] && grep -q "######## STOP \[$2\]: .*$3" <<< "$C" && [ -z "$KITLEFT" ] && [ "$RRC" = 0 ] && [ -z "$LEFT" ] \
     && grep -q "######## STOP \[$2\]" <<< "$REP" && [ "$BACKSIZE" = 0 ]; then
    ok "$1: STOP [$2] ($3), exit 1; the kit removed itself; the report carries the STOP; no result was handed over; /tmp empty after the readback"
  else
    bad "$1: exit $CRC, kit left '$KITLEFT', readback $RRC, /tmp '$LEFT'"; echo "$C" | tail -n 8 | sed 's/^/        | /'
  fi
}

echo "== 1. the happy path"
reset; line
WANT="4 materials; 2 plywood lines on the 14 bodies; 1 other bodies use these materials; 1 drafts; 1 price changes since 2026-10-01; 2 live costings"
[ "$(head -n1 <<< "$W")" = icb-mes-prod ] && [ "$(sed -n 2p <<< "$W")" = "$(cat "$SIMSTATE/head")" ] && ok "where: machine, HEAD, boot ($(sed -n 3p <<< "$W"))" || bad "where: $W"
[ "$URC" = 0 ] && grep -q "unpacked, verified (SHA256SUMS) and stamped" <<< "$U" && ok "unpack: verified and stamped" || bad "unpack: $U"
if [ "$CRC" = 0 ] && grep -q "^######## DONE (read only): $WANT\$" <<< "$C"; then ok "the read: DONE with the fixture's exact SUMMARY"; else bad "the read: exit $CRC"; echo "$C" | tail -n 12 | sed 's/^/        | /'; fi
head -n1 <<< "$C" | grep -q '^######## RT15 prod read (read only) · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head a0fac11 ' \
  && ok "its first line names the machine, the database and the head" || bad "first line: $(head -n1 <<< "$C")"
grep -q "FLOOR    12MM PF PLYWOOD          R   336.00 per sheet  line 6327" <<< "$C" && grep -q "FLOOR    9MM PF PLYWOOD           R   112.75 per m2  line 3638" <<< "$C" \
  && ok "the window shows each floor with its price and basis (per sheet / per m2, from the formula)" || bad "the floor lines are missing"
( cd "$SIM/got" && sha256sum -c --quiet SHA256SUMS.out ) && [ -s "$SIM/got/all.json" ] && [ -s "$SIM/got/rt15_prod.json" ] && ok "the result tar carries both files and its SHA256SUMS.out checks" || bad "the result: size $BACKSIZE, $(ls "$SIM/got")"
python3 - "$SIM/got/rt15_prod.json" <<'PY' && ok "the file: N1 REV 1 is latest, REV 0 is not; A2 live; counts of who else refers" || bad "the file's content is not the fixture's"
import json, sys
d = json.load(open(sys.argv[1]))
c = [(x["quote_number"], x["rev"], x["latest"], len(x["lines"])) for x in d["costings"]]
assert c == [("N1/11/2026", 0, False, 1), ("N1/11/2026", 1, True, 0), ("A2/11/2026", 0, True, 0)], c
assert d["drafts"][0]["draft"]["other_keys"] == ["node.secret"], d["drafts"]
assert [r["table"] for r in d["references"]] == ["icb_costings.bom_snapshot_items", "icb_costings.repair_template_lines"]
PY
grep -rq "SIM-CANARY" "$SIM/got" && bad "a canary (a name, a note, a free-hand text, an unknown draft key) reached the file: $(grep -rho 'SIM-CANARY-[A-Z]*' "$SIM/got" | sort -u | tr '\n' ' ')" || ok "no canary reached the result: customer name, note, free-hand text, unknown draft key"
grep -q "SIM-CANARY\|sim-not-real\|postgresql://\|N1/11/2026" <<< "$C$REP" && bad "a canary, a password, the URL or a quote number reached the window" || ok "no canary, password, URL or quote number in the window"
[ "$ROWNER" = 1500 ] && [ "$BOWNER" = "1500 600" ] && ! grep -q 'Permission denied' <<< "$C" && ok "the report and the result are handed to the sudo user only (uid 1500, mode 600)" || bad "owner: report '$ROWNER', result '$BOWNER'"
tail -n1 <<< "$REP" | grep -q '^== the kit on prod .*: removed' && ok "the report ends with the kit line" || bad "report's last line: $(tail -n1 <<< "$REP")"
[ -z "$KITLEFT" ] && ok "the kit removed itself when the read ended" || bad "kit left: $KITLEFT"
[ "$RRC" = 0 ] && [ -z "$LEFT" ] && grep -q "absent      /tmp/icb-rt15-vm.sh (removed itself)" <<< "$R" && ok "readback: every name absent, the helper removed itself, /tmp empty" || bad "readback $RRC: $R / left '$LEFT'"
[ -z "$(find "$SIM/opt/icb-platform" -name __pycache__ | head -n1)" ] && ok "no __pycache__ under /opt/icb-platform" || bad "a __pycache__ appeared under /opt"
[ -z "$(git -C "$SIM/opt/icb-platform" status --porcelain --untracked-files=no)" ] && ok "prod's tracked files are untouched" || bad "a tracked file changed"

echo "== 2. the negative controls: each STOPs for its own reason, hands over nothing, and leaves /tmp empty"
reset; echo icb-mes-dev > "$SIMSTATE/hostname"; line; expect_stop "the wrong machine" WHERE "machine is 'icb-mes-dev'"
reset; touch "$SIMSTATE/not_read_only"; line; expect_stop "a session that is not read-only" DB "not read-only"
reset; echo 0054 > "$SIMSTATE/alembic"; line; expect_stop "another schema head" DB "alembic_version is '0054'"
reset; touch "$SIMSTATE/snap_fail"; line; expect_stop "the exporter refuses" SNAPSHOT "refusing to export"
reset; touch "$SIMSTATE/py_fail"; line; expect_stop "the plywood read fails" PLYWOOD "connection refused"
reset; sed -i 's/FREEZER 2.3 METER/FREEZER 2.4 METER/' "$SIMSTATE/fixture.json"; line; expect_stop "a body under another name" PLYWOOD "BODIES: 19"
reset; sed -i 's/9MM PF PLYWOOD/9MM PF PLYWOOD someone@example.com/' "$SIMSTATE/fixture.json"; line; expect_stop "an e-mail address in a text" PLYWOOD "GATE: some text holds an"
reset; line 'echo "# changed" >> "$SIM/tmp/icb-rt15-discovery/rt15_plywood.py"'; expect_stop "a changed kit file" KIT "do not match its SHA256SUMS"
reset; line 'rm -f "$SIM/tmp/icb-rt15-discovery/.staged_at"'; expect_stop "an unstamped kit" WHERE "no staging stamp"
reset; line 'echo 1 > "$SIM/tmp/icb-rt15-discovery/.staged_at"'; expect_stop "a kit staged before the last boot" WHERE "before this machine.s last boot"
reset; ( cd "$SIM/opt/icb-platform" && git -c user.email=sim@x -c user.name=sim commit -q --allow-empty -m other ) \
  && { line; expect_stop "prod at another commit" WHERE "code is at"; } ; git -C "$SIM/opt/icb-platform" -c advice.detachedHead=false checkout -q --detach "$(cat "$SIMSTATE/head")"

echo "== $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
