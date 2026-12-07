#!/bin/sh
# Daily pg_dump at BACKUP_HOUR_UTC. Keeps BACKUP_KEEP dumps locally in /backups
# and, when BACKUP_S3_ENDPOINT is set, in s3://BACKUP_S3_BUCKET/BACKUP_S3_PREFIX/.
# One-off run: docker compose -f compose.yml -f compose.demo.yml exec pg-backup backup.sh now
set -eu

KEEP="${BACKUP_KEEP:-7}"
HOUR="${BACKUP_HOUR_UTC:-2}"
PREFIX="${BACKUP_S3_PREFIX:-backups}"

s3() { aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 "$@"; }

run_backup() {
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  file="/backups/banyan-$stamp.dump"
  pg_dump --format=custom --no-owner --file="$file.partial"
  mv "$file.partial" "$file"
  echo "[backup] wrote $file ($(du -h "$file" | cut -f1))"

  ls -1t /backups/banyan-*.dump | tail -n +"$((KEEP + 1))" | xargs -r rm -f

  if [ -n "${BACKUP_S3_ENDPOINT:-}" ]; then
    s3 cp "$file" "s3://$BACKUP_S3_BUCKET/$PREFIX/$(basename "$file")" --only-show-errors
    s3 ls "s3://$BACKUP_S3_BUCKET/$PREFIX/" | awk '{print $4}' | grep '^banyan-.*\.dump$' \
      | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
        s3 rm "s3://$BACKUP_S3_BUCKET/$PREFIX/$old" --only-show-errors
      done
    echo "[backup] uploaded to s3://$BACKUP_S3_BUCKET/$PREFIX/"
  fi
}

if [ "${1:-}" = "now" ]; then
  run_backup
  exit 0
fi

while true; do
  seconds_today=$(( $(date -u +%s) % 86400 ))
  sleep_for=$(( (HOUR * 3600 - seconds_today + 86400) % 86400 ))
  [ "$sleep_for" -eq 0 ] && sleep_for=86400
  echo "[backup] next run in ${sleep_for}s"
  sleep "$sleep_for"
  run_backup || echo "[backup] FAILED, will retry at the next slot" >&2
done
