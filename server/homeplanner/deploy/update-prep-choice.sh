#!/bin/bash
# One-off planner update for the "suggested prep steps" choice. Run as root on the Proxmox host.
# Replaces two files in the planner container (CT 107), keeping the old ones. Settings, keys and other services there
# aren't touched. Stops if the installed files aren't the version it expects; puts the old ones back if it won't start.
set -euo pipefail
CT=${CT:-107}
SRC=${SRC:-https://raw.githubusercontent.com/DunstanDG/Homequest/main/server/homeplanner/homeplanner}
APP=/opt/homeplanner/homeplanner
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
declare -A OLD=([brief]=981f59984d9dccf38dd2d3b713f5d4505300b7fe4a2d251b1fc05ec9c11ceb2a [scheduler]=54938a731441e0378b7353199a9bb78ca6838e942562bf657e758a51b69c279a)
declare -A NEW=([brief]=096e05eedf9f824a35f7bba8059f5b332274d6b98ac7ccac76dcc10882d93f62 [scheduler]=189a4a58828538a1c2eeaaf636e5de716330ff76b20c82590f3ab43ba6c8e3c5)

same=0
for f in brief scheduler; do
  curl -fsSL "$SRC/$f.py" -o "$T/$f.py"
  echo "${NEW[$f]}  $T/$f.py" | sha256sum -c --quiet || { echo "STOPPED: the download of $f.py isn't the expected version. Nothing changed."; exit 1; }
  have=$(pct exec "$CT" -- sha256sum "$APP/$f.py" | cut -d' ' -f1)
  if [ "$have" = "${NEW[$f]}" ]; then same=$((same + 1))
  elif [ "$have" != "${OLD[$f]}" ]; then echo "STOPPED: $f.py on $CT has been changed since 0.22. Nothing changed."; exit 1; fi
done
[ "$same" = 2 ] && { echo "Already up to date. Planner: $(pct exec "$CT" -- systemctl is-active homeplanner)"; exit 0; }

B=/opt/homeplanner/previous-$(date +%Y%m%d-%H%M%S)
pct exec "$CT" -- mkdir -p "$B"
pct exec "$CT" -- cp -p "$APP/brief.py" "$APP/scheduler.py" "$B/"
undo() {
  pct exec "$CT" -- cp -p "$B/brief.py" "$B/scheduler.py" "$APP/"
  pct exec "$CT" -- systemctl restart homeplanner
  echo "FAILED: the old version is back. Send Claude the lines above."
}
trap 'undo; rm -rf "$T"; exit 1' ERR
for f in brief scheduler; do pct push "$CT" "$T/$f.py" "$APP/$f.py" --perms 644; done
pct exec "$CT" -- systemctl restart homeplanner
sleep 45
pct exec "$CT" -- journalctl -u homeplanner -n 8 --no-pager -o cat
pct exec "$CT" -- systemctl is-active --quiet homeplanner
echo "DONE. The planner is running and now asks first. Old files: $B on $CT."
