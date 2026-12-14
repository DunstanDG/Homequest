#!/bin/sh
# Install or update the homeplanner service on the planner container (run as root from the unpacked folder).
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)

id homeplanner >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin homeplanner
[ -x /opt/planner/bin/python ] || { apt-get update && apt-get install -y python3-venv && python3 -m venv /opt/planner; }
/opt/planner/bin/pip install -q unified-planning up-fast-downward

mkdir -p /opt/homeplanner
rm -rf /opt/homeplanner/homeplanner
cp -r "$HERE/homeplanner" /opt/homeplanner/
chown -R root:root /opt/homeplanner

mkdir -p /etc/homeplanner
if [ ! -f /etc/homeplanner/env ]; then
  cp "$HERE/deploy/env.example" /etc/homeplanner/env
  echo "Fill in /etc/homeplanner/env, then run: systemctl restart homeplanner"
fi
chown root:homeplanner /etc/homeplanner/env
chmod 640 /etc/homeplanner/env

cp "$HERE/deploy/homeplanner.service" /etc/systemd/system/homeplanner.service
systemctl daemon-reload
systemctl enable homeplanner >/dev/null
systemctl restart homeplanner
echo "Installed. Check it with:"
echo "  set -a; . /etc/homeplanner/env; set +a; cd /tmp && PYTHONPATH=/opt/homeplanner runuser -u homeplanner -- /opt/planner/bin/python -m homeplanner.main --check"
echo "  journalctl -u homeplanner -f"
