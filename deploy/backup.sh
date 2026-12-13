#!/bin/sh
set -eu
cd /opt/funnyframe/current
compose() { docker compose --env-file /etc/funnyframe/pilot.env -f deploy/compose.yaml "$@"; }
flag=/srv/funnyframe/data/maintenance.flag
if [ -e "$flag" ]; then echo 'Maintenance is already active. Leave it unchanged.' >&2; exit 1; fi
touch "$flag"
success=0
trap 'if [ "${KEEP_MAINTENANCE:-0}" != 1 ] || [ "$success" != 1 ]; then rm -f /srv/funnyframe/data/maintenance.flag; fi' EXIT
attempt=0
while [ "$(compose exec -T app node scripts/pilot-data.mjs active)" != 0 ]; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 120 ]; then echo 'Operations are still running; backup postponed.' >&2; exit 1; fi
    sleep 5
done
name=$(date -u +%Y%m%dT%H%M%SZ)
compose exec -T app node scripts/pilot-data.mjs backup "/backups/$name"
compose exec -T app node scripts/pilot-data.mjs verify "/backups/$name"
success=1
# Keep every backup for the pilot; no automatic removal.
