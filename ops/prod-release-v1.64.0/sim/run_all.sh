#!/bin/bash
# The v1.64.0 release-kit scenarios, one line each (run as root in WSL, from PowerShell — Git Bash mangles the path):
#     wsl -u root -- bash /mnt/c/Users/micge/Documents/icb-platform/ops/prod-release-v1.64.0/sim/run_all.sh [kit-branch] [scenario ...]
# (no scenario = all). A scenario passes when its log carries the expected lines in order. The scenario script is read
# from the kit branch itself — at the START of the batch, once: a branch that moves mid-batch does not change later
# scenarios' kit (RT9's lesson, 22 Oct). Each run removes its own /root/rt14relsim-* folder, and the origin cache at
# the end (the WSL disk lesson).
KIT=${1:-rt14/release-v1.64.0}; shift 2>/dev/null
ONLY=" $* "
REPO=/mnt/c/Users/micge/Documents/icb-platform
KITSHA=$(git -C "$REPO" -c safe.directory='*' rev-parse "$KIT^{commit}") || exit 1
D=$(mktemp -d); trap 'rm -rf "$D" /root/rt14sim-cache' EXIT
for f in run_sim.sh fakeprod.sh stubs.sh; do git -C "$REPO" -c safe.directory='*' show "$KITSHA:ops/prod-release-v1.64.0/sim/$f" > "$D/$f" || exit 1; done
echo "== kit $KIT = ${KITSHA:0:7} (every scenario stages from this commit)"
P=0; F=0
row() { # $1 scenario, $2 regex over the whole log
  [ "$ONLY" = "  " ] || [[ "$ONLY" == *" $1 "* ]] || return 0
  local log; log=$(bash "$D/run_sim.sh" "$1" "$KITSHA" 2>&1)
  mkdir -p /root/rt14sim-logs && printf '%s\n' "$log" > "/root/rt14sim-logs/$1.log"
  if [[ "$log" =~ $2 ]]; then echo "PASS  $1"; P=$((P+1)); else echo "FAIL  $1"; F=$((F+1)); echo "$log" | tail -n 60 | sed 's/^/      | /'; fi
}
# verify BEFORE the deploy fails on exactly: HEAD, TAG_LOCAL, DESCRIBE; LIST (the old review_by); V_ + DISK_ for
# calculator.js (calculator2.js is steady and passes); SPA_MARK_DISK; and per door VERSION_x, calculator.js_x (not
# probed: the new bytes are not on disk) and SPA_MARK_x (0). The letterhead gate passes: v1.63.0 logs it — 3 + 1 + 2 + 1
# + 3 x 3 = 16
VB=${VB:-16}
NL=$'\n'
H='[0-9a-f]{64}'
FIRST='######## RT14 release v1.64.0 preflight · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head 443a7b7 · boot [0-9]{4}-'
PRE='pre-existing  [A-Z][a-z]{2} [0-9]{2} [0-9:]{8}  starlette.requests.ClientDisconnect'
# the chain of three before the service started (listed by the deploy's 14-day look-back, every class named)
CHAIN='pre-existing  [A-Z][a-z]{2} [0-9]{2} [0-9:]{8}  anyio.WouldBlock.*pre-existing  [A-Z][a-z]{2} [0-9]{2} [0-9:]{8}  anyio.EndOfStream.*pre-existing  [A-Z][a-z]{2} [0-9]{2} [0-9:]{8}  starlette.requests.ClientDisconnect'
# the All before on v1.63.0: every accepted cell EXPIRED (the list's 2026-11-30 has passed); PAGE = CLI
ALLPRE="######## RT14 All pre \(read only\) · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head 443a7b7.*smoke exit=1  - Cells: EXPIRED 27 · FLAG 3 · PASS 159 · SKIP 45.*freezers exit=1  - Cells: EXPIRED 64 · FLAG 16 · PASS 493 · SKIP 117.*explosive exit=1  - Cells: EXPIRED 3 · PASS 528 · SKIP 117 · UNVERIFIABLE 36.*the window's copy: [0-9T:+-]+ — the page run must have started after it${NL}page run #61: All.*PAGE_EQUALS_CLI: yes.*######## DONE \(pre\): PAGE = CLI — tell the CA: /tmp/icb-rt2-all/out-pre-[0-9-]+${NL}   -> exit 0"
# the All after on v1.64.0: the same cells ACCEPTED; the page run after the restart; the gate: 134 renewed, 0 moved
ALLPOST="######## RT14 All post \(read only\) · machine icb-mes-prod · db icb_platform @ 127.0.0.1:5432 · head [0-9a-f]{7}.*smoke exit=1  - Cells: ACCEPTED 27 · FLAG 3 · PASS 159 · SKIP 45.*freezers exit=1  - Cells: ACCEPTED 64 · FLAG 16 · PASS 493 · SKIP 117.*this deploy's restart: [0-9T:+-]+ — the page run must have started after it${NL}page run #62: All.*PAGE_EQUALS_CLI: yes.*== 3\. the All after against the All before.*smoke      before PASS 159  SKIP 45  EXPIRED 27  FLAG 3  \(cells 234\)${NL}              after  PASS 159  ACCEPTED 27  SKIP 45  FLAG 3  \(cells 234\).*chillers   before PASS 590  SKIP 126  \(cells 716\)${NL}              after  PASS 590  SKIP 126  \(cells 716\).*cells: before 2936, after 2936; the same 2802, renewed 134 \(review_by 2026-11-30 -> 2027-02-28 only\), moved 0, before only 0, after only 0, EXPIRED after 0${NL}BEFORE_EQUALS_AFTER: yes.*######## DONE \(post\): PAGE = CLI, and the All after = the All before — tell the CA: /tmp/icb-rt2-all/out-post-[0-9-]+${NL}   -> exit 0"
row happy       "$FIRST.*PASS calculator.js_CF = $H.*PASS calculator2.js_CF = $H.*PASS SPA_CF = $H.*PASS SPA_MARK_NOT_YET = 0.*PASS VERSION_CF = v1.63.0.*PASS NOAUTH_CF = all 47 as expected.*routes new in this release .*: none.*$PRE.*pre-existing tracebacks since the running service started: 1.*PASS WEASYPRINT_IN_VENV = absent.*letterhead gate the running service logged at its start: False.*PASS NPM = present.*PASS NODE_MODULES = present.*PREFLIGHT PASSED.*FAIL LIST = '7 $H pair=snapshot review_by=2026-11-30'.*PASS LETTERHEAD_GATE = False.*FAIL V_calculator.js = '192' \(want 193\).*PASS V_calculator2.js = 129.*FAIL SPA_MARK_DISK = '0'.*PASS calculator2.js_LOCAL = $H.*FAIL SPA_MARK_CF = '0'.*######## VERIFY: $VB check\(s\) failed.*before the deploy \(want 0\): 0.*$ALLPRE.*ok   saved costings: 72 [0-9a-f]{32}; 72 rows recorded by id and md5.*ok   calculator.js\?v=192 [0-9a-f]{16} = disk on 127.0.0.1, LAN, Cloudflare.*ok   calculator2.js\?v=129 [0-9a-f]{16} = disk on 127.0.0.1, LAN, Cloudflare.*ok   SPA assets/index-I5Myzg-I.js [0-9a-f]{16} = disk on the three doors, without RT13.s mark.*ok   weasyprint absent from the venv \(no manifest changes in this range; pip is never run here\).*ok   npm present, node_modules present.*ok   backup size [0-9]+ and sha256 [0-9a-f]{16} read back.*no migration, no dependency manifest, 1 frontend file\(s\) \(the SPA rebuild\), static = backend/app/static/js/calculator.js only, deploy/ untouched.*Service restart  YES.*ok   plan: no migration, SPA rebuild, restart; no dependency warning \(nothing to install\).*the All after needs a page run started after it.*ok   SPA bundle assets/index-I5Myzg-I.js -> assets/index-RT14[0-9]+.js.*PASS LIST = 7 $H pair=snapshot review_by=2027-02-28.*$CHAIN.*$PRE.*before this deploy's restart \(listed, not counted\): 4.*PASS TRACEBACKS_SINCE_RESTART = 0.*PASS WEASYPRINT_IN_VENV = absent.*PASS LETTERHEAD_GATE = False.*PASS V_calculator.js = 193.*PASS V_calculator2.js = 129.*PASS SPA_REBUILT = yes.*PASS SPA_MARK_DISK = 1.*PASS VERSION_LOCAL = v1.64.0.*PASS calculator.js_LOCAL = $H.*PASS SPA_MARK_LOCAL = 1.*PASS NOAUTH_LOCAL = all 47 as expected.*PASS VERSION_LAN.*PASS VERSION_CF = v1.64.0.*PASS calculator2.js_CF = $H.*PASS SPA_CF = $H.*PASS SPA_MARK_CF = 1.*dependency    none \(no manifest changed; the deploy tool did not warn; pip was not run; weasyprint in the venv: absent\).*######## DEPLOYED.*${NL}   -> exit 0.*$ALLPOST.*PASS QUOTES_UNCHANGED_SINCE_DEPLOY = 72 .*######## VERIFY: 0 check\(s\) failed.*######## ALREADY DEPLOYED.*pg_dump ran at alembic 0053\); npm builds: 1.*first request per door for /health/version\): 127.0.0.1 192.168.0.251 mes.icecoldgrp.online.*__pycache__ the kits left in the repo \(want 0\): 0.*'Permission denied' anywhere .* 0${NL}== files the kits wrote directly in /tmp \(want none\): ${NL}.*'exception line not found' in the kit.s out folders \(want 0\): 0${NL}== pip mentioned anywhere .* 0${NL}== 'dependency manifests changed' .* 0${NL}.*out-post-[0-9-]+: ######## DONE \(post\).*out-pre-[0-9-]+: ######## DONE \(pre\)"
row moved       'STOP \[WHERE\]: WRONG PLACE — code is at [0-9a-f]{7}, this step expects 443a7b7 [0-9a-f]{7}; nothing was run'
row wrongplace  "STOP \[WHERE\]: WRONG PLACE — machine is 'icb-mes-dev', this step runs on 'icb-mes-prod'"
row wrongdb     "STOP \[WHERE\]: WRONG PLACE — database is 'icb', this step runs on 'icb_platform'"
row staleboot   "STOP \[WHERE\]: WRONG PLACE — the kit was staged .*, before this machine's last boot .* — copy it again"
row unstamped   'STOP \[WHERE\]: WRONG PLACE — the kit has no staging stamp'
row nobackup    'STOP \[BACKUP\]: backup [^ ]*: holds no icb_costings.calculations data'
row pgdumpfail  'STOP \[BACKUP\]: backup [^ ]*: pg_dump exited 1'
row traceback   "$CHAIN.*since the restart:  [A-Z][a-z]{2} [0-9]{2} [0-9:]{8}  KeyError.*STOP \[TRACEBACKS_SINCE_RESTART\]: got .1., want 0"
row routeopen   'STOP \[NOAUTH_LOCAL\]: got ./api/calculations=200/401.'
row cfstale     'PASS VERSION_LAN = v1.64.0.*STOP \[VERSION_CF\]: got .v1\.63\.0.'
row cfcached    "the edge now holds v1.63.0.s bytes under \?v=193.*PASS calculator.js_LAN = $H.*STOP \[calculator.js_CF\]: got .$H., want $H"
row resume      'STOP \[DEPLOY\].*RESUME.*plan: RESUME.*rebuilt by the resume.*######## DEPLOYED.*######## VERIFY: 0 check\(s\) failed.*npm builds: 2'
# the rows named by id (RT9's lesson): three saved after the deploy -> added, by id, quote, created, version; a
# soft-deleted deploy-time row -> changed, deleted Y. The repair's quote number prints its first word only (G4).
row saved       "######## DEPLOYED.*three N10022 revisions are saved after the deploy.*FAIL QUOTES_UNCHANGED_SINCE_DEPLOY = '75 [0-9a-f]{32}'.*since the deploy: added 3 row\(s\), changed 0, removed 0.*-- added: 1238,1239,1240.*1238 \| N10022/10/2026 \| 2026-10-22 13:02:10 \| 4 \| pending \| N.*1240 \| N10022/10/2026 \| 2026-10-22 13:04:10 \| 6 \| pending \| N.*######## VERIFY: 1 check\(s\) failed"
row deleted     "######## DEPLOYED.*the repair row 1107 is soft-deleted after the deploy.*FAIL QUOTES_UNCHANGED_SINCE_DEPLOY = '72 [0-9a-f]{32}'.*since the deploy: added 0 row\(s\), changed 1, removed 0.*-- changed: 1107.*1107 \| R-2003 \| 2026-10-08 09:00:07 \| 1 \| pending \| Y.*######## VERIFY: 1 check\(s\) failed"
row factor      "FAIL FACTOR = '1.317073170731707'.*PREFLIGHT: [0-9]+ check\(s\) FAILED.*STOP \[FACTOR\]: costings.pu_foam_4g_factor reads '1.317073170731707', not exactly '1.3170731707317074'"
row autologin   'FAIL AUTOLOGIN_EMPTY = .no.*PREFLIGHT: [0-9]+ check\(s\) FAILED.*STOP \[AUTOLOGIN\]: MES_DEMO_AUTOLOGIN_USER is NOT empty'
row noenv       "FAIL ENV_KEY = 'absent'.*STOP \[ENV\]: /etc/icb/backend.env has 'absent'"
row notag       'FAIL TAG_ON_ORIGIN = .missing.*PREFLIGHT: [0-9]+ check\(s\) FAILED.*STOP \[TAG\]'
# the SPA rebuild's own controls: no node_modules -> preflight FAIL + deploy STOP before anything moves; a build that
# writes nothing -> SPA_REBUILT STOP (the code moved: the RESUME path applies)
row nonpm       "FAIL NODE_MODULES = 'missing'.*PREFLIGHT: [0-9]+ check\(s\) FAILED.*STOP \[TOOLING\]: /opt/icb-platform/frontend/node_modules is missing"
row nobuild     'npm run build will do nothing.*ok   plan: no migration, SPA rebuild, restart.*STOP \[SPA_REBUILT\]: the SPA bundle is still assets/index-I5Myzg-I.js'
# RT12_RULING_1 (3), kept: prod's venv must not gain weasyprint in this window — after the deploy verify FAILs on it
# (the gate still read False at the restart); before it, preflight FAILs and the deploy STOPs before the backup
row weasyprint    "######## DEPLOYED.*the fake venv gains weasyprint after the deploy.*FAIL WEASYPRINT_IN_VENV = 'present' \(want absent\).*PASS LETTERHEAD_GATE = False.*PASS QUOTES_UNCHANGED_SINCE_DEPLOY.*######## VERIFY: 1 check\(s\) failed.*STOP \[WEASYPRINT_IN_VENV\]: got 'present', want absent"
row weasyprintpre "FAIL WEASYPRINT_IN_VENV = 'present'.*PREFLIGHT: [0-9]+ check\(s\) FAILED.*== 4\. PyYAML.*STOP \[WEASYPRINT\]: prod's venv reads weasyprint 'present': this kit expects it ABSENT.*backups: icb_platform_20261209-0230.dump.gz   \(the kit's pg_dump ran at alembic -\)"
# RT14 — the All kit around the deploy (RT12's queued findings 1 and 2; RT14_DISPATCH default 2):
# an old page run (from before the window's copy) cannot be the All before
row allold      "the page's newest All run started an hour before the window's copy.*PAGE_EQUALS_CLI: no — the newest page run started before the window's copy \([0-9T:+-]+\): click All first, then run again.*######## STOP \[PAGE\]: no usable page run.*${NL}######## tell the CA: /tmp/icb-rt2-all/out-pre-[0-9-]+${NL}   -> exit 1"
# the All after before the deploy has run: no restart mark
row allorder    "All AFTER, run BEFORE the deploy.*######## RT14 All post \(read only\).*head 443a7b7.*######## STOP \[ORDER\]: no restart mark \(/tmp/icb-release-v1.64.0/.deploy_restart_epoch\): the deploy has not run on this boot — the All after comes after the deploy"
# RT12's #53: the All after on the page run from BEFORE the deploy's restart
row allearly    "nobody clicks All after the deploy.*######## RT14 All post.*PAGE_EQUALS_CLI: no — the newest page run started before this deploy's restart \([0-9T:+-]+\): click All first, then run again.*######## STOP \[PAGE\]"
# a tester's edit between the All before and the All after: the gate names the cell, and nothing else moved
row cellmoved   "a tester's edit moves one freezers cell by a cent.*PAGE_EQUALS_CLI: yes.*cells: before 2936, after 2936; the same 2801, renewed 134 \(review_by 2026-11-30 -> 2027-02-28 only\), moved 1, before only 0, after only 0, EXPIRED after 0${NL}   MOVED freezers \| freezers-016 \| S4: before \('PASS', None, 1100.0, 1100.0\) · after \('PASS', None, 1100.0, 1100.01\)${NL}BEFORE_EQUALS_AFTER: no.*######## STOP \[BEFORE_AFTER\]: a cell moved between the All before and the All after \(named above\) — change nothing"
# RT12's lost last line: with a tee that holds every line until its input closes, each step's ######## line is
# still out before the step returns (the kits close their output and wait for tee)
row teeslow     "tee holds every line.*######## PREFLIGHT PASSED[^${NL}]*${NL}   -> exit 0.*######## VERIFY: $VB check\(s\) failed[^${NL}]*${NL}   -> exit 1.*######## DONE \(pre\)[^${NL}]*${NL}   -> exit 0.*######## DEPLOYED[^${NL}]*${NL}   -> exit 0.*######## DONE \(post\): PAGE = CLI, and the All after = the All before[^${NL}]*${NL}   -> exit 0.*######## VERIFY: 0 check\(s\) failed[^${NL}]*${NL}   -> exit 0.*######## ALREADY DEPLOYED[^${NL}]*${NL}   -> exit 0"
echo "== $P passed, $F failed"
