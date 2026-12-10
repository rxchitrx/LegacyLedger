#!/usr/bin/env bash
set -euo pipefail

# One-command reproducible reset for LegacyLedger local demo & viva.
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

echo "==> 1. Resetting Docker Postgres + MongoDB containers and volumes..."
docker compose down -v
python3 -c "import shutil; shutil.rmtree('vault_data', ignore_errors=True)"

echo "==> 2. Starting PostgreSQL 16 (pgvector/pgcrypto) and MongoDB 7..."
docker compose up -d

echo "==> 3. Waiting for PostgreSQL and MongoDB..."
until docker exec legacyledger-postgres pg_isready -U legacy -d legacyledger >/dev/null 2>&1; do sleep 1; done
until docker exec legacyledger-mongo mongosh --quiet --eval "db.runCommand({ ping: 1 }).ok" >/dev/null 2>&1; do sleep 1; done

echo "==> 4. Applying PostgreSQL migrations..."
for sql in db/migrations/[0-9][0-9][0-9]_*.sql; do
  echo "    -> $sql"
  docker exec -i legacyledger-postgres psql -v ON_ERROR_STOP=1 -U legacy -d legacyledger < "$sql" >/dev/null
done

echo "==> 5. Seeding Postgres, MongoDB, and pgvector guidance..."
docker exec -i legacyledger-postgres psql -v ON_ERROR_STOP=1 -U legacy -d legacyledger < seed/001_demo_seed.sql >/dev/null
docker exec -i legacyledger-mongo mongosh --quiet < seed/002_mongo_seed.js >/dev/null
"$REPO_ROOT/.venv/bin/python" seed/003_seed_guidance_chunks.py
"$REPO_ROOT/.venv/bin/python" seed/004_seed_vault_documents.py

echo "Reset complete! Start API with: .venv/bin/python -m uvicorn api.main:app --reload"
