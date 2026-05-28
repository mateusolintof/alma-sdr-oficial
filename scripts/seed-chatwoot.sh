#!/usr/bin/env bash
# Seed Chatwoot: cria teams, labels e custom_attributes via API pública.
# Idempotente (skip se já existe). NÃO cria inboxes — inboxes WhatsApp Cloud e Instagram
# precisam ser configuradas via UI Chatwoot (token Meta, Page IG).
#
# Uso: bash scripts/seed-chatwoot.sh
#
# Pré-requisitos (.env):
#   CHATWOOT_URL, CHATWOOT_ACCOUNT_ID, CHATWOOT_API_TOKEN

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

if [ -f "$REPO_DIR/.env" ]; then
  set -a; . "$REPO_DIR/.env"; set +a
fi

: "${CHATWOOT_URL:?CHATWOOT_URL ausente}"
: "${CHATWOOT_ACCOUNT_ID:?CHATWOOT_ACCOUNT_ID ausente}"
: "${CHATWOOT_API_TOKEN:?CHATWOOT_API_TOKEN ausente}"

API="$CHATWOOT_URL/api/v1/accounts/$CHATWOOT_ACCOUNT_ID"
H_AUTH="api_access_token: $CHATWOOT_API_TOKEN"
H_JSON="Content-Type: application/json"

# ============ Teams ============
# Topologia FINAL — 3 teams (action-oriented):
#
#   Mariana SDR (id 6)        — Lead sendo qualificado pela Mariana. Marco não age.
#   Atendimento Humano (id 7) — AÇÃO REQUERIDA. Handoff fresh, lead pediu humano,
#                                compliance, escalation. Marco responde agora.
#   Acompanhamento (id 8)     — PASSIVO. Call agendada, pós-call em nurture,
#                                follow-up de longo prazo. Marco acompanha sem
#                                pressão de responder.
#
# Distinção fina dentro de cada team via LABELS (não via team adicional):
#   - Em Atendimento Humano: handoff_marco, compliance_hold, escalation_price, lead_request
#   - Em Acompanhamento:     agendado, pos_call, nurture, proposta_enviada
#
# Os 3 teams ja foram criados manualmente. Este script só lista pra validar.

echo "[Teams (já existentes)]"
curl -s "$API/teams" -H "$H_AUTH" | jq -r '.[] | "  · " + .name + " (id " + (.id|tostring) + ")"'
echo ""
echo "  Esperado: \"Mariana SDR\", \"Atendimento Humano\", \"Acompanhamento\""
echo "  IDs a setar em settings:"
echo "    team_mariana_ativa_id (Mariana SDR)"
echo "    team_atendimento_humano_id (Atendimento Humano)"
echo "    team_acompanhamento_id (Acompanhamento)"

# ============ Labels ============
create_label() {
  local title="$1"
  local color="$2"
  local existing
  existing=$(curl -s "$API/labels" -H "$H_AUTH" | jq -r --arg t "$title" '.payload[] | select(.title == $t) | .id // empty')
  if [ -n "$existing" ]; then
    echo "  · label \"$title\" já existe"
    return
  fi
  resp=$(curl -s -X POST "$API/labels" -H "$H_AUTH" -H "$H_JSON" \
    -d "{\"title\":\"$title\",\"color\":\"$color\",\"show_on_sidebar\":true}")
  echo "  ✓ label \"$title\" criado"
}

echo ""
echo "[Labels]"
create_label "mariana_ativa" "#1F93FF"
create_label "qualificado" "#34C759"
create_label "agendado" "#0F8043"
create_label "handoff_done" "#A861D9"
create_label "ai_disabled" "#7F8C8D"
create_label "atendimento_humano" "#FF9F00"
create_label "opt_out" "#000000"
create_label "compliance_hold" "#FF3B30"
create_label "unqualified" "#5E5E5E"
create_label "pos_call" "#5856D6"
create_label "nurture" "#AF52DE"
create_label "escalation_price" "#FF2D55"

