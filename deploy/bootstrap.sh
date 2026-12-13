#!/bin/sh
set -eu
[ "$(id -u)" = 0 ] || { echo 'Run from the server administrator console.' >&2; exit 1; }
release=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
case "$release" in /opt/funnyframe/releases/*) ;; *) echo 'Unpack into /opt/funnyframe/releases/RELEASE first.' >&2; exit 1;; esac
. /etc/os-release
[ "$ID" = ubuntu ] && [ "$VERSION_ID" = 24.04 ] || { echo 'This bootstrap is prepared for Ubuntu 24.04.' >&2; exit 1; }
apt-get update
apt-get install -y docker.io docker-compose-v2 ca-certificates openssl
systemctl enable --now docker
mkdir -p /etc/funnyframe /srv/funnyframe/data /srv/funnyframe/backups /srv/funnyframe/caddy-data /srv/funnyframe/caddy-config
chmod 700 /etc/funnyframe
chown 1000:1000 /srv/funnyframe/data /srv/funnyframe/backups
chmod 700 /srv/funnyframe/data /srv/funnyframe/backups
if [ ! -f /etc/funnyframe/pilot.env ]; then
    umask 077
    token=$(openssl rand -hex 32)
    printf 'DOMAIN=funnyframe.ru\nSTATE_DIR=/srv/funnyframe\nWORKSHOP_PROXY_TOKEN=%s\n' "$token" > /etc/funnyframe/pilot.env
fi
cd "$release"
export RELEASE_ID=$(basename "$release")
docker compose --env-file /etc/funnyframe/pilot.env -f deploy/compose.yaml build app
ln -sfn "$release" /opt/funnyframe/current
echo 'Prepared. Create the first admin before starting the public proxy:'
echo 'docker compose --env-file /etc/funnyframe/pilot.env -f deploy/compose.yaml run --rm --no-deps app node scripts/create-admin.mjs admin'
echo 'Then start: docker compose --env-file /etc/funnyframe/pilot.env -f deploy/compose.yaml up -d --wait'
# This script does not reset SSH credentials, replace firewall policies, delete data or enable paid generation.
