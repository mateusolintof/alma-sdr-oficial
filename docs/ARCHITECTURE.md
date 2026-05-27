# Mariana — Arquitetura do Sistema

> Documento técnico vivo. Para regras de trabalho, leia `AGENTS.md`. Para estado vivo e fases, `tasks.md`. Para procedimentos operacionais, `RUNBOOK.md`.

## 1. Visão geral

A **Mariana** é uma SDR conversacional operada pela Agência Alma. Atua 24/7 em 3 canais inbound:

1. **WhatsApp** — via inbox Chatwoot tipo "WhatsApp Cloud" (Chatwoot fala Meta Cloud API nativamente)
2. **Instagram DM** — via inbox Chatwoot tipo "Instagram" (Chatwoot fala Meta Graph nativamente)
3. **Formulário externo** — webhook direto pro n8n, que cria contato+conversa Chatwoot via API

Função: qualificar lead em até 5 perguntas, agendar call de 45min no Google Calendar de Marco (único humano operador), manter cadência de follow-up D+1/D+3/D+7/mensal, fazer handoff em casos qualified/compliance/escalation.

Persona Mariana é **humana profissional** (não declara IA). Risco regulatório aceito conscientemente — handoff obrigatório se cliente questionar identidade 2x.

## 2. A Agente Mariana

### Objetivo
Qualificar leads ICP (Agência Alma — clínicas, dermatos, ortopedistas, empresas de bem-estar) e agendar reunião de descoberta com Marco. Quando lead não-ICP ou pede humano direto, faz handoff sem desperdiçar tempo do prospect.

### Personalidade
- Profissional consultiva, tom direto, perguntas abertas.
- Não usa jargão de IA ("processando sua solicitação"). Fala como SDR humana.
- Áudios TTS via ElevenLabs em momentos-chave (boas-vindas, confirmação, follow-up D+1) para reforçar persona.
- Quando questionada sobre identidade: redireciona naturalmente. 2x → handoff.

### Tools (callable dentro de `MARIANA_Agent`)

| Tool | Comportamento |
|---|---|
| `schedule_meeting` | Aciona `MARIANA_Calendar_Booker` — FreeBusy Marco, propõe 3 slots, persiste agendamento |
| `mark_qualified` | UPDATE `leads` com score + observação + tag jornada |
| `request_handoff_marco` | UPDATE `conversations.owner_flow`, label `handoff_done`, private note Chatwoot, transfere team |
| `set_label_and_attr` | Aciona `MARIANA_Tool_Chatwoot_Sync` — merge labels + PATCH custom_attrs |
| `update_summary` | UPSERT `conversation_summaries` (memória camada 2) a cada 8-10 turnos |
| `set_fact` | INSERT/UPDATE `lead_facts` (memória camada 3, key/value/confidence/source_msg_id) |
| `enrich_async` | Fire-and-forget — atualiza `enriquecimento` com dados de Meta Ads Library / Google Maps / Instagram Graph |

## 3. Stack de serviços

| Componente | Provider | Função |
|---|---|---|
| n8n | self-hosted EasyPanel | Orquestração de workflows |
| Chatwoot | self-hosted EasyPanel | **Transport único** — recebe Meta, envia Meta, espelha tudo na UI Marco |
| Supabase | Cloud | Postgres + pgvector — estado, memória, RAG |
| Redis | embarcado no n8n | Batching de mensagens fragmentadas |
| Meta Cloud API | Meta | WhatsApp Business (acessada APENAS via Chatwoot ou para gerenciar HSMs) |
| Meta Graph API | Meta | Instagram (acessada APENAS via Chatwoot) |
| Google Calendar API | Google | FreeBusy + create events do Marco |
| OpenAI | OpenAI | Embeddings text-embedding-3-small (RAG) + Whisper (transcrição) |
| Anthropic | Anthropic | Claude Sonnet 4.6 — cérebro |
| ElevenLabs | ElevenLabs | TTS — voz Mariana em áudios WhatsApp |

**Fluxo de uma mensagem WhatsApp inbound** (resumo):
```
Lead manda msg via WhatsApp
  → Meta Cloud API recebe
  → Chatwoot (inbox WhatsApp Cloud) recebe via webhook Meta nativo
  → Chatwoot cria/atualiza contact + conversation
  → Chatwoot dispara webhook message_created → n8n
  → MARIANA_Inbound_Chatwoot processa (gates, batching, mídia, agent)
  → MARIANA_Agent gera resposta + ações
  → MARIANA_Inbound_Chatwoot envia resposta via POST /conversations/{id}/messages (Chatwoot)
  → Chatwoot envia via Meta Cloud API
  → Lead recebe
```

