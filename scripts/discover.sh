#!/usr/bin/env bash
# Discover.sh — read-only ping em cada API (sanidade pós-credentials).
# Idempotente. Não modifica nada — apenas valida que tokens funcionam.
#
# Uso: bash scripts/discover.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ -f "$REPO_DIR/.env" ]; then
  set -a; . "$REPO_DIR/.env"; set +a
fi

REPORT_DIR="$REPO_DIR/scripts/reports/raw"
mkdir -p "$REPORT_DIR"

ok() { echo "  ✓ $1"; }
fail() { echo "  ✗ $1"; }

ping_chatwoot() {
  echo "[Chatwoot]"
  if [ -z "${CHATWOOT_URL:-}" ] || [ -z "${CHATWOOT_API_TOKEN:-}" ]; then
    fail "CHATWOOT_URL ou CHATWOOT_API_TOKEN ausente"
    return
  fi
  http=$(curl -s -o "$REPORT_DIR/chatwoot_account.json" -w "%{http_code}" \
    "$CHATWOOT_URL/api/v1/accounts/$CHATWOOT_ACCOUNT_ID" \
    -H "api_access_token: $CHATWOOT_API_TOKEN")
  if [ "$http" = "200" ]; then ok "200 OK"; else fail "HTTP $http"; fi
}

ping_supabase() {
  echo "[Supabase]"
  if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_SERVICE_ROLE_KEY:-}" ]; then
    fail "SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente"
    return
  fi
  http=$(curl -s -o /dev/null -w "%{http_code}" \
    "$SUPABASE_URL/rest/v1/" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" \
    -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY")
  if [ "$http" = "200" ]; then ok "200 OK"; else fail "HTTP $http"; fi
}

ping_meta() {
  echo "[Meta Graph (admin)]"
  if [ -z "${META_ADMIN_TOKEN:-}" ] || [ -z "${META_WABA_ID:-}" ]; then
    fail "META_ADMIN_TOKEN ou META_WABA_ID ausente"
    return
  fi
  http=$(curl -s -o "$REPORT_DIR/meta_waba.json" -w "%{http_code}" \
    "https://graph.facebook.com/v20.0/$META_WABA_ID" \
    -H "Authorization: Bearer $META_ADMIN_TOKEN")
  if [ "$http" = "200" ]; then ok "200 OK"; else fail "HTTP $http"; fi
}

ping_openai() {
  echo "[OpenAI]"
  if [ -z "${OPENAI_API_KEY:-}" ]; then
    fail "OPENAI_API_KEY ausente"
    return
  fi
  http=$(curl -s -o /dev/null -w "%{http_code}" \
    "https://api.openai.com/v1/models" \
    -H "Authorization: Bearer $OPENAI_API_KEY")
  if [ "$http" = "200" ]; then ok "200 OK"; else fail "HTTP $http"; fi
}

ping_anthropic() {
  echo "[Anthropic]"
  if [ -z "${ANTHROPIC_API_KEY:-}" ]; then
    fail "ANTHROPIC_API_KEY ausente"
    return
  fi
  http=$(curl -s -o /dev/null -w "%{http_code}" \
    "https://api.anthropic.com/v1/models" \
    -H "x-api-key: $ANTHROPIC_API_KEY" \
    -H "anthropic-version: 2023-06-01")
  if [ "$http" = "200" ]; then ok "200 OK"; else fail "HTTP $http"; fi
}

ping_elevenlabs() {
  echo "[ElevenLabs]"
  if [ -z "${ELEVENLABS_API_KEY:-}" ]; then
    fail "ELEVENLABS_API_KEY ausente"
    return
  fi
  http=$(curl -s -o "$REPORT_DIR/elevenlabs_voices.json" -w "%{http_code}" \
    "https://api.elevenlabs.io/v1/voices" \
    -H "xi-api-key: $ELEVENLABS_API_KEY")
  if [ "$http" = "200" ]; then ok "200 OK"; else fail "HTTP $http"; fi
}

ping_n8n() {
  echo "[n8n]"
  if [ -z "${N8N_API_URL:-}" ] || [ -z "${N8N_API_KEY:-}" ]; then
    fail "N8N_API_URL ou N8N_API_KEY ausente"
    return
  fi
  http=$(curl -s -o "$REPORT_DIR/n8n_workflows.json" -w "%{http_code}" \
    "$N8N_API_URL/api/v1/workflows?limit=1" \
    -H "X-N8N-API-KEY: $N8N_API_KEY")
  if [ "$http" = "200" ]; then ok "200 OK"; else fail "HTTP $http"; fi
}

echo "Discovery — pingando todas as APIs (read-only)"
echo "Outputs em scripts/reports/raw/ (gitignored)"
echo ""

ping_chatwoot
ping_supabase
ping_meta
ping_openai
ping_anthropic
ping_elevenlabs
ping_n8n

echo ""
echo "Pronto. Se algum falhou, validar credencial em .env"
