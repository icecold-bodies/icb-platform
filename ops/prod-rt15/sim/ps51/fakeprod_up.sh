#!/bin/bash
# RT15 PowerShell 5.1 sim — bring up ONE persistent fake prod for run_block.ps1, or take it down (as root in WSL):
#     bash fakeprod_up.sh up | up-data | down | state <flag> on|off | hostname <name> | ls
# up-data: the apply kit's prod, on the local mirror database (fp_data; SIM_DB_PW in the environment).
# The fake prod (../fakeprod.sh) is recorded in /root/rt15ps51.current for forward.sh; `down` removes it all.
set -u
HERE=$(cd "$(dirname "$0")/.." && pwd)
CUR=/root/rt15ps51.current
case "${1:-}" in
  up|up-data)
    [ -e "$CUR" ] && { echo "a PS 5.1 sim is already up: $(cat "$CUR") - run 'down' first"; exit 1; }
    SIM=/root/rt15ps51-$(date +%s); mkdir -p "$SIM" || exit 1
    mkdir -p "$SIM/simkit" && cp -a "$HERE/." "$SIM/simkit/" || exit 1
    # shellcheck disable=SC1091
    . "$SIM/simkit/fakeprod.sh"
    if [ "$1" = up ]; then fp_prod; else fp_data; fi || { rm -rf "$SIM"; exit 1; }
    echo "$SIM" > "$CUR"
    echo "SIM=$SIM"; echo "HEAD=$(cat "$SIM/state/head")" ;;
  state)
    SIM=$(cat "$CUR") || exit 1
    if [ "${3:-}" = on ]; then touch "$SIM/state/$2"; else rm -f "$SIM/state/$2"; fi ;;
  hostname)
    SIM=$(cat "$CUR") || exit 1; echo "${2:?name}" > "$SIM/state/hostname" ;;
  ls)
    SIM=$(cat "$CUR") || exit 1; ( cd "$SIM/tmp" && ls -A ) ;;
  log)
    SIM=$(cat "$CUR") || exit 1; grep -- '-> remote command:' "$SIM/forward.log" | sed 's/^ *-> remote command: //' ;;
  down)
    SIM=$(cat "$CUR" 2>/dev/null) || { echo "no PS 5.1 sim is up"; exit 0; }
    # shellcheck disable=SC1091
    SIM_WIN=; . "$SIM/fp.env"
    rm -rf "$SIM" "$CUR" ${SIM_WIN:+"$SIM_WIN"}; echo "removed $SIM" ;;
  tables)
    SIM=$(cat "$CUR") || exit 1
    # shellcheck disable=SC1091
    . "$SIM/fp.env"; export SIMSTATE
    url=$(sed -n 's/^DATABASE_URL=postgresql+psycopg:/postgresql:/p' "$SIM/etc/icb/backend.env")
    for t in materials bill_of_materials configurator_drafts price_history bom_override_history calculations; do
      PGOPTIONS='' "$SIM/bin/psql" "$url" -XAtqc "select '$t', count(*), md5(string_agg(md5(x::text), '' order by id)) from icb_costings.$t x"
    done ;;
  kept)
    SIM=$(cat "$CUR") || exit 1; ls -A "$SIM/var/backups/icb-rt15-2026-12" 2>/dev/null ;;
  *) echo "usage: fakeprod_up.sh up | up-data | tables | kept | down | state <flag> on|off | hostname <name> | ls | log"; exit 1 ;;
esac