## 4. Inbox Chatwoot + Teams

### Inboxes
1. **WhatsApp Cloud** — Phone Number ID Meta + WABA + System User Token. Chatwoot é o cliente oficial.
2. **Instagram** — Page Instagram conectada via Meta App. Chatwoot recebe DMs via Graph.

Não usar inbox tipo "API channel" para WhatsApp/IG — força n8n a criar conversas manualmente (caminho que quebra, lição Igor).

### Teams (criados via `scripts/seed-chatwoot.sh`)

| Team | Quando o lead vai pra cá |
|---|---|
| `atendimento marco` | Lead com jornada Marco em andamento OU em horário comercial com handoff já tendo acontecido |
| `mariana ativa` | Lead novo, Mariana qualificando |
| `handoff aguardando marco` | Pós-handoff Mariana (`qualified`, `compliance`, `escalation`) fora do horário Marco |
| `agendado` | Lead com call agendada — Marco gerencia |
| `nao qualificado` | Pós-handoff Mariana (`unqualified`) |

### Labels canônicas (12)

| Label | Significado |
|---|---|
| `mariana_ativa` | Mariana está qualificando |
| `qualificado` | Mariana marcou como ICP, qualificação completa |
| `agendado` | Call agendada |
| `handoff_done` | Pós-handoff |
| `ai_disabled` | Forçar Mariana a NÃO responder (override manual) |
| `atendimento_humano` | Marco assumiu manualmente (Check IA Match) |
| `opt_out` | Lead pediu pra parar |
| `compliance_hold` | Conteúdo sensível detectado |
| `unqualified` | Não é ICP |
| `pos_call` | Marco marcou pós-call (trigger fluxo pós-call) |
| `nurture` | Lead frio em cadência longa |
| `escalation_price` | Lead pediu condição fora alçada Mariana |

## 5. Workflows ativos

Ver `AGENTS.md` seção "Nomes canônicos dos workflows". Resumo:

- 2 sempre ativos: `MARIANA_Error_Logger`, `MARIANA_Health_Check`
- 3 callables: `MARIANA_Tool_Chatwoot_Sync`, `MARIANA_Agent`, `MARIANA_Calendar_Booker`
- 2 receptores: `MARIANA_Inbound_Chatwoot` (único webhook mensagens), `MARIANA_Inbound_Form`
- 1 schedule: `MARIANA_Followup_Scheduler`
- 2 helpers de teste (desativados em prod)

## 6. Fluxo Inbound — gates de bloqueio determinísticos

Ordem de avaliação no `MARIANA_Inbound_Chatwoot`. **Qualquer gate falhar → não chama o agente.**

```
1. Validate HMAC do webhook Chatwoot (setting chatwoot_webhook_hmac_secret)
2. Validate payload schema (message_created OU conversation_updated)
3. Branch por evento:
   - message_created → continue
   - conversation_updated → check label change (pos_call?) → side-effect → return
4. Branch por message_type:
   - incoming (lead) → continue
   - outgoing (bot OU Marco) → Check IA Match → side-effect → return
5. Kill switch global: settings.ai_enabled_global == true?
6. Workflow enabled: settings.workflows_enabled.MARIANA_Inbound_Chatwoot == true?
7. Opt-out gate: contacts.do_not_contact == false?
8. Owner flow gate: conversations.owner_flow IN ('ai_active', NULL)?
9. ⚠️ DEFESA EM PROFUNDIDADE — gate "lead novo" (3 camadas):
   a. Backfill check: conversations.journey_started_at IS NULL (camada 1)
   b. Runtime check: GET Chatwoot history — 0 msgs outgoing humanas (camada 2)
   c. Label check: conv sem ai_disabled/atendimento_humano/agendado (camada 3)
10. Business hours / holiday check (settings.business_hours, settings.holidays)
11. Janela 24h Meta (settings.meta_24h_window_grace_seconds)
12. Redis batching: Push → Wait 3s → Get → Parse → Last? → Delete

→ Se todos passaram: chama MARIANA_Agent callable
```

## 7. Memória 3 camadas

Conversas Mariana podem durar semanas (follow-up D+30). Buffer simples não basta.

