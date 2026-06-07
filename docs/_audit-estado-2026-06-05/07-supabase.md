# 07 — Auditoria de Estado: Supabase (Postgres + pgvector)

**Data:** 2026-06-05
**Banco:** PostgreSQL 17.6 (aarch64), Supabase Cloud, projeto `gaytbrlojmhqedwrpkml`, região `aws-1-sa-east-1` (session pooler 5432).
**Método:** introspecção VERBATIM via `psql` (information_schema + pg_catalog + `pg_get_functiondef`). Fonte de verdade = **banco vivo**, cruzado contra `supabase/migrations/*.sql` (intenção).
**Escopo:** schema `public`. Schemas gerenciados pelo Supabase (`auth` 23 tbls, `storage` 8, `realtime` 3, `vault` 2, `extensions` 2) ficam fora.

---

## 0. TL;DR (achados que importam)

1. **São 14 tabelas no `public`, não 13.** As 13 das migrations + **`n8n_chat_histories`** (criada pelo nó de memória do n8n, fora das migrations). O `assert_schema_complete()` espera 13 e NÃO conta a `n8n_chat_histories`.
2. **Banco de negócio essencialmente VAZIO/resetado.** `contacts/conversations/messages/leads/agendamentos/follow_ups/enriquecimento/lead_facts/conversation_summaries/assignments` = **0 linhas**. Só têm dado: `events` (606), `rag_knowledge_base` (43), `settings` (35).
3. **`owner_flow` é seguro para DROP** (ver §6) — depois de ajustar 2 funções + 1 índice. Nenhum gate de produção depende dele; é referenciado só por leitura/observabilidade.
4. **RAG ingerido:** 43 chunks, 1536-dim, 0 embeddings nulos, 6 arquivos. **MAS 4 chunks são placeholders `[PREENCHER]`** (casos-de-sucesso) que o Marco precisa preencher.
5. **`enriquecimento` tem 6 colunas a mais que a migration 006** (state machine: `status/dossier/dossier_text/raw/claimed_at/done_at`) — schema evoluiu fora das migrations. Tabela vazia.
6. **ALARME OPERACIONAL VIVO:** Google Calendar OAuth **morto** — `infra_error` a cada 10 min (42 ocorrências), workflow `Zc10Av1eOdwwUy4I` nó "Ping Google Calendar": *"authorization grant ... invalid, expired, revoked"*. Precisa re-autenticar a credencial `google_calendar` no n8n.
7. **`health_snapshot` vivo = versão RECONCILE** (do `007_health_snapshot_reconcile.sql`), não a versão antiga do `012_asserts_rpc.sql`. A 012 foi sobrescrita (mesmo nome, `CREATE OR REPLACE`).

---

## 1. Extensões instaladas

| extname | versão | nota |
|---|---|---|
| `pgcrypto` | 1.3 | `gen_random_uuid()` (PKs) |
| `vector` | 0.8.0 | pgvector — RAG, dimensão **1536** (text-embedding-3-small) |
| `uuid-ossp` | 1.1 | presente (não usado nas migrations; migration 001 escolheu pgcrypto de propósito) |
| `pg_stat_statements` | 1.11 | gerenciada Supabase |
| `supabase_vault` | 0.3.1 | gerenciada Supabase |
| `plpgsql` | 1.0 | core |

Migration 001 cria só `pgcrypto` + `vector`. `uuid-ossp`, `pg_stat_statements`, `supabase_vault` vêm do baseline Supabase.

---

## 2. As 14 tabelas (public) — propósito + count

| # | tabela | linhas | propósito (1 linha) |
|---|---|---:|---|
| 1 | `contacts` | **0** | Identidade do lead (phone único, chatwoot_contact_id, consent/do_not_contact). Raiz de todos os FKs. |
| 2 | `conversations` | **0** | Estado da conversa por canal; gate da IA = `current_team_id`. `id` uuid (interno) vs `chatwoot_conversation_id` text. |
| 3 | `messages` | **0** | Espelho das mensagens Chatwoot; `metadata` jsonb = idempotência (claimed_at/processed_at). |
| 4 | `events` | **606** | Audit log central (health_check, infra_error, workflow_success...). Única tabela "viva" de telemetria. |
| 5 | `leads` | **0** | Aspecto comercial (origem, qualification_score 0-100, status). |
| 6 | `assignments` | **0** | Atribuição de conv a humano/team (histórico). |
| 7 | `agendamentos` | **0** | Calls no Google Calendar (scheduled_at, calendar_event_id, outcome). |
| 8 | `follow_ups` | **0** | Fila de cadência D+1/D+3/D+7/mensal (status, due_at, attempt_count). |
| 9 | `enriquecimento` | **0** | Dossiê externo (IG/site/maps/ads) + **state machine** (status/dossier/claimed_at). 1:1 contact. |
| 10 | `conversation_summaries` | **0** | Memória longa camada 2 = dossiê de contexto (`summary`), chave por `contact_id`. |
| 11 | `lead_facts` | **0** | Memória longa camada 3 = dados key/value do lead (UNIQUE contact_id+key, confidence). |
| 12 | `rag_knowledge_base` | **43** | Corpus RAG (content + embedding vector(1536) + metadata.category). |
| 13 | `settings` | **35** | Config operacional key→jsonb (kill switches, teams, cadência, modelo Claude). |
| 14 | `n8n_chat_histories` | **0** | **FORA DAS MIGRATIONS** — memória de sessão do n8n (chat buffer). id serial, session_id varchar(255), message jsonb. |

