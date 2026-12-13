#!/bin/sh
set -eu
release=${1:?Provide an absolute release directory}
case "$release" in /opt/funnyframe/releases/*) ;; *) echo 'Unexpected release directory' >&2; exit 1;; esac
[ -f "$release/deploy/compose.yaml" ] && [ -f "$release/package.json" ]
previous=$(readlink -f /opt/funnyframe/current)
cd "$release"
export RELEASE_ID=$(basename "$release")
# Build before interrupting the existing application.
docker compose --env-file /etc/funnyframe/pilot.env -f deploy/compose.yaml build app
cd "$previous"
KEEP_MAINTENANCE=1 sh deploy/backup.sh
# The same maintenance window covers both the snapshot and the update.
compose() { docker compose --env-file /etc/funnyframe/pilot.env -f deploy/compose.yaml "$@"; }
count=0
while [ "$(compose exec -T app node scripts/pilot-data.mjs active)" != 0 ]; do
    count=$((count + 1))
    if [ "$count" -ge 120 ]; then echo 'Update paused. Maintenance remains enabled.' >&2; exit 1; fi
    sleep 5
done
cd "$release"
if ! docker compose --env-file /etc/funnyframe/pilot.env -f deploy/compose.yaml up -d --wait --wait-timeout 120; then
    echo "New version did not become healthy. Data is retained; maintenance remains active. Previous code: $previous" >&2
    exit 1
fi
ln -sfn "$release" /opt/funnyframe/current
rm -f /srv/funnyframe/data/maintenance.flag
echo 'Updated. Run the external smoke checks before inviting users.'
# Rollback after a schema change requires matching data restoration; never restore old data automatically.
