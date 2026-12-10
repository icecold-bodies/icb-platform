#!/bin/bash
# RT14 PowerShell 5.1 sim — bring up ONE persistent fake prod for run_blocks.ps1 (as root in WSL):
#     bash fakeprod_up.sh <kit-branch-or-sha> <windows stage ROOT, as /mnt/c/...>     (-> <root>/window)
# Builds the sim origin, stages the window with the REAL mkstage_window.sh and the fake prod at v1.63.0
# (sim/fakeprod.sh: sticky /tmp, the ssh user mickeyger uid 1500), leaves in the fake /tmp what the real one holds
# since RT12's close (19 Nov): only icb-deploy.sh's own rollback anchor, copies the stage to the Windows folder, and
# records the sim in /root/rt14ps51.current for forward.sh. fakeprod_down.sh removes it.
set -u
KIT=${1:?kit branch}
WINSTAGE=${2:?windows stage dir}
REPO=/mnt/c/Users/micge/Documents/icb-platform
export RT14SIM_CACHE=/root/rt14ps51-cache
[ -e /root/rt14ps51.current ] && { echo "a PS 5.1 sim is already up: $(cat /root/rt14ps51.current) — run fakeprod_down.sh first"; exit 1; }
SIM=/root/rt14ps51-$(date +%s)
mkdir -p "$SIM" || exit 1
HERE=$(cd "$(dirname "$0")/.." && pwd)
# shellcheck disable=SC1091
. "$HERE/fakeprod.sh"
fp_origin || exit 1
fp_stage || exit 1
fp_prod || exit 1
# prod /tmp since RT12's close: no kit; the deploy tool's own anchor of 18 Nov (left alone by every cleanup; the 17 Nov
# reboot emptied /tmp of RT9's)
echo "a29db35" > "$SIM/tmp/icb-rollback-20261118-195505.txt"
touch -d '2026-11-18 19:55:05' "$SIM/tmp/icb-rollback-20261118-195505.txt"
mkdir -p "$WINSTAGE" && cp -a "$SIM/stageout/." "$WINSTAGE/" || exit 1
echo "$SIM" > /root/rt14ps51.current
echo "SIM=$SIM"
echo "TARGET=$TARGET"
echo "PREV=$PREV"
