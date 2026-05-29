# RUNBOOK — Mariana

> Procedimentos operacionais. Para regras gerais leia `AGENTS.md`. Para arquitetura `ARCHITECTURE.md`. Para estado `tasks.md`.

## Sumário

- [Diagnóstico rápido](#diagnóstico-rápido)
- [Pausar Mariana em runtime](#pausar-mariana-em-runtime)
- [Pausar workflow específico](#pausar-workflow-específico)
- [Trocar credencial sem reimportar workflows](#trocar-credencial-sem-reimportar-workflows)
- [Erro em produção — primeira checagem](#erro-em-produção--primeira-checagem)
- [Reativar / pausar workflows via API n8n](#reativar--pausar-workflows-via-api-n8n)
- [Comutar Phone Number Meta (teste↔prod)](#comutar-phone-number-meta-testeprod)
- [Submeter / aprovar templates HSM Meta](#submeter--aprovar-templates-hsm-meta)
- [Renovar token Meta (60 dias)](#renovar-token-meta-60-dias)
- [Renovar OAuth Google Calendar](#renovar-oauth-google-calendar)
- [Re-ingestar RAG (one-shot script)](#re-ingestar-rag-one-shot-script)
- [Tabela settings — chaves operacionais](#tabela-settings--chaves-operacionais)
- [IDs n8n canônicos](#ids-n8n-canônicos)
- [Resposta a incident "Mariana respondeu errado"](#resposta-a-incident-mariana-respondeu-errado)
- [Resposta a incident "follow-up disparou template não aprovado"](#resposta-a-incident-follow-up-disparou-template-não-aprovado)
- [Resposta a incident "agendamento conflitou com horário Marco"](#resposta-a-incident-agendamento-conflitou-com-horário-marco)

---

## Diagnóstico rápido

Antes de mexer em qualquer coisa, rode em ordem:

```sql
-- 1. Mariana está habilitada globalmente?
SELECT value FROM settings WHERE key = 'ai_enabled_global';

-- 2. Quais workflows estão habilitados?
SELECT value FROM settings WHERE key = 'workflows_enabled';

-- 3. Últimas 50 errors?
SELECT created_at, payload FROM events
WHERE event_type = 'infra_error'
ORDER BY created_at DESC LIMIT 50;

-- 4. Health check último?
SELECT created_at, payload FROM events
WHERE event_type = 'health_check'
ORDER BY created_at DESC LIMIT 1;

-- 5. Distribuição owner_flow?
SELECT owner_flow, count(*) FROM conversations GROUP BY owner_flow;

-- 6. Follow-ups pendentes?
SELECT status, count(*) FROM follow_ups GROUP BY status;

-- 7. Agendamentos próximos?
SELECT scheduled_at, status FROM agendamentos
WHERE scheduled_at > now()
ORDER BY scheduled_at LIMIT 20;
```

## Pausar Mariana em runtime

**Kill switch global** (Mariana inteira para de responder, follow-ups param):

```sql
UPDATE settings SET value = 'false'::jsonb WHERE key = 'ai_enabled_global';
```

Para retomar:
```sql
UPDATE settings SET value = 'true'::jsonb WHERE key = 'ai_enabled_global';
```

**Pausar follow-up sem pausar inbound**:
```sql
UPDATE settings
SET value = jsonb_set(value, '{MARIANA_Followup_Scheduler}', 'false'::jsonb)
WHERE key = 'workflows_enabled';
```

## Pausar workflow específico

```sql
UPDATE settings
SET value = jsonb_set(value, '{MARIANA_Inbound_Chatwoot}', 'false'::jsonb)
WHERE key = 'workflows_enabled';
```

Workflows checam essa flag no primeiro node (Compute Gates). Mudança é runtime — sem precisar republicar.

## Trocar credencial sem reimportar workflows

Credenciais são por **nome** na UI n8n. Trocar valor da credencial atualiza todos os workflows que a referenciam automaticamente. Passos:

1. UI n8n → Credentials → editar credencial pelo nome (ex: `mariana_chatwoot_api`)
2. Trocar token / URL / etc.
3. Save. Workflows existentes pegam o novo valor na próxima execução.

**Não precisa republicar** workflows.

## Erro em produção — primeira checagem

```sql
SELECT
  created_at,
  payload->>'workflow_name' AS wf,
  payload->>'error_message' AS msg,
  payload->>'node_name' AS node
FROM events
WHERE event_type = 'infra_error'
  AND created_at > now() - interval '1 hour'
ORDER BY created_at DESC;
```

Padrões comuns:
- `access to env vars denied` → tem `$env.X` em algum node. Procurar e remover.
- `Postgres connection terminated unexpectedly` → session pooler caiu. Verificar Supabase status.
- `429 Too Many Requests` → rate limit (Meta Graph, Anthropic, OpenAI). Aguardar + retry com backoff.
- `Anthropic 5xx` → degradação Anthropic. Workflows com Claude vão falhar até voltar.
- `Chatwoot 401` → token expirado ou rotacionado. Atualizar credencial `mariana_chatwoot_api`.

## Reativar / pausar workflows via API n8n

```bash
# Listar workflows
curl -s "$N8N_API_URL/api/v1/workflows" -H "X-N8N-API-KEY: $N8N_API_KEY" | jq '.data[] | {id, name, active}'

# Ativar workflow específico
curl -s -X POST "$N8N_API_URL/api/v1/workflows/{id}/activate" -H "X-N8N-API-KEY: $N8N_API_KEY"

# Desativar
curl -s -X POST "$N8N_API_URL/api/v1/workflows/{id}/deactivate" -H "X-N8N-API-KEY: $N8N_API_KEY"
```

## Comutar Phone Number Meta (teste↔prod)

**Regra de ouro (lição Igor 7)**: nunca ter 2 inboxes Chatwoot ligadas ao mesmo Phone Number Meta. Comutar = editar a MESMA inbox.

Passos:
1. UI Chatwoot → Settings → Inboxes → editar inbox WhatsApp Cloud
2. Trocar **Phone Number ID** e **System User Access Token**
3. Salvar
4. Validar enviando msg de teste pela UI Chatwoot → chega no celular novo
5. Confirmar que celular antigo NÃO recebe mais nada

**Não trocar URL do webhook Chatwoot→n8n.** n8n é agnóstico ao Phone Number — recebe webhook Chatwoot independente.

## Submeter / aprovar templates HSM Meta

Os 6 textos canônicos vivem em `docs/templates-hsm/*.md` (1 por template). Os JSONs prontos pra submissão vivem em `meta-whatsapp/templates/*.json`.

```bash
# Submeter todos (idempotente — Meta valida nome único)
bash scripts/submit-meta-templates.sh

# Listar status
curl -s "https://graph.facebook.com/v20.0/$WABA_ID/message_templates" \
  -H "Authorization: Bearer $META_ADMIN_TOKEN" | jq '.data[] | {name, status, language}'
```

Status possíveis:
- `PENDING` — aguardando review Meta
- `APPROVED` — pronto pra uso
- `REJECTED` — Meta recusou (motivo no `rejected_reason`)
- `DISABLED` — admin desabilitou

**Após aprovação**, o `MARIANA_Followup_Scheduler` consegue enviar fora janela 24h. Antes não.

### Formato do POST Chatwoot para enviar HSM

```bash
curl -X POST "https://chatwoot.example.com/api/v1/accounts/$CW_ACCOUNT_ID/conversations/$CONV_ID/messages" \
  -H "api_access_token: $CW_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "content": "string ignored para HSM",
    "template_params": {
      "name": "followup_d1",
      "category": "MARKETING",
      "language": "pt_BR",
      "processed_params": {
        "body": {
          "1": "{nome_lead}"
        }
      }
    }
  }'
```

(Sintaxe pode variar com versão Chatwoot — validar via experimento na fase de pré-prod.)

## Renovar token Meta (60 dias)

System User Token tem validade 60d. Após dia 50, Health Check deve alertar:

```sql
INSERT INTO events (event_type, payload)
VALUES ('infra_warn', '{"warn": "meta_token_expires_in_days", "value": 7}');
```

Renovação:
1. Meta Business Manager → System Users → editar Marco (ou system user da Alma) → "Gerar novo token"
2. Atualizar credencial Chatwoot (UI Chatwoot → editar inbox WhatsApp Cloud → trocar token)
3. Atualizar credencial n8n `mariana_meta_admin` (apenas se for o mesmo system user)

## Renovar OAuth Google Calendar

Refresh token de OAuth Google Calendar pode revogar se Marco trocar senha ou desautorizar o app. Sinal: `Calendar API 401`.

Renovação:
1. UI n8n → Credentials → `mariana_google_calendar` → "Connect" (re-autorizar)
2. Marco aprova no popup OAuth
3. Refresh token novo é salvo automaticamente

## Re-ingestar RAG (one-shot script)

Quando o corpus em `rag/corpus/` mudar (Alma atualizou serviços, política, FAQ):

```bash
bash scripts/ingest-rag.sh
```

Comportamento:
- TRUNCATE `rag_knowledge_base`
- Lê todos `.md` em `rag/corpus/`
- Splitter por seções (h2 ou ~500 tokens)
- Embed via OpenAI text-embedding-3-small
- INSERT batch
- Validar: `SELECT count(*) FROM rag_knowledge_base` deve bater com o esperado

**Atenção**: re-ingestão é destrutiva. Backup antes se quiser preservar histórico.

## Tabela settings — chaves operacionais

```sql
-- Listar todas com valores atuais
SELECT key, value, jsonb_typeof(value) AS type FROM settings ORDER BY key;

-- Mudar limit de turnos antes de forçar handoff
UPDATE settings SET value = '30'::jsonb WHERE key = 'max_mariana_turns';

-- Desligar áudios TTS (kill switch)
UPDATE settings SET value = 'false'::jsonb WHERE key = 'enable_tts';

-- Atualizar business hours
UPDATE settings SET value = '{"start": "08:00", "end": "19:00", "tz": "America/Sao_Paulo", "days": [1,2,3,4,5]}'::jsonb
WHERE key = 'business_hours';

-- Adicionar feriado
UPDATE settings SET value = (
  SELECT value || '["2026-12-25"]'::jsonb FROM settings WHERE key = 'holidays'
)
WHERE key = 'holidays';
```

## IDs n8n canônicos

Tabela viva. Preencher após criação de cada workflow.

| Workflow | n8n ID | URL webhook (se aplicável) |
|---|---|---|
| MARIANA_Error_Logger | TBD | — |
| MARIANA_Health_Check | TBD | — |
| MARIANA_Tool_Chatwoot_Sync | TBD | — |
| MARIANA_Agent | TBD | — |
| MARIANA_Calendar_Booker | TBD | — |
| MARIANA_Inbound_Chatwoot | TBD | `$N8N_URL/webhook/mariana-inbound-chatwoot` |
| MARIANA_Inbound_Form | TBD | `$N8N_URL/webhook/mariana-inbound-form` |
| MARIANA_Followup_Scheduler | TBD | — |
| MARIANA_TEST_Failing_Workflow | TBD | — |
| MARIANA_TEST_Trampoline | TBD | — |

## Chatwoot — erro "Account limit exceeded" ao criar inbox

**Sintoma**: ao tentar criar uma inbox (qualquer tipo: WhatsApp Cloud, Instagram, etc.), Chatwoot retorna `Account limit exceeded. Upgrade to a higher plan`.

**Causa real**: NÃO é limit de uso. É a `installation_config` `ACCOUNT_INBOXES_LIMIT` setada em valor baixo (ou `0`). A função em `app/helpers/api/v1/inboxes_helper.rb#validate_limit` compara `account.inboxes.count >= account.usage_limits[:inboxes]` — quando limit é 0, qualquer count satisfaz e bloqueia.

**Onde NÃO está**: tela de Features da account (essa só liga/desliga features tipo `channel_facebook`, `channel_instagram` — não tem `channel_whatsapp` aqui). Não é env var no Portainer.

**Onde está**: tabela `installation_configs` no DB do Chatwoot. Edita via:

1. **Super Admin → Settings → General** (UI)
2. **OU via SQL no postgres do Chatwoot**:
   ```sql
   -- Diagnóstico
   SELECT name, value FROM installation_configs
   WHERE name IN ('ACCOUNT_INBOXES_LIMIT', 'ACCOUNT_AGENTS_LIMIT');

   -- Remover limit (volta pro default ChatwootApp.max_limit, geralmente alto)
   DELETE FROM installation_configs WHERE name = 'ACCOUNT_INBOXES_LIMIT';

   -- OU setar valor alto
   UPDATE installation_configs SET value = '--- 1000\n' WHERE name = 'ACCOUNT_INBOXES_LIMIT';
   ```

**Tested**: 2026-05-28 na account Alma (id 1) — bloqueava criação de inbox WhatsApp Cloud com 0 inboxes existentes. Resolvido após ajustar `ACCOUNT_INBOXES_LIMIT`.

---

## Resposta a incident "Mariana respondeu errado"

**Procedimento de contenção imediata** (lição Igor 2026-05-18):

```sql
-- 1. Pausa Mariana inteira
UPDATE settings SET value = 'false'::jsonb WHERE key = 'ai_enabled_global';

-- 2. Identifica leads atingidos
SELECT c.phone, c.name, conv.chatwoot_conversation_id, m.created_at
FROM messages m
JOIN conversations conv ON conv.id = m.conversation_id
JOIN contacts c ON c.id = conv.contact_id
WHERE m.role = 'assistant'
  AND m.created_at > '2026-XX-XX HH:MM:SS'  -- janela do incident
ORDER BY m.created_at;

-- 3. Para cada lead atingido erroneamente: flipar owner_flow + label override
UPDATE conversations
SET owner_flow = 'human_daytime', human_locked = true, ai_enabled = false
WHERE id IN (...);

-- 4. INSERT incident event
INSERT INTO events (event_type, payload)
VALUES ('incident', '{"kind": "wrong_response", "leads_affected": [...]}');
```

**Pós-contenção**:
- Identifique qual das 3 camadas de defesa falhou
- Notifique Marco para responder manualmente aos leads atingidos
- Análise root cause: verificar `events` minutos antes da resposta errada
- Corrigir o gate falho ANTES de reativar `ai_enabled_global`

## Resposta a incident "follow-up disparou template não aprovado"

Causa típica: HSM submetido foi REJECTED mas `MARIANA_Followup_Scheduler` ainda tem a key cadastrada.

```sql
-- 1. Pausar follow-ups
UPDATE settings
SET value = jsonb_set(value, '{MARIANA_Followup_Scheduler}', 'false'::jsonb)
WHERE key = 'workflows_enabled';

-- 2. Verificar status dos templates
-- (chamar Meta API — comando em "Submeter / aprovar templates HSM Meta")

-- 3. Remover template inválido de followup_template_keys
UPDATE settings
SET value = jsonb_set(value, '{d7}', '"followup_d7_v2"'::jsonb)
WHERE key = 'followup_template_keys';

-- 4. Re-submeter template novo, aguardar APPROVED, reativar scheduler
```

## Resposta a incident "agendamento conflitou com horário Marco"

Causa típica: Marco editou evento manualmente no Calendar (fora n8n) e webhook event_updated ainda não está implementado (backlog).

Contenção:
1. Identificar agendamento via `SELECT * FROM agendamentos WHERE calendar_event_id = '...';`
2. Comparar com Google Calendar atual (UI)
3. Se houver conflito: `UPDATE agendamentos SET status = 'cancelled'` + notificar lead manualmente via Marco
4. Adicionar webhook event_updated ao backlog priorizado
