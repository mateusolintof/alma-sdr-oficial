#!/usr/bin/env bash
# Valida que .env tem todas as vars necessárias antes de rodar outros scripts.
# Não exige todas — agrupa por fase do bootstrap.
#
# Uso:
#   bash scripts/validate-env.sh           # valida todas as fases
#   bash scripts/validate-env.sh phase 3   # valida apenas Fase 3 (Supabase)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ -f "$REPO_DIR/.env" ]; then
  set -a; . "$REPO_DIR/.env"; set +a
fi

# Estrutura: fase → vars exigidas
declare -A PHASE_VARS=(
  [2]="META_ADMIN_TOKEN META_WABA_ID"
  [3]="SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY SUPABASE_DB_URL"
  [4]="CHATWOOT_URL CHATWOOT_ACCOUNT_ID CHATWOOT_API_TOKEN"
  [5]="N8N_API_URL N8N_API_KEY"
  [7]="OPENAI_API_KEY SUPABASE_DB_URL"
  [all]="META_ADMIN_TOKEN META_WABA_ID SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY SUPABASE_DB_URL CHATWOOT_URL CHATWOOT_ACCOUNT_ID CHATWOOT_API_TOKEN N8N_API_URL N8N_API_KEY OPENAI_API_KEY ANTHROPIC_API_KEY ELEVENLABS_API_KEY ELEVENLABS_VOICE_ID GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET REDIS_URL"
)

MODE="${1:-all}"
PHASE="${2:-all}"

check_phase() {
  local phase=$1
  local vars="${PHASE_VARS[$phase]:-}"
  if [ -z "$vars" ]; then
    echo "Fase $phase desconhecida."
    return 1
  fi

  echo "Validando fase $phase ..."
  local missing=()
  for var in $vars; do
    if [ -z "${!var:-}" ]; then
      missing+=("$var")
    fi
  done

  if [ ${#missing[@]} -eq 0 ]; then
    echo "  ✓ todas as vars presentes"
    return 0
  else
    echo "  ✗ faltando: ${missing[*]}"
    return 1
  fi
}

if [ "$MODE" = "phase" ]; then
  check_phase "$PHASE"
else
  rc=0
  for p in 2 3 4 5 7; do
    check_phase "$p" || rc=1
  done
  exit $rc
fi
