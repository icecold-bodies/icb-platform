#!/usr/bin/env bash
# v1.64.0 — build the VM staging folder for release.sh from COMMITTED blobs, with every expected value derived from
# the target tree (never from memory). Run in Git Bash from the repo, AFTER the release PR has merged AND the
# annotated tag v1.64.0 is pushed (tag first). Normally called by mkstage_window.sh:
#
#     bash ops/prod-release-v1.64.0/mkstage.sh <empty-out-dir> <target-sha> [prev-sha]   (prev = 443a7b7, v1.63.0)
#
# Writes <out>/icb-release-v1.64.0/{release.sh, probe_paths.txt, lib/icb_where.sh, lib/icb_backup.sh, expected.env,
# SHA256SUMS} + a tar. The Windows copy line stamps the kit (.staged_at) on prod — release.sh refuses an unstamped
# kit or one staged before prod's last boot (the RT7 reboot guard).
# It REFUSES (STOP) a range that is not the one the RT14 dispatch describes: a migration, any dependency manifest, a
# static file other than calculator.js, calculator2.js moving, a route declared, deploy/ touched, an audit pin, the
# snapshot or the golden moving, or the prod accepted list changing anything but its review_by dates.
set -u
OUTDIR=${1:?usage: mkstage.sh <empty-out-dir> <target-sha> [prev-sha]}
TARGET=$(git rev-parse --verify "${2:?target sha}^{commit}") || exit 1
PREV=$(git rev-parse --verify "${3:-443a7b7}^{commit}") || exit 1
BRANCH=backport/v1.39-base
TAG=v1.64.0
PREV_TAG=v1.63.0
FACTOR=1.3170731707317074           # RT7_RULING_1A: 5400/4100, set on prod by Michael on 19 Oct (data; not deployed)
SPA_MARK="qty set for this quote"   # RT13 Phase 1's text in the SPA (CostingDetail.tsx, the costing view's BOM note): absent from v1.63.0's
ORIGIN=$(git rev-parse --verify "origin/$BRANCH") || exit 1
git merge-base --is-ancestor "$TARGET" "$ORIGIN" || { echo "STOP: the target ${TARGET:0:7} is not on origin/$BRANCH — fetch, or re-check the target"; exit 1; }
git merge-base --is-ancestor "$PREV" "$TARGET" || { echo "STOP: $PREV is not an ancestor of $TARGET"; exit 1; }
[ "$(git rev-parse "$PREV_TAG^{commit}" 2>/dev/null)" = "$PREV" ] || { echo "STOP: $PREV_TAG does not peel to ${PREV:0:7} (prod's code)"; exit 1; }
# RT14_DISPATCH: the release ships the base tip e53aef8 (RT13 Phase 1) and RT13 Phase 2 must NOT be in the range.
# Between that tip and the target only this release PR's own files may change: a Phase 2 PR (or any other) merged
# before the release squash adds its files here, and the stage STOPs.
BASE_TIP=e53aef8b6906fa01655492fdde4035c549773adc
RELEASE_FILES='^(backend/VERSION|CHANGELOG\.md|docs/runbooks/prod-deploy-v1\.64\.0\.md|ops/prod-release-v1\.64\.0/.+|ops/prod-rt2/rt2_(all|all_compare|all_gate|doors)\.(sh|py)|backend/tests/test_(ops_rt14|rt2_all_compare|rt2_all_gate)\.py)$'
git merge-base --is-ancestor "$BASE_TIP" "$TARGET" || { echo "STOP: the target does not contain the base tip ${BASE_TIP:0:7} (RT13 Phase 1)"; exit 1; }
EXTRA=$(git diff --name-only "$BASE_TIP" "$TARGET" | grep -vE "$RELEASE_FILES" || true)
[ -z "$EXTRA" ] || { echo "STOP: files beyond this release PR changed after ${BASE_TIP:0:7} (RT13 Phase 2 or another PR is in the range): $(echo $EXTRA)"; exit 1; }

