#!/bin/bash

# Supabase Database Restore Script
# Restores the app's tables from a SQL backup file. All of it happens, or none of it.
# For production, run the Rollback Database workflow instead: it also checks the backup and pauses for approval.
#
# Usage:
#   ./scripts/restore-supabase.sh <backup_file> [env-file-path]
#   ./scripts/restore-supabase.sh database/backups/backup_20250114_153045.sql
#   ./scripts/restore-supabase.sh database/backups/backup_production_20250114_153045.sql .env.production
#
# Examples:
#   ./scripts/restore-supabase.sh backup.sql                    # Uses .env.local (default)
#   ./scripts/restore-supabase.sh backup.sql .env.production   # Uses .env.production
#   ./scripts/restore-supabase.sh backup.sql .env.staging      # Uses .env.staging
#
# Environment Variables Required:
#   SUPABASE_DB_URL - PostgreSQL connection string
#   Format: postgresql://postgres:[PASSWORD]@[HOST]:5432/postgres
#   A local database without SSL needs ?sslmode=disable at the end.

set -e  # Exit on error

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

# Add PostgreSQL 17 to PATH if it exists
if [ -d "/opt/homebrew/opt/postgresql@17/bin" ]; then
  export PATH="/opt/homebrew/opt/postgresql@17/bin:$PATH"
fi

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}🔄 Supabase Database Restore${NC}\n"

# Parse command line arguments
BACKUP_FILE="$1"
ENV_FILE="${2:-.env.local}"
ENV_NAME="local"

# Extract environment name from filename
if [[ "$ENV_FILE" == *".env."* ]]; then
  ENV_NAME=$(echo "$ENV_FILE" | sed 's/.*\.env\.//')
elif [[ "$ENV_FILE" == ".env" ]]; then
  ENV_NAME="default"
fi

# Check if backup file is provided
if [ -z "$BACKUP_FILE" ]; then
  echo -e "${RED}❌ Error: No backup file specified${NC}"
  echo ""
  echo "Usage:"
  echo "  ./scripts/restore-supabase.sh <backup_file> [env-file-path]"
  echo ""
  echo "Examples:"
  echo "  ./scripts/restore-supabase.sh database/backups/backup_20250114_153045.sql"
  echo "  ./scripts/restore-supabase.sh database/backups/backup_production_20250114_153045.sql .env.production"
  echo ""
  
  # List available backups
  if [ -d "database/backups" ]; then
    BACKUP_COUNT=$(ls -1 database/backups/backup_*.sql 2>/dev/null | wc -l | tr -d ' ')
    if [ "$BACKUP_COUNT" -gt 0 ]; then
      echo -e "${YELLOW}Available backups:${NC}"
      ls -lht database/backups/backup_*.sql | head -10 | awk '{print "  " $9 " (" $5 ", " $6 " " $7 " " $8 ")"}'
    fi
  fi
  
  exit 1
fi

# Validate backup file exists
if [ ! -f "$BACKUP_FILE" ]; then
  echo -e "${RED}❌ Error: Backup file not found: ${BACKUP_FILE}${NC}"
  exit 1
fi

# Validate that the env file exists
if [ ! -f "$ENV_FILE" ]; then
  echo -e "${RED}❌ Error: Environment file not found: ${ENV_FILE}${NC}"
  echo ""
  echo "Usage:"
  echo "  ./scripts/restore-supabase.sh <backup_file> [env-file-path]"
  echo ""
  echo "Examples:"
  echo "  ./scripts/restore-supabase.sh backup.sql                    # Uses .env.local (default)"
  echo "  ./scripts/restore-supabase.sh backup.sql .env.production   # Uses .env.production"
  echo "  ./scripts/restore-supabase.sh backup.sql .env.staging      # Uses .env.staging"
  echo ""
  exit 1
fi

# Load environment variables from the specified file
echo -e "${BLUE}📄 Loading database URL from ${ENV_FILE}${NC}"
echo -e "${BLUE}   Environment: ${ENV_NAME}${NC}"
set -a  # automatically export all variables
source "$ENV_FILE"
set +a  # stop automatically exporting
echo ""

# Validate environment variables
if [ -z "$SUPABASE_DB_URL" ]; then
  echo -e "${RED}❌ Error: SUPABASE_DB_URL environment variable is not set${NC}"
  echo ""
  echo "Get your database URL from Supabase:"
  echo "1. Go to Project Settings > Database"
  echo "2. Copy the 'Connection string' under 'Connection pooling'"
  echo "3. Replace [YOUR-PASSWORD] with your database password"
  echo ""
  echo "Example:"
  echo "export SUPABASE_DB_URL='postgresql://postgres:your-password@db.xxx.supabase.co:5432/postgres'"
  exit 1
fi

# Get file info
FILE_SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
FILE_DATE=$(stat -f "%Sm" -t "%Y-%m-%d %H:%M:%S" "$BACKUP_FILE" 2>/dev/null || stat -c "%y" "$BACKUP_FILE" 2>/dev/null | cut -d'.' -f1)

echo -e "${YELLOW}⚠️  WARNING: This will restore the database from backup${NC}"
echo -e "   Everything in the app goes back to what it was then. Anything added since is lost!"
echo ""
echo -e "   📁 Backup file: ${BACKUP_FILE}"
echo -e "   📊 File size: ${FILE_SIZE}"
echo -e "   📅 Created: ${FILE_DATE}"
echo ""

# Check if running in non-interactive mode (CI/CD)
if [ -n "$CI" ] || [ -n "$SKIP_CONFIRM" ]; then
  CONFIRM="yes"
  echo -e "${YELLOW}⚠️  Non-interactive mode: auto-confirming restore${NC}"
else
  read -p "Are you sure you want to continue? (yes/no): " CONFIRM
fi

if [ "$CONFIRM" != "yes" ]; then
  echo -e "${YELLOW}❌ Restore canceled, nothing was changed${NC}"
  exit 0
fi

echo ""
echo -e "${YELLOW}🔄 Restoring database...${NC}"
echo ""

# The same restore the Rollback Database workflow runs. It says what happened, and where it stopped if it failed.
if python3 "$SCRIPT_DIR/restore-database.py" "$BACKUP_FILE"; then
  echo ""
  echo -e "${GREEN}✅ Database restored successfully!${NC}"
else
  echo ""
  echo -e "${RED}❌ Restore failed${NC}"
  exit 1
fi
