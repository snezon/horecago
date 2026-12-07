#!/usr/bin/env bash
# Резервная копия боевой базы SQLite + загруженных документов (UPLOADS_DIR).
# Обычный cp при включённом WAL теряет последние транзакции, поэтому копируем
# средствами самого SQLite с проверкой целостности (PRAGMA integrity_check).
set -euo pipefail

DB="${DB_PATH:-/root/horecago-data/db/prod.db}"
UPLOADS="${UPLOADS_DIR:-/root/horecago-data/uploads}"
DEST="${BACKUP_DIR:-/root/horecago-data/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"

if ! command -v sqlite3 >/dev/null 2>&1; then
  echo "Не найдена утилита sqlite3 — установите пакет sqlite3" >&2
  exit 1
fi

# В каталоге лежат персональные данные (в т.ч. паспорта из базы и сканы) — держим 700.
mkdir -p "$DEST"
chmod 700 "$DEST"

STAMP=$(date +%F-%H%M)
TMP_DB="$DEST/prod-$STAMP.db.partial"
TMP_GZ="$TMP_DB.gz"
FINAL_DB="$DEST/prod-$STAMP.db.gz"
TMP_UPLOADS="$DEST/uploads-$STAMP.tar.gz.partial"
FINAL_UPLOADS="$DEST/uploads-$STAMP.tar.gz"

trap 'rm -f "$TMP_DB" "$TMP_GZ" "$TMP_UPLOADS"' EXIT

sqlite3 "$DB" ".backup '$TMP_DB'"
INTEGRITY=$(sqlite3 "$TMP_DB" "PRAGMA integrity_check;")
if [ "$INTEGRITY" != "ok" ]; then
  echo "Ошибка целостности бэкапа SQLite: $INTEGRITY" >&2
  exit 1
fi
gzip -f "$TMP_DB"
mv "$TMP_GZ" "$FINAL_DB"
chmod 600 "$FINAL_DB"

if [ -d "$UPLOADS" ]; then
  tar -czf "$TMP_UPLOADS" -C "$(dirname "$UPLOADS")" "$(basename "$UPLOADS")"
  mv "$TMP_UPLOADS" "$FINAL_UPLOADS"
  chmod 600 "$FINAL_UPLOADS"
fi

# Опциональная выгрузка во внешнее S3-хранилище в РФ (например, Yandex Object Storage / Timeweb S3)
if [ -n "${RCLONE_REMOTE:-}" ] && command -v rclone >/dev/null 2>&1; then
  rclone copy "$FINAL_DB" "$RCLONE_REMOTE/db/"
  [ -f "$FINAL_UPLOADS" ] && rclone copy "$FINAL_UPLOADS" "$RCLONE_REMOTE/uploads/"
fi

find "$DEST" -name 'prod-*.db.gz' -mtime "+$KEEP_DAYS" -delete
find "$DEST" -name 'uploads-*.tar.gz' -mtime "+$KEEP_DAYS" -delete
echo "Копия готова: $FINAL_DB${FINAL_UPLOADS:+ + $FINAL_UPLOADS}"