TAG_OBJ=$(git rev-parse -q --verify "refs/tags/$TAG") || { echo "STOP: no local tag $TAG — tag the merge commit first"; exit 1; }
[ "$(git cat-file -t "$TAG_OBJ")" = tag ] || { echo "STOP: $TAG is not an annotated tag"; exit 1; }
[ "$(git rev-parse "$TAG^{commit}")" = "$TARGET" ] || { echo "STOP: $TAG does not peel to ${TARGET:0:7}"; exit 1; }
REMOTE_OBJ=$(git ls-remote --tags origin "refs/tags/$TAG" | cut -f1 | head -n1)
[ "$REMOTE_OBJ" = "$TAG_OBJ" ] || { echo "STOP: origin has $TAG as '${REMOTE_OBJ:-nothing}', local is $TAG_OBJ — push the tag"; exit 1; }
[ "$(git describe --tags --abbrev=0 "$TARGET")" = "$TAG" ] || { echo "STOP: git describe at the target is not $TAG"; exit 1; }
[ "$(git cat-file blob "$TARGET:backend/VERSION" | tr -d '\r\n ')" = "$TAG" ] || { echo "STOP: backend/VERSION at the target is not $TAG"; exit 1; }

S="$OUTDIR/icb-release-v1.64.0"
[ -e "$S" ] && { echo "exists: $S"; exit 1; }
mkdir -p "$S/lib" || exit 1
git cat-file blob "$TARGET:ops/prod-release-v1.64.0/release.sh" > "$S/release.sh" || exit 1
git cat-file blob "$TARGET:ops/prod-release-v1.64.0/probe_paths.txt" > "$S/probe_paths.txt" || exit 1
git cat-file blob "$TARGET:ops/lib/icb_where.sh" > "$S/lib/icb_where.sh" || exit 1
git cat-file blob "$TARGET:ops/lib/icb_backup.sh" > "$S/lib/icb_backup.sh" || exit 1

CHANGED_COUNT=$(git diff --name-only "$PREV" "$TARGET" | wc -l | tr -d ' ')
CHANGED_SHA=$(git diff --name-only "$PREV" "$TARGET" | LC_ALL=C sort | sha256sum | cut -d' ' -f1)
[ "$(git diff --name-only --diff-filter=A "$PREV" "$TARGET" -- 'backend/alembic/versions/*' | grep -c . || true)" = 0 ] \
  || { echo "STOP: a migration was added in the range — this kit migrates nothing"; exit 1; }
# RT14 fact 1: no dependency manifest changes -> no pip, and icb-deploy.sh must not warn (release.sh STOPs if it does)
REQ_CHANGED=$(git diff --name-only "$PREV" "$TARGET" -- 'backend/requirements*.txt' 'frontend/package.json' 'frontend/package-lock.json' | tr '\n' ' ' | sed 's/ $//')
[ -z "$REQ_CHANGED" ] || { echo "STOP: dependency manifests changed in the range: '$REQ_CHANGED' — this kit expects none (RT14 fact 1)"; exit 1; }
N_DEPS=0
# v1.64.0 changes the SPA (RT13's costing view): the deploy REBUILDS it (icb-deploy.sh: frontend/ changed -> npm run
# build), and the new bundle must carry RT13's mark, which v1.63.0's source does not
N_FRONTEND=$(git diff --name-only "$PREV" "$TARGET" -- frontend | grep -c . || true)
[ "$N_FRONTEND" -gt 0 ] || { echo "STOP: frontend/ is unchanged — this kit expects the SPA rebuild (RT13's costing view)"; exit 1; }
git grep -q -F "$SPA_MARK" "$TARGET" -- frontend/src || { echo "STOP: the target's SPA source has no '$SPA_MARK'"; exit 1; }
! git grep -q -F "$SPA_MARK" "$PREV" -- frontend/src || { echo "STOP: the $PREV_TAG SPA source already has '$SPA_MARK'"; exit 1; }
[ "$(git diff --name-only "$PREV" "$TARGET" -- deploy | grep -c . || true)" = 0 ] || { echo "STOP: deploy/ changed in the range"; exit 1; }
[ "$(git diff --name-only "$PREV" "$TARGET" -- 'backend/**/*.py' | grep -c . || true)" -gt 0 ] \
  || { echo "STOP: no Python changed — icb-deploy.sh would not restart"; exit 1; }
