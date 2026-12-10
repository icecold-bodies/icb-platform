#!/bin/bash
# RT14 PowerShell 5.1 sim — Michael's browser step before an All line: Admin -> Costing audit -> All, and it finishes.
# The fake page's newest All run starts NOW (sim/fakeprod.sh fp_click_all). As root in WSL:  bash click_all.sh
SIM=$(cat /root/rt14ps51.current 2>/dev/null) || { echo "no PS 5.1 sim is up"; exit 1; }
# shellcheck disable=SC1091
. "$SIM/fp.env" && . "$SIM/work/ops/prod-release-v1.64.0/sim/fakeprod.sh" || { echo "the sim at $SIM is broken"; exit 1; }
fp_click_all