> **`conversations.id` (uuid) vs `chatwoot_conversation_id` (text):** confirmado. `id uuid PK DEFAULT gen_random_uuid()`; `chatwoot_conversation_id text UNIQUE` (nullable). `current_team_id integer` (nullable) — gate da IA. **Não foi possível listar valores distintos de `current_team_id` porque a tabela está vazia (0 linhas).**

---

## 3. Colunas — schema completo (verbatim)

### 3.1 `contacts`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| phone | text | NO | — (UNIQUE) |
| name | text | YES | — |
| instagram_handle | text | YES | — |
| email | text | YES | — |
| chatwoot_contact_id | text | YES | — |
| do_not_contact | boolean | NO | `false` |
| consent_marketing | boolean | NO | `true` |
| created_at | timestamptz | NO | `now()` |
| updated_at | timestamptz | NO | `now()` |

### 3.2 `conversations`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| contact_id | uuid | NO | FK→contacts CASCADE |
| chatwoot_conversation_id | text | YES | — (UNIQUE) |
| chatwoot_inbox_id | integer | YES | — |
| channel | text | NO | CHECK in (whatsapp,instagram,form) |
| state | text | NO | `'new'` CHECK in (new,active,paused,closed,existing) |
| ai_enabled | boolean | NO | `true` |
| human_locked | boolean | NO | `false` |
| journey_started_at | timestamptz | YES | — |
| last_inbound_at | timestamptz | YES | — |
| last_outbound_at | timestamptz | YES | — |
| turn_count | integer | NO | `0` |
| created_at | timestamptz | NO | `now()` |
| updated_at | timestamptz | NO | `now()` |
| **owner_flow** | **owner_flow (enum)** | **NO** | **`'ai_active'`** — MORTO, ver §6 |
| current_team_id | integer | YES | — — **gate vivo da IA** (comment no DB) |

### 3.3 `messages`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| conversation_id | uuid | NO | FK→conversations CASCADE |
| chatwoot_message_id | text | YES | — (UNIQUE parcial WHERE not null) |
| role | text | NO | CHECK in (user,assistant,system) |
| content | text | YES | — |
| attachments | jsonb | NO | `'[]'` |
| metadata | jsonb | NO | `'{}'` — **idempotência: claimed_at/processed_at** |
| created_at | timestamptz | NO | `now()` |

> **Estrutura do `metadata` (idempotência two-phase):** não há linha viva para amostrar (0 rows). Conforme CLAUDE.md/migrations o contrato é: `claimed_at` gravado no INSERT; `ON CONFLICT` re-claima se `processed_at IS NULL` e `claimed_at > 90s`; `processed_at` gravado por "Mark Processed". A coluna existe e está pronta; nenhum default de chaves (default é `{}`).

### 3.4 `events`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| event_type | text | NO | — (sem CHECK — texto livre) |
| conversation_id | uuid | YES | FK→conversations SET NULL |
| contact_id | uuid | YES | FK→contacts SET NULL |
| payload | jsonb | NO | `'{}'` |
| created_at | timestamptz | NO | `now()` |

### 3.5 `leads`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| contact_id | uuid | NO | FK→contacts CASCADE |
| conversation_id | uuid | YES | FK→conversations SET NULL |
| origem | text | YES | CHECK in (whatsapp_inbound,instagram_dm,form_proativo,manual) |
| qualification_score | integer | YES | CHECK 0..100 |
| callback_period | text | YES | — |
| status | text | NO | `'in_qualification'` CHECK in (in_qualification,qualified,agendado,unqualified,closed_won,closed_lost) |
| observations | text | YES | — |
| created_at / updated_at | timestamptz | NO | `now()` |

### 3.6 `assignments`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| conversation_id | uuid | NO | FK→conversations CASCADE |
| assignee_user_id | text | YES | — |
| team_id | integer | YES | — |
| assigned_at | timestamptz | NO | `now()` |
| reason | text | YES | — |

### 3.7 `agendamentos`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| lead_id | uuid | NO | FK→leads CASCADE |
| conversation_id | uuid | NO | FK→conversations CASCADE |
| scheduled_at | timestamptz | NO | — |
| duration_minutes | integer | NO | `45` |
| calendar_event_id | text | YES | — |
| meeting_url | text | YES | — |
| status | text | NO | `'agendado'` CHECK in (agendado,realizado,no_show,cancelled,reschedule) |
| outcome | text | YES | CHECK in (ganhou,perdeu,follow_up,no_show,NULL) |
| parent_appointment_id | uuid | YES | FK→agendamentos SET NULL (reschedule chain) |
| notes | text | YES | — |
| created_at / updated_at | timestamptz | NO | `now()` |