last_mig() { git ls-tree --name-only "$1" backend/alembic/versions/ | sed 's#.*/##' | grep -E '^[0-9]{4}_' | LC_ALL=C sort | tail -n1; }
ALEMBIC=$(git cat-file blob "$TARGET:backend/alembic/versions/$(last_mig "$TARGET")" | sed -n 's/^revision[^=]*= *"\([0-9]*\)".*/\1/p' | head -n1)
[ "$ALEMBIC" = 0053 ] && [ "$(last_mig "$PREV")" = "$(last_mig "$TARGET")" ] || { echo "STOP: alembic head is '$ALEMBIC', expected 0053 unchanged"; exit 1; }
# the browser's files: calculator.js moves (its page moves the cache-bust with it: one ?v= each side, both moved, new
# bytes); calculator2.js is STEADY (the same ?v= and the same bytes both sides, checked at that ?v= before and after);
# any other static file changing would be served stale under its old ?v=
vtags() { git cat-file blob "$1:backend/app/templates/$2" 2>/dev/null | grep -o "$3?v=[0-9]*" | cut -d= -f2 | tr '\n' ' ' | sed 's/ $//'; }
static_of() { # $1 template, $2 path under backend/app/static/, $3 moves | steady  -> "template path vb shab va shaa"
  local f=${2##*/} vb va sb sa
  vb=$(vtags "$PREV" "$1" "$f"); va=$(vtags "$TARGET" "$1" "$f")
  sb=$(git cat-file blob "$PREV:backend/app/static/$2" | sha256sum | cut -d' ' -f1)
  sa=$(git cat-file blob "$TARGET:backend/app/static/$2" | sha256sum | cut -d' ' -f1)
  case "$vb $va" in *" "*" "*|" "*|*" ") echo "STOP"; return 1 ;; esac      # exactly one tag each side
  if [ "$3" = moves ]; then [ "$vb" != "$va" ] && [ "$sb" != "$sa" ] || { echo "STOP"; return 1; }   # the cache-bust AND the blob moved
  else [ "$vb" = "$va" ] && [ "$sb" = "$sa" ] || { echo "STOP"; return 1; }; fi                    # neither moved
  echo "$1 $2 $vb $sb $va $sa"
}
STATIC_1=$(static_of calculator.html js/calculator.js moves) || { echo "STOP: calculator.js: $STATIC_1 (one ?v= each side, both moved)"; exit 1; }
STATIC_2=$(static_of calculator2.html js/calculator2.js steady) || { echo "STOP: calculator2.js: $STATIC_2 (expected steady: the same ?v= and bytes both sides)"; exit 1; }
OTHER=$(git diff --name-only "$PREV" "$TARGET" -- backend/app/static | grep -v -x -e backend/app/static/js/calculator.js || true)
[ -z "$OTHER" ] || { echo "STOP: other static files changed (they would be served stale under their old ?v=): $OTHER"; exit 1; }
N_PROBES=$(grep -vc -E '^(#|$)' "$S/probe_paths.txt")
[ "$N_PROBES" -ge 47 ] || { echo "STOP: probe_paths.txt has only $N_PROBES paths"; exit 1; }
grep -qx '200 /health/version' "$S/probe_paths.txt" && grep -qx '401 /openapi.json' "$S/probe_paths.txt" \
  && grep -qx '401 POST /api/calculations/1/reprice-preview' "$S/probe_paths.txt" || { echo "STOP: probe_paths.txt lacks a key line"; exit 1; }
