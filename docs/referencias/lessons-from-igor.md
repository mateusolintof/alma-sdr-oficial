# Lessons from Instituto Dr. Igor — Destilação das 13 lições

> Projeto irmão `Instituto-Igor/` está em `/Users/mateusolintof/Projetos/Convert/Produção/Instituto-Igor/`. Use APENAS para entender padrões técnicos. Nunca copie regras comerciais, prompts, IDs, telefones ou conteúdo médico do Igor.

O Igor passou por (a) incident 2026-05-18 em que a Alice (agente do Igor) respondeu erroneamente a 6 pacientes existentes, e (b) consolidação de 13 → 7 workflows pós over-engineering. As 13 lições abaixo são as conclusões aplicáveis dia 0 no projeto Mariana.

---

## Lição 1 — Proibido `$env.X` e `$vars.X` em workflows

**O que aconteceu**: Igor tentou usar `={{ $env.EVOLUTION_API_URL }}` em nodes HTTP. Container n8n no EasyPanel tem `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` por default — workflow falha em runtime com `[ERROR: access to env vars denied]`. `$vars` é Enterprise-only, também não funciona.

**Aplicação Mariana**:
- Credenciais sensíveis: por nome na UI n8n (cada credencial = 1 nome canônico — `mariana_*`)
- Configs de negócio: tabela `settings` no Supabase (key text PK, value jsonb)
- IDs / URLs fixos: hardcoded no parâmetro do node
- URLs dinâmicas (multi-instância): expressão `={{ $('...').first().json.x }}`

**Validação**: antes de publicar qualquer workflow, grep por `$env\.` e `$vars\.` no `.sdk.ts` E no `.json` export. Hits = bug bloqueador.

---

## Lição 2 — Proibido UPDATE direto no banco do Chatwoot

**O que aconteceu**: Igor (e ASX antes dele) testou `UPDATE conversations SET assignee_id = ...` direto no Postgres do Chatwoot via session pooler. Funciona, mas (a) bypassa lógica de assignment do Chatwoot (notifications, audit), (b) quebra em upgrades do Chatwoot (schema muda), (c) gera inconsistências entre UI e DB.

**Aplicação Mariana**: 100% via API pública.
- Labels: `GET /conversations/{id}` (lê current) + merge + `POST /conversations/{id}/labels`
- Custom attrs: `PATCH /conversations/{id}/custom_attributes`
- Assignee: `POST /conversations/{id}/assignments` com `assignee_id` ou `team_id`
- Private note: `POST /conversations/{id}/messages` com `private: true`

Tudo concentrado no callable `MARIANA_Tool_Chatwoot_Sync`.

---

## Lição 3 — errorWorkflow target em TODOS workflows

**O que aconteceu**: Igor não tinha error logging centralizado nas primeiras semanas. Bugs em produção eram debugados via "consulta às últimas execuções" no UI n8n — lento e dependente de retenção (n8n só guarda N dias).

**Aplicação Mariana**:
- `MARIANA_Error_Logger` é o **primeiro** workflow criado, tipo `errorTrigger`, INSERT em `events('infra_error')`
- Todo workflow MARIANA_* tem `settings.errorWorkflow = '<MARIANA_Error_Logger_ID>'` no PUT
- Validação pré-publicação: erro proposital via `MARIANA_TEST_Failing_Workflow` confirma que captura chega em `events`

---

## Lição 4 — Defesa em profundidade do gate "lead novo"

**O que aconteceu** (incident 2026-05-18 do Igor):

Cascata de 5 erros:
1. Webhook duplo Evolution ativo (convert-teste + dr.igor) — msg real chegou em ambos
2. dr.igor recebeu msg de pacientes existentes
3. `settings.holidays=["2026-05-18"]` forçou "after-hours" o dia inteiro
4. Gate único `journey_started_at IS NULL` retornou true (pacientes velhos sem row em `conversations`)
5. Sem query Chatwoot antes de ativar Alice → respondeu 6 pacientes existentes

**Aplicação Mariana — 3 camadas dia 0**:

| Camada | Onde mora | O que faz |
|---|---|---|
| 1. Backfill | `supabase/migrations/010_backfill_chatwoot.sql` | Cria row em `conversations` pra cada conv Chatwoot existente: `owner_flow='human_daytime'`, `ai_enabled=false`, `human_locked=true`, `journey_started_at=conv.created_at`. NO-OP se inbox nova. |
| 2. Runtime | Node `Query Chatwoot History` em `MARIANA_Inbound_Chatwoot` | GET `/conversations/{conv_id}/messages` filtra outgoing humanas. Se count > 0 → bloqueia |
| 3. Label | Node `Compute Gates` | Conv com label `ai_disabled`, `atendimento_humano`, `agendado` → bloqueia independente de Supabase |

**Qualquer camada falhando bloqueia.** Princípio: "lead novo" precisa do voto unânime das 3 camadas. Falsos positivos (responder paciente existente) custam muito mais que falsos negativos (não responder lead novo de verdade — humano repesca).

