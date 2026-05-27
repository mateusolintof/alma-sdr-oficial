# chatwoot/scripts/

Scripts de configuração do Chatwoot. Todos via API pública (`api_access_token`).

## Scripts

- `seed-chatwoot.sh` — TODO (Fase 4). Cria via API:
  - 2 inboxes (WhatsApp Cloud + Instagram) — placeholder; configuração final via UI Chatwoot
  - 5 teams (`atendimento marco`, `mariana ativa`, `handoff aguardando marco`, `agendado`, `nao qualificado`)
  - 12 labels com cores (ver `docs/ARCHITECTURE.md` seção 4 — Labels canônicas)
  - Custom attributes em `contacts` e `conversations` (ver lista em `seed-chatwoot.sh` quando implementado)

## Webhook outgoing

Após seed:
1. Chatwoot Settings → Integrations → Webhooks
2. New webhook:
   - URL: `$N8N_URL/webhook/mariana-inbound-chatwoot` (capturado de `RUNBOOK.md` → IDs n8n canônicos)
   - Subscribe to: `message_created`, `conversation_updated`
   - HMAC secret: gerar valor, salvar em `settings.chatwoot_webhook_hmac_secret`

Workflow `MARIANA_Inbound_Chatwoot` valida HMAC no primeiro node antes de processar.

## Validação

```bash
# Listar inboxes
curl -s "$CHATWOOT_URL/api/v1/accounts/$ACCOUNT_ID/inboxes" \
  -H "api_access_token: $TOKEN" | jq '.data | map({id, name, channel_type})'

# Listar teams
curl -s "$CHATWOOT_URL/api/v1/accounts/$ACCOUNT_ID/teams" \
  -H "api_access_token: $TOKEN" | jq '.[] | {id, name}'

# Listar labels
curl -s "$CHATWOOT_URL/api/v1/accounts/$ACCOUNT_ID/labels" \
  -H "api_access_token: $TOKEN" | jq '.payload | map({title, color})'
```