> Índice UNIQUE parcial `agendamentos_one_active_per_conv` ON (conversation_id) WHERE status='agendado' — anti double-booking (migration 008_agendamentos_unique_active).

### 3.8 `follow_ups`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| lead_id | uuid | NO | FK→leads CASCADE |
| conversation_id | uuid | NO | FK→conversations CASCADE |
| tipo | text | NO | CHECK in (d1,d3,d7,monthly,pre_call_reminder,nps_followup) |
| due_at | timestamptz | NO | — |
| status | text | NO | `'scheduled'` CHECK in (scheduled,in_progress,sent,failed,cancelled) |
| template_key | text | YES | — |
| attempt_count | integer | NO | `0` |
| last_error | text | YES | — |
| sent_at | timestamptz | YES | — |
| created_at / updated_at | timestamptz | NO | `now()` |

### 3.9 `enriquecimento` ⚠️ (DIVERGE da migration 006 — 6 colunas a mais)
| col | tipo | null | default | na migration 006? |
|---|---|---|---|---|
| contact_id | uuid | NO | PK, FK→contacts CASCADE | sim |
| meta_ads | jsonb | NO | `'{}'` | sim |
| google_maps | jsonb | NO | `'{}'` | sim |
| instagram_graph | jsonb | NO | `'{}'` | sim |
| sources_attempted | jsonb | NO | `'[]'` | sim |
| last_run_at | timestamptz | NO | `now()` | sim |
| created_at | timestamptz | NO | `now()` | sim |
| **status** | text | NO | `'pending'` | **NÃO (sem CHECK — texto livre)** |
| **dossier** | jsonb | YES | — | **NÃO** |
| **dossier_text** | text | YES | — | **NÃO** |
| **raw** | jsonb | YES | — | **NÃO** |
| **claimed_at** | timestamptz | YES | — | **NÃO (two-phase claim)** |
| **done_at** | timestamptz | YES | — | **NÃO** |

→ É a **state machine do enriquecimento assíncrono** (disparado quando o lead informa o @Instagram): `pending → claimed (claimed_at) → done (done_at)`, output em `dossier`/`dossier_text` (vira o `summary`/dossiê). Aplicada direto no banco, **sem migration** correspondente no repo.

### 3.10 `conversation_summaries`
| col | tipo | null | default |
|---|---|---|---|
| contact_id | uuid | NO | PK, FK→contacts CASCADE |
| summary | text | NO | — (o dossiê de contexto) |
| turn_range_start | integer | NO | `0` |
| turn_range_end | integer | NO | `0` |
| updated_at | timestamptz | NO | `now()` |

### 3.11 `lead_facts`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| contact_id | uuid | NO | FK→contacts CASCADE |
| key | text | NO | — |
| value | text | NO | — |
| confidence | numeric(3,2) | NO | `1.0` CHECK 0..1 |
| source_message_id | uuid | YES | FK→messages SET NULL |
| created_at / updated_at | timestamptz | NO | `now()` |
| — | — | — | **UNIQUE (contact_id, key)** |

### 3.12 `rag_knowledge_base`
| col | tipo | null | default |
|---|---|---|---|
| id | uuid | NO | `gen_random_uuid()` |
| content | text | NO | — |
| embedding | **vector(1536)** | YES | — |
| metadata | jsonb | NO | `'{}'` (usa `->>'category'`) |
| source_file | text | YES | — |
| chunk_index | integer | YES | — |
| created_at | timestamptz | NO | `now()` |

### 3.13 `settings`
`key text PK`, `value jsonb NOT NULL`, `description text`, `updated_at timestamptz NOT NULL DEFAULT now()` (trigger `settings_set_updated_at`).

### 3.14 `n8n_chat_histories` (não-migration)
`id int4 PK DEFAULT nextval(seq)`, `session_id varchar(255) NOT NULL`, `message jsonb NOT NULL`. Sem FK, sem trigger. RLS habilitada (sem policy). Escopo de sessão = `mariana_{conversation_id}`.

---

## 4. Constraints (verbatim) — resumo

**PKs:** todas as 14 tabelas têm PK (`*_pkey`); `conversation_summaries`/`enriquecimento` em `contact_id`, `settings` em `key`, demais em `id`.

**UNIQUE:**
- `contacts_phone_key` (phone)
- `conversations_chatwoot_conversation_id_key` (chatwoot_conversation_id)
- `lead_facts_contact_id_key_key` (contact_id, key)
- (parciais via índice) `messages_chatwoot_message_id_unique` WHERE not null; `agendamentos_one_active_per_conv` WHERE status='agendado'