---

## Lição 5 — `owner_flow` ENUM em `conversations` dia 0

**O que aconteceu**: Igor adicionou `owner_flow` ENUM como migration 014 (retrofit). Antes disso, o gate de "quem está com a conversa" era heurístico baseado em `ai_enabled` boolean + `human_locked` boolean + label Chatwoot. Difícil de raciocinar.

**Aplicação Mariana — dia 0**:

```sql
CREATE TYPE owner_flow AS ENUM (
  'ai_active',          -- Mariana qualificando
  'human_daytime',      -- Marco assumiu manualmente
  'handoff_marco',      -- Pós-handoff aguardando Marco
  'ai_unqualified',     -- Lead não-ICP, follow-ups esgotados
  'opt_out',            -- Lead pediu parar
  'agendado',           -- Call agendada
  'compliance_hold'     -- Conteúdo sensível detectado
);
```

Gate `MARIANA_Inbound_Chatwoot`: só processa se `owner_flow IN ('ai_active', NULL)`. Caso contrário, bloqueia.

---

## Lição 6 — Webhook reativo, não pg_notify

**O que aconteceu**: Igor desenhou sync Supabase → Chatwoot via `pg_notify` + listener n8n. Funcionou em dev. Em produção (Supabase Cloud), notificações **falham silenciosamente** sob carga ou em reconexão. Chatwoot ficava desatualizado sem warning.

**Aplicação Mariana**:
- Sync Chatwoot → Supabase: webhook Chatwoot → `MARIANA_Inbound_Chatwoot` → espelha em `messages` table
- Sync Supabase → Chatwoot: **chamadas explícitas** ao callable `MARIANA_Tool_Chatwoot_Sync` dentro de cada workflow que muta dado (Agent, Calendar_Booker, Followup_Scheduler)
- **PROIBIDO pg_notify** em qualquer workflow

---

## Lição 7 — 1 webhook ativo por vez (lição do incident)

**O que aconteceu**: erro 1 do incident 2026-05-18. Igor tinha duas instâncias Evolution (`dr.igor` para prod, `convert-teste` para staging), ambas com webhook configurado apontando para n8n. Quando entrou msg real do número de produção, ela disparou workflow tanto em prod quanto em teste — Alice respondeu pelo número de teste.

**Aplicação Mariana**:
- Comutar Phone Number Meta entre teste e prod = editar a MESMA inbox Chatwoot (UI Chatwoot → trocar Phone Number ID + token), nunca criar 2 inboxes
- Validação: ao trocar, enviar msg do celular novo → deve chegar. Enviar do celular antigo → não deve chegar
- Webhook Chatwoot → n8n é único e fixo, independente do Phone Number subjacente
- Documentar em `RUNBOOK.md` (já feito)

---

## Lição 8 — Redis batching pattern

**O que aconteceu**: lead manda 5 msgs em sequência rápida (típico WhatsApp). Sem batching, n8n dispara 5 invocações do agente, cada uma com contexto parcial. Resposta caótica.

**Aplicação Mariana** (mesmo pattern do Igor/ASX):

```
1. Push: RPUSH redis_key payload (chave = `mariana:batch:{conv_id}`)
2. Wait: 3 segundos (n8n Wait node)
3. Get: LRANGE 0 -1 redis_key
4. Parse: agrega todos os payloads em um único turno
5. Last Message Check: se já tem worker ativo processando (key existe + TTL > 0), aborta
6. Delete: DEL redis_key após processar
```

TTL da key = 30s. Se workflow trava, key expira sozinha.

---

## Lição 9 — Callables com pattern `Validate → Logic → Response`

**O que aconteceu**: Igor tinha callables sem validação de input — workflows chamantes mandavam payload errado, callable crashava sem msg clara. Debug difícil.

**Aplicação Mariana**:

Toda callable (`MARIANA_Tool_Chatwoot_Sync`, `MARIANA_Agent`, `MARIANA_Calendar_Booker`) tem estrutura:

1. **executeWorkflowTrigger** com schema JSON declarado de input
2. **Validate Input**: Code node que verifica required fields, types, enums. Se inválido: throw error com msg clara (vai pro errorWorkflow)
3. **Logic**: branches por ação
4. **Success Response**: `respondToWebhook` ou retorna JSON consistente: `{ok: true, data: {...}, telemetry: {duration_ms, ...}}`

Caller espera esse formato. Falha de schema → caller sabe lidar.

---

## Lição 10 — Health Check com snapshot SQL

**O que aconteceu**: Igor não tinha visão proativa de "está tudo OK?". Erros eram percebidos só quando lead reclamava ou Marco notava.

**Aplicação Mariana**:

`MARIANA_Health_Check` (schedule `*/10 * * * *`):

