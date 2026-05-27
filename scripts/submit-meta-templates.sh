#!/usr/bin/env bash
# Submete os 7 templates HSM em meta-whatsapp/templates/ para a Meta Graph API.
# Idempotente — Meta valida nome único e retorna error apropriado se já existir.
#
# Pré-requisitos (env vars):
#   META_ADMIN_TOKEN  — System User token com permissão whatsapp_business_messaging
#   META_WABA_ID      — WhatsApp Business Account ID
#
# Uso:
#   bash scripts/submit-meta-templates.sh           # submete todos
#   bash scripts/submit-meta-templates.sh dry-run   # mostra o que seria submetido sem fazer

set -euo pipefail

DRY_RUN=${1:-}
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATES_DIR="$SCRIPT_DIR/../meta-whatsapp/templates"

if [[ -z "${META_ADMIN_TOKEN:-}" ]]; then
  echo "ERRO: defina META_ADMIN_TOKEN (System User token)"
  exit 1
fi
if [[ -z "${META_WABA_ID:-}" ]]; then
  echo "ERRO: defina META_WABA_ID (WhatsApp Business Account ID)"
  exit 1
fi

API_URL="https://graph.facebook.com/v20.0/${META_WABA_ID}/message_templates"

echo "Submetendo templates para WABA $META_WABA_ID"
echo "API: $API_URL"
echo ""

for tpl in "$TEMPLATES_DIR"/*.json; do
  name=$(jq -r '.name' "$tpl")
  echo "→ $name"

  if [[ "$DRY_RUN" == "dry-run" ]]; then
    echo "  [DRY-RUN] payload:"
    jq '.' "$tpl"
    continue
  fi

  http_code=$(curl -s -o /tmp/submit_resp.json -w "%{http_code}" \
    -X POST "$API_URL" \
    -H "Authorization: Bearer $META_ADMIN_TOKEN" \
    -H "Content-Type: application/json" \
    -d @"$tpl")

  if [[ "$http_code" == "200" ]]; then
    echo "  ✓ submetido com sucesso. Status: PENDING (aguardar review Meta)"
  elif [[ "$http_code" == "400" ]]; then
    reason=$(jq -r '.error.message // "erro desconhecido"' /tmp/submit_resp.json)
    if echo "$reason" | grep -qi "already exists\|duplicate"; then
      echo "  · já existe (PENDING ou APPROVED) — skip"
    else
      echo "  ✗ erro 400: $reason"
    fi
  else
    echo "  ✗ erro HTTP $http_code"
    cat /tmp/submit_resp.json
  fi

  echo ""
done

echo "Pronto. Use 'curl ... /message_templates | jq' para checar status (ver RUNBOOK.md)."