**CHECK:** conforme defaults acima — `conversations.channel`/`.state`; `leads.origem`/`.status`/`.qualification_score`; `messages.role`; `agendamentos.status`/`.outcome`; `follow_ups.tipo`/`.status`; `lead_facts.confidence`. **Sem CHECK** em `enriquecimento.status` e `events.event_type` (texto livre).

**FKs (com ON DELETE):**
- CASCADE: `conversations.contact_id`, `messages.conversation_id`, `leads.contact_id`, `assignments.conversation_id`, `agendamentos.lead_id`, `agendamentos.conversation_id`, `follow_ups.lead_id`, `follow_ups.conversation_id`, `enriquecimento.contact_id`, `conversation_summaries.contact_id`, `lead_facts.contact_id`
- SET NULL: `events.conversation_id`, `events.contact_id`, `leads.conversation_id`, `lead_facts.source_message_id`, `agendamentos.parent_appointment_id`

---

## 5. Índices (todos os do `public`, verbatim)

`pg_indexes` completo (além dos `*_pkey` e UNIQUE de §4):

```
contacts_chatwoot_contact_id_idx       btree (chatwoot_contact_id) WHERE chatwoot_contact_id IS NOT NULL
contacts_do_not_contact_idx            btree (do_not_contact) WHERE do_not_contact = true
conversations_channel_state_idx        btree (channel, state)
conversations_contact_id_idx           btree (contact_id)
conversations_journey_started_at_null_idx  btree (id) WHERE journey_started_at IS NULL
conversations_last_inbound_at_idx      btree (last_inbound_at) WHERE last_inbound_at IS NOT NULL
conversations_owner_flow_idx           btree (owner_flow)            ← MORTO (ver §6)
events_event_type_created_at_idx       btree (event_type, created_at DESC)
events_conversation_id_idx             btree (conversation_id) WHERE conversation_id IS NOT NULL
events_contact_id_idx                  btree (contact_id) WHERE contact_id IS NOT NULL
messages_conversation_id_created_at_idx btree (conversation_id, created_at DESC)
messages_role_recent_idx               btree (role, created_at DESC)
leads_contact_id_idx / leads_status_idx / leads_origem_idx
assignments_conversation_id_idx
agendamentos_scheduled_at_idx
agendamentos_status_scheduled_idx      btree (status, scheduled_at) WHERE status IN ('agendado','realizado')
follow_ups_due_scheduled_idx           btree (due_at) WHERE status = 'scheduled'   ← p/ scheduler SKIP LOCKED
follow_ups_lead_id_idx
enriquecimento_last_run_idx            btree (last_run_at)
lead_facts_contact_id_key_idx          btree (contact_id, key)   (+ UNIQUE de mesmo nome com sufixo _key)
rag_knowledge_base_category_idx        btree ((metadata->>'category'))
rag_knowledge_base_embedding_ivfflat_idx  ivfflat (embedding vector_cosine_ops) WITH (lists='10')
```

> **Índice vetorial:** `ivfflat`, `vector_cosine_ops`, `lists=10` (adequado p/ 43 chunks). **Não há índice HNSW.** Dimensão confirmada 1536, 0 embeddings nulos.

---

## 6. ⭐ VEREDITO `owner_flow` — varredura total

### O que AINDA referencia `owner_flow` (lista exata):

**Tipo / coluna:**
- ENUM `public.owner_flow` com 7 labels: `ai_active`(1), `human_daytime`(2), `handoff_marco`(3), `ai_unqualified`(4), `opt_out`(5), `agendado`(6), `compliance_hold`(7).
- Coluna `conversations.owner_flow owner_flow NOT NULL DEFAULT 'ai_active'`.

**Índice:**
- `conversations_owner_flow_idx` btree(owner_flow).

**Funções (2, ambas LEITURA — nenhuma gateia fluxo):**
1. `health_snapshot()` — linha `'conversations_by_owner_flow', (SELECT jsonb_object_agg(owner_flow::text, c) ...)`. Puramente observabilidade.
2. `is_lead_novo(text)` — linha `SELECT (owner_flow = 'ai_active' AND journey_started_at IS NULL) INTO is_novo`. **Função LEGADA da Camada-1 (lógica antiga pré-team).** Não é mais o gate (gate agora = `current_team_id`). Tabela vazia → não está em uso real.

**NÃO referenciam owner_flow:** nenhuma view (não há views no public), nenhum trigger, nenhuma constraint/CHECK, nenhum outro índice, nenhuma outra função. Migrations que ainda o mencionam: `003` (cria), `009` (índice), `010` (template comentado/NO-OP), `012` (dentro de `is_lead_novo` + a versão ANTIGA de health_snapshot já sobrescrita).

### É seguro um DROP coluna + enum?

**SIM, com baixo risco** — porém **não é DROP atômico de 1 linha**. Sequência segura (DDL, requer OK explícito do dono):