| Camada | Storage | Conteúdo | Quando carrega |
|---|---|---|---|
| 1. Buffer ativo | `memoryPostgresChat` n8n (LangChain nativo) | Últimas 25 mensagens da conversa | Toda invocação do agente |
| 2. Summary evolutivo | tabela `conversation_summaries` (Supabase) | Sumarização agregada da conversa (atualizada via tool `update_summary` a cada 8-10 turnos) | Quando buffer cobre <50% da conversa total |
| 3. Lead facts | tabela `lead_facts` (Supabase) | Fatos estruturados key/value/confidence (orçamento, timeline, decisor, dor principal, etc.) | Sempre no system prompt do agente |

**Chave cross-canal**: `contact_id`. Mesmo lead em WhatsApp + IG compartilha `conversation_summaries` + `lead_facts`. Buffer é por conversa (distinto).

## 8. RAG

- 42 chunks (corpus em `rag/corpus/`, gitignored — conteúdo proprietário da Alma)
- Embeddings: OpenAI `text-embedding-3-small` (dim 1536)
- Index: pgvector ivfflat
- Top-k=5 retrieval **dentro do MARIANA_Agent** — NÃO via tool exposta ao Claude (decisão D19 — custo + determinismo)
- Min similarity threshold: `settings.rag_min_similarity` (default 0.75)
- Chunks com similarity < threshold descartados — telemetria `rag_low_similarity_count` no Health Check

## 9. Sistema de Handoff Marco

Tool `request_handoff_marco` chamada pelo agente Mariana. Outcomes:

| Outcome | Comportamento |
|---|---|
| `qualified` | Lead ICP qualificado mas não quis agendar agora — Marco contata em janela comercial |
| `escalation_price` | Lead pediu desconto/condição fora alçada Mariana |
| `compliance` | Conteúdo médico/jurídico/financeiro sensível detectado |
| `unqualified` | Não é ICP, mas pediu humano explicitamente |
| `lead_request` | Lead questionou identidade 2x ou pediu humano |

Side-effects determinísticos:
1. `conversations.ai_enabled=false`
2. `conversations.human_locked=true`
3. `conversations.owner_flow` muda para `handoff_marco` (ou `ai_unqualified` / `compliance_hold` conforme outcome)
4. Label `handoff_done` aplicada via `MARIANA_Tool_Chatwoot_Sync`
5. Private note Chatwoot com resumo + razão (POST `/conversations/{id}/messages` com `private=true`)
6. Conversation transferida pro team correto
7. INSERT `events('handoff_complete', {outcome, reason})`

Após handoff, gate `owner_flow` no `MARIANA_Inbound_Chatwoot` impede Mariana de responder.

## 10. Agendamento Google Calendar

Tool `schedule_meeting` aciona `MARIANA_Calendar_Booker`:

1. FreeBusy: lista slots disponíveis Marco nos próximos N dias (default 5)
2. Aplica `settings.google_calendar_buffer_minutes` antes/depois de cada slot existente
3. Filtra por `business_hours`, exclui `holidays`
4. Retorna 3 slots ao agente → agente apresenta ao lead
5. Lead escolhe → tool re-acionada com slot específico
6. Cria evento de `google_calendar_event_duration_minutes` (default 45min) com Google Meet auto-gerado
7. Convida lead via e-mail (se coletado) e Marco
8. Persiste `agendamentos` (lead_id, scheduled_at, calendar_event_id, meeting_url, status='agendado')
9. Aplica label `agendado` via `MARIANA_Tool_Chatwoot_Sync`
10. Transfere team para `agendado`
11. Envia mensagem de confirmação:
    - Se dentro janela 24h: texto livre via `POST /conversations/{id}/messages`
    - Se fora: HSM `confirmacao_agendamento` com `template_name` em `content_attributes`

## 11. Follow-up Scheduler

Cron `*/15 * * * *`. Para cada tic:

```sql
SELECT * FROM follow_ups
WHERE status = 'scheduled' AND due_at <= now()
  AND lead_id IN (SELECT id FROM leads WHERE owner_flow_check_passes)
LIMIT 50
FOR UPDATE SKIP LOCKED;
```

Gates por row:
- `contacts.do_not_contact == false`
- `conversations.owner_flow NOT IN ('opt_out', 'ai_unqualified', 'human_daytime', 'handoff_marco')`
- Business hours? Se fora E template é não-urgente, reagenda pra próximo slot business hours
- Janela 24h Meta: calcular `last_inbound_at` da conv → dentro: texto livre. Fora: HSM correspondente.

Cadência: `settings.followup_cadence = {d1: 86400, d3: 259200, d7: 604800, monthly: 2592000}` (segundos).

Max attempts: `settings.followup_max_attempts=4`. Após esgotar, marca `conversations.owner_flow='ai_unqualified'`, label `unqualified`, INSERT event.

