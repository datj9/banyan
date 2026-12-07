#!/bin/sh
# Restore a dump into the database. Stop the api first.
#   docker compose -f compose.yml -f compose.demo.yml stop api
#   docker compose -f compose.yml -f compose.demo.yml exec pg-backup restore.sh banyan-20261207T020000Z.dump
#   docker compose -f compose.yml -f compose.demo.yml start api
# The file is read from /backups, or downloaded from S3 if it is not there.
set -eu
name="${1:?usage: restore.sh <dump file name>}"
file="/backups/$name"
if [ ! -f "$file" ]; then
  aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 cp \
    "s3://$BACKUP_S3_BUCKET/${BACKUP_S3_PREFIX:-backups}/$name" "$file" --only-show-errors
fi
pg_restore --clean --if-exists --no-owner --dbname="$PGDATABASE" "$file"
echo "[restore] restored $name into $PGDATABASE"