1. `DROP INDEX IF EXISTS public.conversations_owner_flow_idx;`
2. Ajustar `health_snapshot()` → remover a chave `conversations_by_owner_flow` (ou `CREATE OR REPLACE` sem ela).
3. Tratar `is_lead_novo(text)` → ou `DROP FUNCTION public.is_lead_novo(text)` (recomendado: é legado, gate hoje é team), **ou** reescrever a expressão sem `owner_flow` (ex: só `journey_started_at IS NULL`). **Confirmar antes que nenhum workflow n8n chama `is_lead_novo` por RPC** (não dá pra ver do banco — checar nos WFs).
4. `ALTER TABLE public.conversations DROP COLUMN owner_flow;`
5. `DROP TYPE public.owner_flow;` (só funciona após (4); o tipo é o último a sair).

**Bloqueador real:** o `DROP TYPE`/`DROP COLUMN` **falha** enquanto a coluna existir e enquanto `health_snapshot`/`is_lead_novo` referenciarem o enum. Por isso a ordem 1→5 importa. Dado dado-zero nessas colunas (`conversations` = 0 linhas), **não há risco de perda de dado**. Risco residual = **um workflow n8n chamar `is_lead_novo` RPC ou ler a coluna `owner_flow`** — auditar os WFs vivos antes (o banco não revela isso). A coluna `current_team_id` é quem gateia hoje (comment oficial no DB confirma).

---

## 7. Funções & Views

**Views / materialized views:** **nenhuma** no schema `public`.

**Funções de negócio (7) + 1 event-trigger:**

| função | retorno | 1 linha |
|---|---|---|
| `health_snapshot()` | jsonb | **Versão RECONCILE viva** (007_health...). Detecta erros silenciosos e seta `overall_status`. Ver §7.1. |
| `is_lead_novo(text)` | boolean | LEGADO Camada-1: true se conv inexistente OU (owner_flow='ai_active' AND journey_started_at IS NULL). |
| `assert_schema_complete()` | integer | Conta tabelas esperadas (lista de **13**, não inclui n8n_chat_histories). |
| `assert_settings_seeded()` | integer | `SELECT count(*) FROM settings` (retorna 35). |
| `get_setting(text)` | jsonb | Lookup ergonômico de 1 chave settings. |
| `set_updated_at()` | trigger | `NEW.updated_at = now()` — usado por contacts/conversations/leads/agendamentos/follow_ups/lead_facts. |
| `settings_set_updated_at()` | trigger | idem, dedicado a `settings`. |
| `rls_auto_enable()` | event_trigger | **SECURITY DEFINER** — habilita RLS automaticamente em todo `CREATE TABLE` no `public`. (Baseline Supabase, event trigger `ensure_rls`.) |

(+ ~110 funções da extensão `vector`: `cosine_distance`, `l2_distance`, `array_to_vector`, `hnswhandler`, `ivfflathandler`, etc. — operadores pgvector, não-negócio.)

### 7.1 `health_snapshot()` — resumo (def. verbatim no anexo §11)
Versão **reconcile/ASX** (não a contagem-simples da 012). Calcula e, se houver problema, marca `overall_status='degraded'` + `degraded_reasons[]`:
- **silent_no_reply**: última msg do lead, >10min sem resposta, `current_team_id=6`, sem do_not_contact → lista as conversas.
- **stuck_qualifying**: team 6, journey >2h, turn_count≥12, sem lead `qualified`.
- **followups_failing**: follow_ups com `last_error` ou `attempt_count≥3` nas últimas 24h.
- **infra_errors_24h** + `last_infra_error_at`.
- **workflow_heartbeat**: último `workflow_success` por workflow.
- Distribuições: `conversations_by_team`, `conversations_by_owner_flow` (← única dependência viva de owner_flow em observabilidade), `follow_ups_by_status`, `upcoming_agendamentos`, `messages_last_hour`, `rag_chunks_count`.

> **Nota:** o gate operacional usa `current_team_id` (6). O `conversations_by_owner_flow` continua no payload só por histórico — pode sair junto no DROP.

---

## 8. Dados — amostras & estado

### 8.1 `events` (606 linhas — única telemetria viva)
| event_type | count | primeiro | último |
|---|---:|---|---|
| `health_check` | 554 | 2026-06-01 | 2026-06-05 |
| `infra_error` | 46 | 2026-06-03 | 2026-06-05 |
| `workflow_success` | 6 | 2026-06-03 | 2026-06-05 |

**`workflow_success` heartbeat:** só `MARIANA_Inbound_Chatwoot` (6×, último 2026-06-05 00:42). Nenhum outro workflow emitiu sucesso → ou não rodaram, ou não instrumentam o evento.

**`infra_error` — breakdown (ALARME VIVO):**
| workflow_id | nó | count |
|---|---|---:|
| `Zc10Av1eOdwwUy4I` | **Ping Google Calendar** | **42** |
| `Zc10Av1eOdwwUy4I` | Ping ElevenLabs | 1 |
| `Zc10Av1eOdwwUy4I` | Ping OpenAI | 1 |
| `LscWE6oIDXmHEByT` | Parse Webhook | 1 |
| `LscWE6oIDXmHEByT` | Upsert Profile | 1 |