## 12. Comportamento com webhook Chatwoot

`MARIANA_Inbound_Chatwoot` recebe 2 tipos de evento:

### `message_created`
- `message_type == 'incoming'` → lead falou → processa
- `message_type == 'outgoing'` + `sender.type == 'user'` → ou Marco, ou bot:
  - **Check IA Match**: SELECT `messages` WHERE `chatwoot_conversation_id` = current AND `role` = 'assistant' AND `created_at` > now() - interval '120 seconds'. Se row existe → é resposta da própria Mariana, ignora.
  - Se NÃO existe → Marco respondeu manualmente → flipa `owner_flow='human_daytime'`, label `atendimento_humano`, INSERT event

### `conversation_updated`
- Detecta mudança de label `pos_call` → dispara fluxo pós-call (UPDATE `agendamentos.outcome`, envia pesquisa NPS opcional, etc.)
- Detecta mudança de label `ai_disabled` → Mariana para de responder dali em diante

## 13. Tratamento de Mídia

Switch no `MARIANA_Inbound_Chatwoot`:

| Tipo | Comportamento |
|---|---|
| `text` | Processamento normal — Agent |
| `audio` | Whisper transcreve → texto vai pro Agent. Fallback: "não consegui entender, pode mandar por texto?" |
| `image` | Detecta conteúdo sensível (heurística por filename/legenda + classificação OpenAI Vision). Se OK: pede contexto. Se sensível: handoff compliance |
| `document` (pdf, etc.) | Sempre handoff compliance — contratos, exames, propostas. Mariana não interpreta |
| `video` | "Recebi seu vídeo, vou pedir pro Marco te retornar" — handoff |
| `sticker` / `reaction` | Ignora silenciosamente (não é input de qualificação) |

## 14. Banco de Dados (Supabase)

11 tabelas principais. Migrations 001..012 em `supabase/migrations/`. Resumo:

| Tabela | Função |
|---|---|
| `contacts` | Identidade do lead: phone único, name, opt_out, consent_marketing |
| `conversations` | Estado da conv: `owner_flow` ENUM, `journey_started_at`, `chatwoot_conversation_id`, `chatwoot_inbox_id`, `ai_enabled`, `human_locked` |
| `messages` | Espelho de mensagens Chatwoot — necessário pra Check IA Match e auditoria |
| `events` | Audit log — handoff, qualification, agendamento, infra_error, health_check |
| `leads` | Aspecto comercial: qualification_score, callback_period, fonte, ICP_match |
| `assignments` | Atribuição de leads a humanos |
| `agendamentos` | Calls Google Calendar — scheduled_at, calendar_event_id, meeting_url, status, outcome |
| `follow_ups` | Cadência: lead_id, due_at, template_key, status, attempt_count |
| `enriquecimento` | Dados Meta Ads Library / Google Maps / Instagram (1 row por contact_id) |
| `conversation_summaries` | Memória camada 2 — sumarização agregada |
| `lead_facts` | Memória camada 3 — fatos key/value/confidence/source_msg_id |
| `rag_knowledge_base` | 42 chunks + embedding vector(1536) + metadata |
| `settings` | Configs operacionais — key text PK, value jsonb |

## 15. Configuração externa (settings)

Configs operacionais em `settings` table (não em env vars — lição Igor 1). ~35 chaves. Migration `005_settings_seed.sql`.

Categorias:
- Kill switches: `ai_enabled_global`, `workflows_enabled`
- Negócio: `business_hours`, `holidays`, `do_not_contact_keywords`
- Meta (admin HSM only): `meta_phone_number_id`, `meta_waba_id`, `meta_24h_window_grace_seconds`
- Chatwoot: `chatwoot_inbox_*_id`, `chatwoot_account_id`, `chatwoot_webhook_hmac_secret`, `team_*_id`
- Agente: `max_mariana_turns`, `claude_model_id`, `claude_temperature`, `claude_max_iterations`
- RAG: `rag_top_k`, `rag_min_similarity`
- TTS: `enable_tts`, `elevenlabs_voice_id`, `elevenlabs_model_id`, `tts_min_chars`, `tts_max_chars`
- Calendar: `google_calendar_id`, `google_calendar_event_duration_minutes`, `google_calendar_buffer_minutes`
- Follow-up: `followup_cadence`, `followup_template_keys`, `followup_max_attempts`
- Enrich: `enrich_async_enabled`, `enrich_sources`

## 16. Credenciais n8n