# RT6_RULING_3: a probe whose ROUTE IS NEW in the range answers 404 before the deploy — the old code has no such
# route. Derived from the code itself: the route string is in the target's backend/app and not in prod's, declared
# with the probe's method. v1.64.0 adds NO route (RT13 Phase 1 rides the calculator's existing routes): the set is empty.
route_re() { printf '%s' "${1%%\?*}" | sed -e 's/[.*^$+()|]/[&]/g' -e 's#/[0-9][0-9]*#/[{][^}/]+[}]#g'; }
NEW_PROBES=""
while read -r want a b; do
  case "$want" in ''|\#*) continue ;; esac
  if [ -n "$b" ]; then method=$a; path=$b; else method=GET; path=$a; fi
  m=$(printf '%s' "$method" | tr 'A-Z' 'a-z')
  re="\"$(route_re "$path")\""
  git grep -qE "$re" "$TARGET" -- backend/app || continue
  git grep -qE "$re" "$PREV" -- backend/app && continue
  git grep -qE "[.]$m[(]$re" "$TARGET" -- backend/app || { echo "STOP: $path is new, but not declared as $method"; exit 1; }
  NEW_PROBES="$NEW_PROBES $path"
done < "$S/probe_paths.txt"
NEW_PROBES=${NEW_PROBES# }
[ -z "$NEW_PROBES" ] || { echo "STOP: the routes new in the range are '$NEW_PROBES', expected none (v1.64.0 adds no route)"; exit 1; }
N_ROUTE_DECL=$(git diff "$PREV" "$TARGET" -- backend/app | grep -cE '^\+\s*@\w+\.(get|post|put|patch|delete|api_route)\(' || true)
[ "$N_ROUTE_DECL" = 0 ] || { echo "STOP: $N_ROUTE_DECL route declaration(s) added in the range — the probe list must name them"; exit 1; }
# the audit the deployed code will carry: the prod list (every entry pinned), its pair = the snapshot's blob, the golden
LISTF=backend/tests/costing_audit/accepted_differences.prod.yaml
LIST_ENTRIES=$(git cat-file blob "$TARGET:$LISTF" | grep -c '^- body:' || true)
PAIR_SHA=$(git cat-file blob "$TARGET:backend/tests/costing_audit/mes_snapshot/all.json" | sha256sum | cut -d' ' -f1)
LISTED=$(git cat-file blob "$TARGET:$LISTF" | sed -n 's/^ *snapshot_sha256: *\([0-9a-f]\{64\}\).*/\1/p' | head -n1)
[ "$LISTED" = "$PAIR_SHA" ] || { echo "STOP: the prod list's pair ($LISTED) is not the target snapshot ($PAIR_SHA)"; exit 1; }
[ "$LIST_ENTRIES" -ge 1 ] || { echo "STOP: no entries in $LISTF"; exit 1; }
[ "$(git cat-file blob "$PREV:$LISTF" | grep -c '^- body:' || true)" = "$LIST_ENTRIES" ] || { echo "STOP: the prod list's entry count moved in the range"; exit 1; }
# #238 renewed the prod list's review_by dates and NOTHING else in it (no amount, no scope, no entry): every changed
# line is a review_by line, every removed one carried the same old date and every added one the same new date, one
# for one. Prod's audit reads this list: on prod today (past the old date) its cells read EXPIRED; after the deploy
# ACCEPTED — the one transition rt2_all_gate.py allows between All before and All after (RT14_RETURN_1).
list_renewal() { # $1 prev, $2 target -> "FROM TO N" | "none" | "STOP <why>"
  local d minus plus other from to nm np
  d=$(git diff -U0 "$1" "$2" -- "$LISTF" | grep -E '^[-+]' | grep -vE '^(\+\+\+|---) ')
  [ -n "$d" ] || { echo none; return 0; }
  other=$(printf '%s\n' "$d" | grep -vE "^[-+]  review_by: '[0-9]{4}-[0-9]{2}-[0-9]{2}'$" || true)
  [ -z "$other" ] || { echo "STOP the prod list changes more than review_by dates: $(printf '%s' "$other" | head -n1)"; return 0; }
  minus=$(printf '%s\n' "$d" | grep '^-' | sed "s/.*'\(.*\)'/\1/" | sort -u); nm=$(printf '%s\n' "$d" | grep -c '^-')
  plus=$(printf '%s\n' "$d" | grep '^+' | sed "s/.*'\(.*\)'/\1/" | sort -u); np=$(printf '%s\n' "$d" | grep -c '^+')
  [ "$(printf '%s\n' "$minus" | grep -c .)" = 1 ] && [ "$(printf '%s\n' "$plus" | grep -c .)" = 1 ] && [ "$nm" = "$np" ] \
    || { echo "STOP the review_by changes are not one old date -> one new date, one for one ($nm -> $np)"; return 0; }
  [[ "$plus" > "$minus" ]] || { echo "STOP the review_by dates move backwards ($minus -> $plus)"; return 0; }
  echo "$minus $plus $nm"
}
RENEWAL=$(list_renewal "$PREV" "$TARGET")
case "$RENEWAL" in STOP*) echo "STOP: ${RENEWAL#STOP }"; exit 1 ;; none) echo "STOP: the prod list's review_by dates did not move — this kit expects #238's renewal"; exit 1 ;; esac
read -r REVIEW_BY_FROM REVIEW_BY_TO N_RENEWED <<< "$RENEWAL"
[ "$N_RENEWED" = "$LIST_ENTRIES" ] || { echo "STOP: #238 renewed $N_RENEWED of $LIST_ENTRIES entries — this kit expects every entry renewed"; exit 1; }
[ "$(git cat-file blob "$TARGET:$LISTF" | grep -c "^  review_by: '$REVIEW_BY_TO'$")" = "$LIST_ENTRIES" ] || { echo "STOP: not every entry at the target reads review_by $REVIEW_BY_TO"; exit 1; }
# the snapshot and the golden do not move (how a costing prices is unchanged)
[ "$(git diff --name-only "$PREV" "$TARGET" -- backend/tests/costing_audit/mes_snapshot/all.json | grep -c . || true)" = 0 ] || { echo "STOP: the CI snapshot changed in the range — the audit would move"; exit 1; }
[ "$(git diff --name-only "$PREV" "$TARGET" -- backend/tests/costing_audit/golden | grep -c . || true)" = 0 ] || { echo "STOP: the golden changed in the range"; exit 1; }
GOLDEN_MONTH=$(for p in smoke chillers freezers icecream explosive; do git cat-file blob "$TARGET:backend/tests/costing_audit/golden/$p/_manifest.json" | sed -n 's/.*"workbook_month": *"\([^"]*\)".*/\1/p'; done | sort -u | tr '\n' ' ' | sed 's/ $//')
case "$GOLDEN_MONTH" in *" "*|"") echo "STOP: the packs' golden months differ or are missing: '$GOLDEN_MONTH'"; exit 1 ;; esac
PYYAML_VERSION=$(git cat-file blob "$TARGET:backend/requirements.txt" | sed -n 's/^PyYAML==\([0-9.]*\).*/\1/p' | head -n1)
DEPLOY_SH_SHA=$(git cat-file blob "$TARGET:deploy/prod/icb-deploy.sh" | sha256sum | cut -d' ' -f1)
WORKERS=4
for v in PYYAML_VERSION; do [ -n "${!v}" ] || { echo "STOP: could not derive $v"; exit 1; }; done