# ============ Custom attributes — CONTACT ============
create_attr() {
  local target="$1"  # conversation | contact
  local display_name="$2"
  local key="$3"
  local data_type="$4"  # text | number | link | date | list | checkbox
  local values="$5"     # JSON array para list, vazio outros

  local attr_target
  case "$target" in
    contact) attr_target="1" ;;
    conversation) attr_target="0" ;;
    *) echo "target inválido: $target"; return ;;
  esac

  local payload
  if [ "$data_type" = "list" ] && [ -n "$values" ]; then
    payload=$(jq -n --arg dn "$display_name" --arg k "$key" --arg dt "$data_type" --argjson v "$values" --argjson at "$attr_target" '{
      attribute_display_name: $dn, attribute_key: $k, attribute_display_type: $dt,
      attribute_values: $v, attribute_model: $at
    }')
  else
    payload=$(jq -n --arg dn "$display_name" --arg k "$key" --arg dt "$data_type" --argjson at "$attr_target" '{
      attribute_display_name: $dn, attribute_key: $k, attribute_display_type: $dt,
      attribute_model: $at
    }')
  fi

  existing=$(curl -s "$API/custom_attribute_definitions" -H "$H_AUTH" \
    | jq -r --arg k "$key" '.data[] | select(.attribute_key == $k) | .id // empty' | head -1)
  if [ -n "$existing" ]; then
    echo "  · attr \"$key\" já existe"
    return
  fi

  resp=$(curl -s -X POST "$API/custom_attribute_definitions" -H "$H_AUTH" -H "$H_JSON" -d "$payload")
  if echo "$resp" | jq -e '.id' >/dev/null 2>&1; then
    echo "  ✓ attr \"$key\" ($target/$data_type) criado"
  else
    echo "  ✗ attr \"$key\" falhou: $resp"
  fi
}

echo ""
echo "[Custom Attributes — Contact]"
create_attr contact "Setor"           "setor"           "list" '["clinica","esteticista","consultorio","empresa_bemestar","outro"]'
create_attr contact "Timeline"        "timeline"        "list" '["curto_prazo","medio_prazo","longo_prazo","indefinido"]'
create_attr contact "Decisor único"   "decisor_unico"   "checkbox" ""
create_attr contact "Budget range"    "budget_range"    "text" ""
create_attr contact "Dor principal"   "dor_principal"   "text" ""

echo ""
echo "[Custom Attributes — Conversation]"
create_attr conversation "Origem"           "origem"           "list" '["whatsapp_inbound","instagram_dm","form_proativo","manual"]'
create_attr conversation "Qualification Score" "qualification_score" "number" ""
create_attr conversation "Outcome handoff"  "outcome_handoff"  "list" '["qualified","escalation_price","compliance","unqualified","lead_request"]'
create_attr conversation "Outcome call"     "outcome_call"     "list" '["ganhou","perdeu","follow_up","no_show"]'
create_attr conversation "Meeting URL"      "meeting_url"      "link" ""
create_attr conversation "Scheduled at"     "scheduled_at"     "date" ""

echo ""
echo "Seed Chatwoot concluído. Próximos passos manuais (UI):"
echo "  1. Configurar inbox WhatsApp Cloud (Settings → Inboxes → New)"
echo "  2. Configurar inbox Instagram (Settings → Inboxes → New)"
echo "  3. Configurar webhook outgoing (Settings → Integrations → Webhooks)"
echo "     → URL: \$N8N_URL/webhook/mariana-inbound-chatwoot"
echo "     → Events: message_created, conversation_updated"
echo "     → HMAC secret: gerar e salvar em settings.chatwoot_webhook_hmac_secret"
echo ""
echo "Depois, atualizar settings com IDs reais:"
echo "  UPDATE settings SET value = '\$INBOX_WHATSAPP_ID'::jsonb WHERE key = 'chatwoot_inbox_whatsapp_id';"
echo "  (e similar para inbox_instagram, teams, account_id)"