1. Ping 7 serviços via GET simples:
   - Chatwoot `/api/v1/accounts/{id}` → status 200?
   - Meta Graph `/me` → status 200?
   - Supabase Postgres → `SELECT 1`
   - OpenAI `/v1/models` → status 200?
   - Anthropic `/v1/models` → status 200?
   - ElevenLabs `/v1/voices` → status 200?
   - Google Calendar `/calendars/primary` → status 200?
2. Snapshot SQL — métricas operacionais:
   ```sql
   SELECT count(*) FROM events WHERE event_type = 'infra_error' AND created_at > now() - interval '1 hour';
   SELECT count(*) FROM messages WHERE created_at > now() - interval '1 hour';
   SELECT owner_flow, count(*) FROM conversations WHERE updated_at > now() - interval '1 hour' GROUP BY owner_flow;
   ```
3. INSERT em `events('health_check', payload)`. Payload tem latência de cada serviço + métricas.
4. Se algum serviço fora ou métrica anômala → INSERT também em `events('infra_warn', payload)`.

---

## Lição 11 — Status `'sending'` não existe em filas

**O que aconteceu**: Igor inicialmente desenhou campaign_contacts com status `'sending'` (transient enquanto envio em curso). Esqueceu de adicionar no CHECK constraint do Postgres. UPDATE falhou em runtime — campanha quebrou.

**Aplicação Mariana** (e em qualquer fila futura):

`follow_ups.status` CHECK constraint:
```sql
CHECK (status IN ('scheduled', 'in_progress', 'sent', 'failed', 'cancelled'))
```

Estados transient: `'in_progress'` (não `'sending'`). Documentado em AGENTS.md também.

---

## Lição 12 — SQL sempre parametrizado

**O que aconteceu**: Igor escreveu `WHERE phone = '{{ $json.phone }}'` em node Postgres. Lead com aspas no input → SQL injection (felizmente lead benigno). Logs revelaram.

**Aplicação Mariana**:

Toda node Postgres usa `queryReplacement` (n8n nativo):
- Query: `WHERE phone = $1`
- queryReplacement: `={{ $json.phone }}`

Code review block-list: nenhum `${` ou `{{ }}` dentro de strings SQL.

---

## Lição 13 — URL dinâmica multi-instância via expressão

**O que aconteceu**: Igor tem dois ambientes Evolution. Hardcoding da URL forçava criar 2 versões do workflow (uma por instância) — manutenção dobrada.

**Aplicação Mariana**: relevante se houver inbox Chatwoot de teste E de prod separadas (e workflows precisarem dispatchar a inbox correta).

Pattern:
- Node "Extrair Campos" extrai inbox_id do payload
- Próximos nodes usam URL hardcoded (Chatwoot é um só) mas dispatcham conteúdo conforme inbox_id

Não há expectativa de dois Chatwoots — Chatwoot é único. Mas a regra fica: hardcode URLs apenas quando há 1 instância. Mais de uma → expressão dinâmica.

---

## Padrões adicionais herdados da ASX/Igor (não numerados mas críticos)

- **Postgres Chat Memory n8n**: usa o LangChain Memory node nativo — não reimplementar buffer manualmente
- **Whisper para áudio**: OpenAI Whisper para transcrição. Fallback "não consegui entender" se vazio
- **Vision para imagem**: OpenAI GPT-5-mini Vision (ou similar) só para classificar conteúdo sensível, não interpretar
- **respondToWebhook ack rápido**: webhook receivers fazem ack 200 imediato. Processamento pesado em paralelo (n8n auto-encadeia)
- **INSERT events em todo ponto crítico**: handoff, qualified, opt_out, scheduled, infra_error, infra_warn — audit log é gratuito e salva debugging
- **idempotência via UNIQUE constraints**: `message_id` UNIQUE em `messages` impede duplo processamento se webhook chegar 2x
- **TIMESTAMPTZ sempre**: `created_at TIMESTAMPTZ DEFAULT now()`. Timezone é America/Sao_Paulo em settings, mas SQL guarda UTC

---

## Referência viva do Igor (NÃO modificar)

Arquivos no projeto irmão que você pode ler para entender padrões concretos:
- `/Users/mateusolintof/Projetos/Convert/Produção/Instituto-Igor/AGENTS.md`
- `/Users/mateusolintof/Projetos/Convert/Produção/Instituto-Igor/docs/ARCHITECTURE.md`
- `/Users/mateusolintof/Projetos/Convert/Produção/Instituto-Igor/docs/RUNBOOK.md`
- `/Users/mateusolintof/Projetos/Convert/Produção/Instituto-Igor/n8n/workflows/IGOR_Inbound.sdk.ts`
- `/Users/mateusolintof/Projetos/Convert/Produção/Instituto-Igor/n8n/workflows/IGOR_04_Tool_Labels_Attributes.sdk.ts`
- `/Users/mateusolintof/Projetos/Convert/Produção/Instituto-Igor/supabase/migrations/014_conversations_owner_flow.sql`

**Lembre-se**: padrões técnicos, sim. Regras comerciais, prompts, telefones, conteúdo médico — não.
