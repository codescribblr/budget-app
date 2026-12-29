#!/usr/bin/env bash
# Download, authenticate and restore one private backup. The Rollback Database workflow runs this.
set -euo pipefail
umask 077
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
node scripts/private-backup.mjs download "$1" "$work/archive"
python3 scripts/extract-private-backup.py "$work/archive" "$work/extracted"
python3 scripts/restore-database.py "$work/extracted/backup.sql"
