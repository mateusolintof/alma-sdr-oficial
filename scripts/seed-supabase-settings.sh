#!/usr/bin/env bash
# Aplica migrations 001..012 no Supabase via psql.
# Idempotente — todas as migrations são CREATE IF NOT EXISTS / INSERT ON CONFLICT.
#
# Uso:
#   bash scripts/seed-supabase-settings.sh           # aplica todas
#   bash scripts/seed-supabase-settings.sh dry-run   # mostra os arquivos sem aplicar
#   bash scripts/seed-supabase-settings.sh 005       # aplica APENAS a 005 (e em diante)
#
# Pré-requisito (.env):
#   SUPABASE_DB_URL  — connection string completa (session pooler ou direct)
#
# Alternativa sem psql: copiar/colar cada arquivo no Supabase SQL Editor (UI) em ordem.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
MIGRATIONS_DIR="$REPO_DIR/supabase/migrations"

if [ -f "$REPO_DIR/.env" ]; then
  set -a; . "$REPO_DIR/.env"; set +a
fi

MODE="${1:-apply}"

if ! command -v psql &>/dev/null; then
  echo "ERRO: psql não está instalado (precisa do postgresql-client)"
  exit 1
fi

if [ "$MODE" != "dry-run" ] && [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "ERRO: defina SUPABASE_DB_URL no .env"
  exit 1
fi

START_AT="${1:-001}"
if [[ "$START_AT" =~ ^[0-9]{3}$ ]]; then
  : # parameter é número de migration
else
  START_AT="001"
fi

for f in "$MIGRATIONS_DIR"/[0-9][0-9][0-9]_*.sql; do
  name=$(basename "$f")
  num="${name:0:3}"

  if [[ "$num" < "$START_AT" ]]; then
    continue
  fi

  echo "→ $name"

  if [ "$MODE" = "dry-run" ]; then
    echo "  [DRY-RUN] $f"
    continue
  fi

  psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f "$f" > /tmp/migration_out.log 2>&1 \
    && echo "  ✓ aplicada" \
    || { echo "  ✗ falhou:"; tail -20 /tmp/migration_out.log; exit 1; }
done

echo ""
echo "Validação:"
psql "$SUPABASE_DB_URL" -t -c "SELECT public.assert_schema_complete();" 2>/dev/null | xargs -I{} echo "  - assert_schema_complete = {} (esperado 13)"
psql "$SUPABASE_DB_URL" -t -c "SELECT public.assert_settings_seeded();" 2>/dev/null | xargs -I{} echo "  - assert_settings_seeded = {} (esperado >= 33)"
