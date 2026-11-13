#!/usr/bin/env bash
# Run on Linux VPS as root, with restic/pg clients supplied by operator packages.
set -euo pipefail
umask 077
: "${VPS_PROJECT_DIR:?Set the production release directory}"
: "${COMPOSE_PROJECT_NAME:?Set the production Compose project}"
: "${COMPOSE_FILE:?Set the approved production Compose files}"
: "${RESTIC_REPOSITORY:?Set an off-host repository}"
: "${RESTIC_PASSWORD_FILE:?Set the protected restic password file}"
case "$COMPOSE_PROJECT_NAME" in *qa*|mrerp) echo 'Refusing QA/local project' >&2; exit 1;; esac
case "$RESTIC_REPOSITORY" in s3:*|sftp:*|rest:*|b2:*|azure:*|gs:*) ;; *) echo 'Off-host repository required' >&2; exit 1;; esac
cd "$VPS_PROJECT_DIR"
exec 9>/var/lock/mrerp-backup.lock
flock -n 9 || exit 1
stage=$(mktemp -d /var/tmp/mrerp-backup.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
date -u +%FT%TZ > "$stage/started_at"
# Each PostgreSQL dump is transaction-consistent; products remain separate.
docker compose exec -T db sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$stage/erp.dump"
docker compose exec -T crm-db sh -c 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$stage/crm.dump"
docker compose exec -T backend tar -C /app/media -cf - . > "$stage/erp-media.tar"
docker compose exec -T crm-backend tar -C /app/media -cf - . > "$stage/crm-media.tar"
tar -cf "$stage/private-config.tar" config-private .secrets .env
date -u +%FT%TZ > "$stage/finished_at"
(cd "$stage"; sha256sum *.dump *.tar > SHA256SUMS)
restic backup --tag mrerp-production --host "$COMPOSE_PROJECT_NAME" "$stage" --quiet
restic forget --tag mrerp-production --host "$COMPOSE_PROJECT_NAME" --group-by host,tags --keep-daily 14 --keep-weekly 8 --prune --quiet
restic check --quiet
echo 'Encrypted off-host backup completed.'