9 credenciais por nome (UI n8n). Ver tabela em `AGENTS.md` seção "Credenciais".

**NÃO existe** `mariana_meta_runtime` ou similar — n8n nunca chama Meta API para mensagens. `mariana_meta_admin` existe apenas para gerenciar HSMs (submit/list/delete templates).

## 17. Princípios arquiteturais inegociáveis (D1..D22)

| ID | Decisão | Razão |
|---|---|---|
| D1 | WhatsApp via API Oficial Meta (não Evolution) MAS através de inbox Chatwoot tipo WhatsApp Cloud | Usuário confirmou + lógica ASX |
| D2 | Sync Supabase ↔ Chatwoot via webhook reativo + chamadas explícitas. PROIBIDO pg_notify | Lição Igor 6 |
| D3 | Chatwoot é transport único. n8n nunca toca Meta API pra mensagens | Lógica ASX/Igor |
| D4 | Memória 3 camadas (buffer + summary + facts) | Conversa Mariana dura semanas |
| D5 | Mariana persona humana, NUNCA declara IA | SPEC; handoff obrigatório em compliance |
| D6 | Templates HSM aprovados ANTES de ativação prod | API Oficial |
| D7 | 1 webhook ativo por vez (1 inbox Chatwoot por Phone Number Meta) | Lição Igor 7 (incident 2026-05-18) |
| D8 | Credenciais por nome + settings em DB. PROIBIDO `$env` / `$vars` | Lição Igor 1 |
| D9 | Mutação Chatwoot só via API pública | Lição Igor 2 |
| D10 | `errorWorkflow` em TODOS workflows MARIANA_* | Lição Igor 3 |
| D11 | Defesa em profundidade gate "lead novo" DIA 0 (3 camadas) | Lição Igor 4 |
| D12 | `owner_flow` ENUM em `conversations` DIA 0 | Lição Igor 5 |
| D13 | Callables com `Validate → Logic → Response` pattern | Lição Igor 9 |
| D14 | Redis batching (Push→Wait 3s→Get→Parse→Last→Delete) | Lição Igor 8 |
| D15 | Health Check schedule 10min + snapshot SQL | Lição Igor 10 |
| D16 | SQL sempre parametrizado | Lição Igor 12 |
| D17 | URL dinâmica multi-instância | Lição Igor 13 |
| D18 | TTS ligado desde MVP com kill-switch runtime (`enable_tts` setting) | Usuário confirmou |
| D19 | RAG retrieval embutido no Agent (top-k=5 sempre) | Custo + determinismo |
| D20 | Memória cross-canal: mesmo `contact_id` → mesmas `conversation_summaries` + `lead_facts` | Mariana lembra do IG quando lead responde WhatsApp |
| D21 | Marco único usuário humano → dashboard = apenas Chatwoot | SPEC |
| D22 | `.sdk.ts` fonte de verdade, `.json` export pós-deploy | Pattern Igor |

## 18. Estado e dívidas

**Estado atual**: bootstrap em andamento. Aguardando CHK-1 (validação humana AGENTS.md + textos HSM).

**Dívidas conhecidas dia 0**:
- Migration de backfill 010 ainda não escrita — depende de dump prévio do Chatwoot (se houver)
- Workflows `.sdk.ts` ainda não escritos — pós validações
- 42 chunks RAG ainda não redigidos (corpus proprietário da Alma)
- Page Instagram ainda não conectada ao App Meta (humano configura)
- Tokens permanentes Meta não capturados em CREDENCIAIS.md
- Webhook Calendar `event_updated` no backlog (não dia 0)

## 19. Glossário

- **ICP**: Ideal Customer Profile — perfil-alvo dos serviços da Agência Alma
- **HSM**: Highly Structured Message — template aprovado pela Meta para envio fora da janela 24h
- **Janela 24h**: período de 24h após última msg do lead em que se pode enviar texto livre via Meta API
- **owner_flow**: ENUM Postgres com estados (`ai_active`, `human_daytime`, `handoff_marco`, `ai_unqualified`, `opt_out`, `agendado`, `compliance_hold`) — gate determinístico antes do LLM
- **Check IA Match**: lookup `messages` últimos 120s com `role='assistant'` — distingue resposta Mariana de resposta Marco manual
- **Defesa em profundidade**: 3 camadas independentes (backfill + runtime query + label override) que precisam TODAS confirmar "lead novo"
- **Callable**: workflow n8n acionado via `executeWorkflowTrigger` por outro workflow
- **CHK-N**: checkpoint de aprovação humana no plano de bootstrap
