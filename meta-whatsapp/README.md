# meta-whatsapp/

Configuração administrativa Meta WhatsApp Business API. **NÃO recebe webhook.** Chatwoot é quem recebe webhooks Meta — n8n nunca toca Meta direto para mensagens.

## Conteúdo

- `templates/*.json` — 7 templates HSM no formato Meta Graph API. Submetidos via `scripts/submit-meta-templates.sh`.
- (sem pasta `webhooks/` — n8n não recebe webhook Meta)

## Pré-requisitos humanos

Antes de submeter templates:
- Conta Meta Business ativa
- App Meta criado e em "Live mode" (não Development)
- WhatsApp Business API provisionada
- Phone Number ID + WABA ID em mãos
- System User Token permanente (não user token de desenvolvedor)

## Submeter templates

```bash
# Configurar env vars
export META_ADMIN_TOKEN="..."  # System User token com permissão whatsapp_business_messaging
export META_WABA_ID="..."

# Submeter todos
bash scripts/submit-meta-templates.sh
```

Cada template é submetido via:
```
POST https://graph.facebook.com/v20.0/{WABA_ID}/message_templates
Authorization: Bearer {META_ADMIN_TOKEN}
Content-Type: application/json

{body do .json}
```

## Checar status

```bash
curl -s "https://graph.facebook.com/v20.0/$META_WABA_ID/message_templates" \
  -H "Authorization: Bearer $META_ADMIN_TOKEN" | jq '.data[] | {name, status, language, category}'
```

Status:
- `PENDING` — aguardando review (24-48h típico)
- `APPROVED` — pronto pra uso em produção
- `REJECTED` — Meta recusou (motivo no `rejected_reason`). Revisar texto e re-submeter.
- `DISABLED` — admin desabilitou manualmente

## Após aprovação

1. Verificar que TODOS os 7 templates estão `APPROVED`
2. Validar que `template_name` no POST Chatwoot bate com o `name` do template Meta
3. `MARIANA_Followup_Scheduler` pode disparar fora janela 24h usando esses templates

## Renovação de token

System User Token Meta tem validade 60 dias. Renovar antes de expirar via Business Manager → System Users → editar → "Gerar novo token". Atualizar credencial Chatwoot E credencial n8n `mariana_meta_admin`.