Mensagem dominante (a cada ~10 min, ainda ocorrendo às 19:40 de 2026-06-05):
> *"The provided authorization grant (e.g., authorization code, resource owner credentials) or refresh token is invalid, expired, revoked, does not match the redirection URI used in the authorization request, or was issued to another client."*

→ **A credencial OAuth `google_calendar` no n8n expirou/foi revogada.** O Health Check (`Zc10Av1eOdwwUy4I`) bate de 10 em 10 min e falha. ElevenLabs/OpenAI tiveram 1 blip cada (transientes). O Inbound (`LscWE6oIDXmHEByT`) teve 1 falha em Parse Webhook e 1 em Upsert Profile.

### 8.2 Tabelas de negócio
**Todas vazias (0 linhas):** contacts, conversations, messages, leads, assignments, agendamentos, follow_ups, enriquecimento, conversation_summaries, lead_facts. → Sem leads reais / ambiente resetado. Impossível amostrar metadata vivo, current_team_id distintos, ou estado de enriquecimento (todos 0 rows).

### 8.3 `settings` (35 chaves — dump completo)
```
ai_enabled_global => true
business_hours => {"end":"18:00","days":[1,2,3,4,5],"start":"09:00","timezone":"America/Sao_Paulo"}
chatwoot_account_id => 1
chatwoot_inbox_instagram_id => 0          ← ainda 0 (inbox IG não criada)
chatwoot_inbox_whatsapp_id => 4           ← DIVERGE do seed (era 3)
chatwoot_url => "https://chat.almaconvert.com.br"   ← NÃO está no seed 005
claude_max_iterations => 8
claude_model_id => "claude-sonnet-4-6-20250514"
claude_temperature => 0.4
do_not_contact_keywords => ["parar","sair","remover","não quero","nao quero","cancelar","descadastrar","unsubscribe","stop"]
elevenlabs_model_id => "eleven_multilingual_v2"
elevenlabs_voice_id => "pukgAFCQgKcEgE6j1SrH"   ← preenchido (seed era "")
enable_tts => true
enrich_async_enabled => true
enrich_sources => ["meta_ads_library","google_maps","instagram_graph"]
followup_cadence => {"d1":86400,"d3":259200,"d7":604800,"monthly":2592000}
followup_max_attempts => 4
followup_template_keys => {"d1":"followup_d1","d3":"followup_d3","d7":"followup_d7","monthly":"followup_mensal"}
google_calendar_buffer_minutes => 15
google_calendar_event_duration_minutes => 45
google_calendar_id => "primary"
google_calendar_lookahead_days => 5
holidays => []
max_mariana_turns => 25
meta_24h_window_grace_seconds => 60
meta_phone_number_id => "878980521976290"   ← preenchido (seed era "")
meta_waba_id => "862717046671636"           ← preenchido (seed era "")
rag_min_similarity => 0.75
rag_top_k => 5
team_acompanhamento_id => 8
team_atendimento_humano_id => 7
team_mariana_ativa_id => 6
tts_max_chars => 350
tts_min_chars => 40
workflows_enabled => {"MARIANA_Inbound_Form":true,"MARIANA_Inbound_Chatwoot":true,"MARIANA_Followup_Scheduler":false}
```
> `MARIANA_Followup_Scheduler` ainda **desligado** (`false`) — coerente com "começa false até CHK-7".

---

## 9. RAG / embeddings — estado

- **Corpus ingerido: 43 chunks** (migration previa 42 — bate aproximado). Todos com `embedding vector(1536)`, **0 nulos**.
- **6 arquivos-fonte:** `faq.md`(11), `servicos.md`(8), `sobre-a-alma.md`(7), `precos.md`(6), `casos-de-sucesso.md`(6), `metodologia.md`(5).
- **6 categorias** (= metadata.category): faq, servicos, sobre-a-alma, precos, casos-de-sucesso, metodologia.
- **⚠️ 4 chunks são placeholders `[PREENCHER]`** em `casos-de-sucesso.md` (ex: "## [PREENCHER] Modelo de caso real", "Marco preenche este chunk com um caso real"). O corpus está ingerido mas **incompleto** — casos reais ainda não foram escritos.
- Índice: `ivfflat (embedding vector_cosine_ops) lists=10` + btree em `metadata->>'category'`. Retrieval config em settings: `rag_top_k=5`, `rag_min_similarity=0.75`.

---

## 10. RLS

- **RLS habilitada (`relrowsecurity=t`) em TODAS as 14 tabelas** — incluindo `n8n_chat_histories` (via event trigger `rls_auto_enable`).
- `relforcerowsecurity=f` em todas (não forçada para o owner).
- **Zero policies** (`pg_policies` vazio no public). → default-deny: só `service_role` (bypass) ou admin acessa. Intencional (migration 011 + comment no schema: *"RLS enabled, no policies. Access only via service_role key (n8n) or Supabase admin."*).

---

## 11. Divergências: BANCO VIVO vs `supabase/migrations/*.sql`

