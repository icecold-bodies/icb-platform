#!/usr/bin/env bash
# RT15 — stage the apply kit's ONE-line steps from COMMITTED blobs (Git Bash, from a commit that is on origin):
#
#     bash ops/prod-rt15/mkstage_data.sh <empty-out-dir> <commit> dryrun-only
#     bash ops/prod-rt15/mkstage_data.sh <empty-out-dir> <commit> "approved: <who, when, which ruling>"
#
#   icb-rt15-data.tar    rt15_data.sh + stage/{the tool, manifest_finn.yaml, rt8_frozen_check.py} + lib/ + expected.env
#   rt15_data_vm.sh      the VM helper the line copies first (rt15_vm.sh under this kit's names)
#   run_data.ps1         the line itself, its placeholders filled
# A `dryrun-only` stage refuses apply and revert on prod: the change waits for Burt's signature and RT15_RULING_2.
# The reviewed plan's counts are taken from the manifest itself. LF bytes, no CR, ASCII .ps1, scripts parse.
set -u
OUTDIR=${1:?usage: mkstage_data.sh <empty-out-dir> <commit> dryrun-only|"approved: ..."}
SHA=$(git rev-parse --verify "${2:?commit}^{commit}") || exit 1
case "${3:?dryrun-only or \"approved: ...\"}" in
  dryrun-only) APPROVED=no ;;
  "approved: "?*) APPROVED=$(tr -cd 'A-Za-z0-9 ._-' <<< "${3#approved: }") ;;
  *) echo "STOP: the third word is dryrun-only, or \"approved: <who, when, which ruling>\""; exit 1 ;;
esac
REL=$(git rev-parse --verify "v1.64.0^{commit}") || { echo "STOP: no tag v1.64.0"; exit 1; }
[ "${REL:0:7}" = a0fac11 ] || { echo "STOP: v1.64.0 is ${REL:0:7}, prod runs a0fac11"; exit 1; }
[ -n "$(git branch -r --contains "$SHA" 2>/dev/null)" ] || { echo "STOP: ${SHA:0:7} is on no origin branch: push it first"; exit 1; }
[ -e "$OUTDIR" ] && [ -n "$(ls -A "$OUTDIR" 2>/dev/null)" ] && { echo "STOP: $OUTDIR is not empty"; exit 1; }
mkdir -p "$OUTDIR" || exit 1
K="$OUTDIR/icb-rt15-data"
mkdir -p "$K/lib" "$K/stage" || exit 1
blob() { git cat-file blob "$SHA:$1" > "$2" || { echo "STOP: no $1 in ${SHA:0:7}"; exit 1; }; }
blob ops/prod-rt15/rt15_data.sh "$K/rt15_data.sh"
blob ops/lib/icb_where.sh "$K/lib/icb_where.sh"
blob ops/lib/icb_backup.sh "$K/lib/icb_backup.sh"
blob backend/tools/audit_pricing_corrections.py "$K/stage/audit_pricing_corrections.py"
blob docs/audit/rt15_2026-12/manifest_finn.yaml "$K/stage/manifest_finn.yaml"
blob ops/prod-rt8/rt8_frozen_check.py "$K/stage/rt8_frozen_check.py"
n() { awk -v want="$1" '/^[a-z_]+:/ { key = $1 } key == want ":" && /^  - finding: / { n++ } END { print n + 0 }' "$K/stage/manifest_finn.yaml"; }
C=$(n changes); M=$(n materials); R=$(n remove); D=$(n draft_edits)
[ "$C" -gt 0 ] && [ "$M" -gt 0 ] && [ "$R" -gt 0 ] && [ "$D" -gt 0 ] || { echo "STOP: the manifest counts $C / $M / $R / $D"; exit 1; }
cat > "$K/expected.env" <<EOF2
# written by ops/prod-rt15/mkstage_data.sh from $SHA on $(date -Is)
EXPECT_MACHINE=icb-mes-prod
EXPECT_DB=icb_platform
EXPECT_DBHOST=127.0.0.1:5432
EXPECT_HEADS="$REL"
EXPECT_ALEMBIC=0053
STAGED_FROM=$SHA
APPROVED="$APPROVED"
MANIFEST_SHA=$(sha256sum "$K/stage/manifest_finn.yaml" | cut -d' ' -f1)
PLAN_TODO="$C to apply, 0 already applied.|materials: $M to apply, 0 already applied.|removed lines: $R to apply, 0 already applied.|draft edits: $D to apply, 0 already applied."
PLAN_DONE="0 to apply, $C already applied.|materials: 0 to apply, $M already applied.|removed lines: 0 to apply, $R already applied.|draft edits: 0 to apply, $D already applied."
EOF2
( cd "$K" && sha256sum rt15_data.sh lib/icb_where.sh lib/icb_backup.sh stage/audit_pricing_corrections.py stage/manifest_finn.yaml \
    stage/rt8_frozen_check.py expected.env > SHA256SUMS ) || exit 1