cat > "$S/expected.env" <<EOF
# derived by mkstage.sh from $TARGET (prev $PREV) on $(date -Is)
PREV=$PREV
PREV_TAG=$PREV_TAG
TARGET=$TARGET
BRANCH=$BRANCH
TAG=$TAG
TAG_OBJ=$TAG_OBJ
ALEMBIC=$ALEMBIC
CHANGED_COUNT=$CHANGED_COUNT
CHANGED_SHA=$CHANGED_SHA
N_PROBES=$N_PROBES
NEW_PROBES="$NEW_PROBES"
PYYAML_VERSION=$PYYAML_VERSION
DEPLOY_SH_SHA=$DEPLOY_SH_SHA
WORKERS=$WORKERS
FACTOR=$FACTOR
LIST_ENTRIES=$LIST_ENTRIES
PAIR_SHA=$PAIR_SHA
GOLDEN_MONTH=$GOLDEN_MONTH
# #238: the prod list's review_by dates, renewed (every entry; nothing else in the list moved)
REVIEW_BY_FROM=$REVIEW_BY_FROM
REVIEW_BY_TO=$REVIEW_BY_TO
N_RENEWED=$N_RENEWED
# the two calculators: "<template> <path under static/> <?v= before> <sha before> <?v= after> <sha after>"
# (calculator.js moves; calculator2.js is steady: the same ?v= and bytes both sides)
STATIC_1="$STATIC_1"
STATIC_2="$STATIC_2"
# the SPA: frontend/ changed in N_FRONTEND file(s) -> rebuilt by the deploy; the new bundle carries SPA_MARK
N_FRONTEND=$N_FRONTEND
SPA_MARK="$SPA_MARK"
# no dependency manifest changes: the deploy tool must not warn (release.sh STOPs if it does); nothing is installed
N_DEPS=$N_DEPS
# where every run must be (ops/lib/icb_where.sh; the database host as the RT6 discovery read it, 6 Oct)
EXPECT_MACHINE=icb-mes-prod
EXPECT_DB=icb_platform
EXPECT_DBHOST=127.0.0.1:5432
EOF
( cd "$S" && sha256sum release.sh probe_paths.txt lib/icb_where.sh lib/icb_backup.sh expected.env > SHA256SUMS ) || exit 1
CR=$(find "$S" -type f -print0 | xargs -0 cat | tr -cd '\r' | wc -c | tr -d ' ')
[ "$CR" = 0 ] || { echo "STOP: $CR CR byte(s) in the staged files"; exit 1; }
bash -n "$S/release.sh" && bash -n "$S/lib/icb_where.sh" && bash -n "$S/lib/icb_backup.sh" || { echo "STOP: a staged script does not parse"; exit 1; }
echo "staged ${PREV:0:7} -> ${TARGET:0:7} ($TAG), alembic $ALEMBIC unchanged, $CHANGED_COUNT files, $N_PROBES no-session probes per door, no new route"
set -- $STATIC_1; echo "calculator.js ?v=$3 ${4:0:16} -> ?v=$5 ${6:0:16}"
set -- $STATIC_2; echo "calculator2.js ?v=$3 ${4:0:16} = ?v=$5 ${6:0:16} (steady)"
echo "spa: $N_FRONTEND frontend file(s) changed -> the deploy rebuilds it; the bundle must carry '$SPA_MARK'"
echo "deps: none (no manifest changed; the deploy tool must not warn; nothing is installed; weasyprint must stay absent)"
echo "audit: $LIST_ENTRIES pinned entries, pair ${PAIR_SHA:0:16}, golden month $GOLDEN_MONTH; review_by renewed $REVIEW_BY_FROM -> $REVIEW_BY_TO on $N_RENEWED (nothing else in the list, the snapshot or the golden moves)"
cat "$S/expected.env"; cat "$S/SHA256SUMS"
( cd "$OUTDIR" && tar -cf icb-release-v1.64.0.tar icb-release-v1.64.0 ) && ls -l "$OUTDIR/icb-release-v1.64.0.tar"