| # | Divergência | Migration (intenção) | Banco (real) | Severidade |
|---|---|---|---|---|
| D1 | **Tabela extra** `n8n_chat_histories` | não existe | existe (3 cols, RLS on) | info — criada pelo nó n8n; `assert_schema_complete` (espera 13) a ignora |
| D2 | **`enriquecimento` +6 colunas** | 7 colunas (006) | 13 colunas (status/dossier/dossier_text/raw/claimed_at/done_at) | **alta** — schema evoluiu sem migration; repo desatualizado |
| D3 | **`health_snapshot` duplicada** | 012 define versão simples; 007_health... define reconcile | vive a **reconcile** (007 rodou por último) | info — resolvido por ordem; 012 é dead code |
| D4 | **Numeração de migration colidida** | dois `006_*`, dois `007_*`, dois `008_*` | n/a | **média** — ordem de aplicação ambígua; risco de reaplicar errado |
| D5 | `chatwoot_url` em settings | não está no seed 005 | presente (`https://chat.almaconvert.com.br`) | baixa — chave operacional adicionada à mão |
| D6 | `chatwoot_inbox_whatsapp_id` | seed = 3 | live = **4** | baixa — valor real difere do seed |
| D7 | Settings preenchidos | seed = `""` | meta_phone_number_id/meta_waba_id/elevenlabs_voice_id preenchidos | esperado (config pós-bootstrap) |
| D8 | `enriquecimento.status` sem CHECK | — | texto livre (default 'pending') | baixa — sem enum/CHECK protegendo estados |
| D9 | Migration 010 (backfill) | template/NO-OP | nada aplicado (0 conversations) | esperado — inbox nova |
| D10 | `assert_settings_seeded` espera ≥33 | comentário diz ">=33" | 35 ok | info |
| D11 | `owner_flow` previsto como gate (003) | gate determinístico | **morto**; gate real = `current_team_id` | info (ver §6) |

---

## 12. Anexo — `health_snapshot()` definição VERBATIM

```sql
CREATE OR REPLACE FUNCTION public.health_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  silent_no_reply int; silent_list jsonb;
  stuck_qualifying int; followups_failing int;
  infra_errors_24h int; last_infra_error timestamptz;
  wf_heartbeat jsonb; degraded text[] := ARRAY[]::text[]; vstatus text; result jsonb;
BEGIN
  -- 1. SILÊNCIO: última msg é do lead, >10min sem resposta da IA, em team 6, sem opt-out
  WITH last_msg AS (
    SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.role, m.created_at
    FROM public.messages m ORDER BY m.conversation_id, m.created_at DESC
  ), stuck AS (
    SELECT c.id, c.chatwoot_conversation_id, lm.created_at AS last_user_at
    FROM last_msg lm
    JOIN public.conversations c ON c.id = lm.conversation_id
    JOIN public.contacts co ON co.id = c.contact_id
    WHERE lm.role = 'user' AND lm.created_at <= now() - interval '10 minutes'
      AND c.current_team_id = 6 AND COALESCE(co.do_not_contact,false) = false
  )
  SELECT count(*), COALESCE(jsonb_agg(jsonb_build_object('conversation_id', id,
           'chatwoot_conversation_id', chatwoot_conversation_id, 'last_user_at', last_user_at)
         ORDER BY last_user_at) FILTER (WHERE id IS NOT NULL), '[]'::jsonb)
    INTO silent_no_reply, silent_list FROM stuck;

  -- 2. TRAVADO qualificando: team 6, journey >2h, turn_count>=12, sem lead qualificado
  SELECT count(*) INTO stuck_qualifying
  FROM public.conversations c
  LEFT JOIN public.leads l ON l.conversation_id = c.id AND l.status = 'qualified'
  WHERE c.current_team_id = 6 AND c.journey_started_at <= now() - interval '2 hours'
    AND COALESCE(c.turn_count,0) >= 12 AND l.id IS NULL;

  -- 3. FOLLOW-UPS falhando
  SELECT count(*) INTO followups_failing FROM public.follow_ups
  WHERE (last_error IS NOT NULL OR COALESCE(attempt_count,0) >= 3)
    AND updated_at >= now() - interval '24 hours';

  -- 4. INFRA errors
  SELECT count(*), max(created_at) INTO infra_errors_24h, last_infra_error
  FROM public.events WHERE event_type='infra_error' AND created_at >= now() - interval '24 hours';

  -- 5. HEARTBEAT de workflows (último sucesso por workflow)
  SELECT COALESCE(jsonb_object_agg(wf, last_at), '{}'::jsonb) INTO wf_heartbeat FROM (
    SELECT payload->>'workflow' AS wf, max(created_at) AS last_at
    FROM public.events WHERE event_type='workflow_success' AND payload ? 'workflow'
    GROUP BY payload->>'workflow'
  ) h;

  IF silent_no_reply > 0 THEN degraded := degraded || ('silent_no_reply:'||silent_no_reply); END IF;
  IF stuck_qualifying > 0 THEN degraded := degraded || ('stuck_qualifying:'||stuck_qualifying); END IF;
  IF followups_failing > 0 THEN degraded := degraded || ('followups_failing:'||followups_failing); END IF;
  vstatus := CASE WHEN array_length(degraded,1) > 0 THEN 'degraded' ELSE 'ok' END;

  result := jsonb_build_object(
    'overall_status', vstatus,
    'degraded_reasons', to_jsonb(degraded),
    'silent_no_reply_count', silent_no_reply,
    'silent_no_reply', silent_list,
    'stuck_qualifying_count', stuck_qualifying,
    'followups_failing_count', followups_failing,
    'infra_errors_24h', infra_errors_24h,
    'last_infra_error_at', last_infra_error,
    'workflow_heartbeat', wf_heartbeat,
    'conversations_by_team', (SELECT jsonb_object_agg(COALESCE(current_team_id::text,'null'), c) FROM (SELECT current_team_id, count(*) c FROM public.conversations GROUP BY current_team_id) s),
    'conversations_by_owner_flow', (SELECT jsonb_object_agg(owner_flow::text, c) FROM (SELECT owner_flow, count(*) c FROM public.conversations GROUP BY owner_flow) s),
    'follow_ups_by_status', (SELECT jsonb_object_agg(status, c) FROM (SELECT status, count(*) c FROM public.follow_ups GROUP BY status) s),
    'upcoming_agendamentos', (SELECT count(*) FROM public.agendamentos WHERE scheduled_at > now() AND scheduled_at < now()+interval '7 days' AND status IN ('agendado','realizado')),
    'messages_last_hour', (SELECT count(*) FROM public.messages WHERE created_at > now()-interval '1 hour'),
    'rag_chunks_count', (SELECT count(*) FROM public.rag_knowledge_base),
    'snapshot_at', now()
  );
  RETURN result;
END;
$function$
```