CR=$(find "$K" -type f -print0 | xargs -0 cat | tr -cd '\r' | wc -c | tr -d ' ')
[ "$CR" = 0 ] || { echo "STOP: $CR CR byte(s) in the staged kit"; exit 1; }
for f in "$K/rt15_data.sh" "$K"/lib/*.sh; do bash -n "$f" || { echo "STOP: $f does not parse"; exit 1; }; done
python -I -m py_compile "$K"/stage/*.py || { echo "STOP: a staged python file does not compile"; exit 1; }
find "$K" -name __pycache__ -type d -exec rm -rf {} + 2>/dev/null
( cd "$OUTDIR" && tar -cf icb-rt15-data.tar icb-rt15-data && rm -rf icb-rt15-data ) || exit 1
KIT_SHA=$(sha256sum "$OUTDIR/icb-rt15-data.tar" | cut -d' ' -f1)
git cat-file blob "$SHA:ops/prod-rt15/rt15_vm.sh" | sed -e 's/icb-rt15-discovery/icb-rt15-data/g' \
  -e 's#/tmp/icb-rt15-vm\.sh#/tmp/icb-rt15-data-vm.sh#g' > "$OUTDIR/rt15_data_vm.sh" || exit 1
bash -n "$OUTDIR/rt15_data_vm.sh" && [ "$(tr -cd '\r' < "$OUTDIR/rt15_data_vm.sh" | wc -c | tr -d ' ')" = 0 ] || { echo "STOP: rt15_data_vm.sh"; exit 1; }
VM_SHA=$(sha256sum "$OUTDIR/rt15_data_vm.sh" | cut -d' ' -f1)
git cat-file blob "$SHA:ops/prod-rt15/run_data.ps1" | sed -e "s/__STAGED_FROM__/$SHA/" -e "s/__EXPECT_HEADS__/$REL/" \
  -e "s/__VM_SHA__/$VM_SHA/" -e "s/__KIT_SHA__/$KIT_SHA/" > "$OUTDIR/run_data.ps1" || exit 1
grep '__[A-Z_]*__' "$OUTDIR/run_data.ps1" | grep -v '^#' && { echo "STOP: run_data.ps1 still has a placeholder"; exit 1; }
LC_ALL=C grep -q $'[\x80-\xff]' "$OUTDIR/run_data.ps1" && { echo "STOP: run_data.ps1 is not ASCII"; exit 1; }
( cd "$OUTDIR" && sha256sum icb-rt15-data.tar rt15_data_vm.sh run_data.ps1 > STAGE_SHA256SUMS && printf 'STAGED_FROM=%s\nAPPROVED=%s\n' "$SHA" "$APPROVED" > STAGED_FROM.txt )
echo "staged the RT15 apply kit from ${SHA:0:7} (prod must run v1.64.0 ${REL:0:7}); approved: $APPROVED"
echo "the plan: $C line changes, $M materials, $R removed lines, $D draft edits"
cat "$OUTDIR/STAGE_SHA256SUMS"