### Outras funções de negócio (verbatim)

```sql
-- is_lead_novo (LEGADO Camada-1 — referencia owner_flow)
CREATE OR REPLACE FUNCTION public.is_lead_novo(p_chatwoot_conversation_id text)
 RETURNS boolean LANGUAGE plpgsql STABLE
AS $function$
DECLARE has_row boolean; is_novo boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.conversations WHERE chatwoot_conversation_id = p_chatwoot_conversation_id) INTO has_row;
  IF NOT has_row THEN RETURN true; END IF;
  SELECT (owner_flow = 'ai_active' AND journey_started_at IS NULL) INTO is_novo
  FROM public.conversations WHERE chatwoot_conversation_id = p_chatwoot_conversation_id;
  RETURN COALESCE(is_novo, false);
END;
$function$;

-- assert_schema_complete (espera 13 — NÃO conta n8n_chat_histories)
CREATE OR REPLACE FUNCTION public.assert_schema_complete()
 RETURNS integer LANGUAGE plpgsql STABLE
AS $function$
DECLARE
  expected_tables text[] := ARRAY['contacts','conversations','messages','events','leads','assignments','agendamentos','follow_ups','enriquecimento','conversation_summaries','lead_facts','rag_knowledge_base','settings'];
  found_count integer;
BEGIN
  SELECT COUNT(*) INTO found_count FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name = ANY(expected_tables);
  RETURN found_count;
END;
$function$;

-- assert_settings_seeded
CREATE OR REPLACE FUNCTION public.assert_settings_seeded()
 RETURNS integer LANGUAGE plpgsql STABLE
AS $function$ DECLARE found_count integer; BEGIN
  SELECT COUNT(*) INTO found_count FROM public.settings; RETURN found_count; END; $function$;

-- get_setting
CREATE OR REPLACE FUNCTION public.get_setting(p_key text)
 RETURNS jsonb LANGUAGE plpgsql STABLE
AS $function$ DECLARE v jsonb; BEGIN
  SELECT value INTO v FROM public.settings WHERE key = p_key; RETURN v; END; $function$;

-- set_updated_at (trigger genérico)
CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger LANGUAGE plpgsql
AS $function$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $function$;

-- settings_set_updated_at (trigger dedicado settings)
CREATE OR REPLACE FUNCTION public.settings_set_updated_at()
 RETURNS trigger LANGUAGE plpgsql
AS $function$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $function$;

-- rls_auto_enable (event trigger Supabase baseline, SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE cmd record;
BEGIN
  FOR cmd IN SELECT * FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE','CREATE TABLE AS','SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
    IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION WHEN OTHERS THEN
        RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
    ELSE
      RAISE LOG 'rls_auto_enable: skip % (...)', cmd.object_identity;
    END IF;
  END LOOP;
END;
$function$;
```

**Triggers `BEFORE UPDATE` (set_updated_at):** contacts, conversations, leads, agendamentos, follow_ups, lead_facts (+ settings via settings_set_updated_at). Event trigger: `ensure_rls` → `rls_auto_enable()`.
