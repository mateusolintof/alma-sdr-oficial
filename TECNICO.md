# MARIANA — Referência Técnica

> **Detalhe de IMPLEMENTAÇÃO (estado atual do n8n).** A verdade da **lógica** está em `Logica-fluxo.md`; as **divergências** fluxo×lógica em `PONTOS-DE-ATENCAO.md`. Este arquivo é só "como está montado hoje" — pode estar errado vs a lógica. Fonte de verdade do estado: os workflows vivos no n8n, **espelhados versionados em `workflows/`** (snapshot JSON diffável — re-exportar + commitar a cada PUT; ver `workflows/README.md`). As **regras de montagem** (normalização, identidade, callables, máquina de team) → `docs/contracts/`.

## 1. Inventário de workflows

| ID | Nome (vivo) | Trigger | Papel |
|---|---|---|---|
| `w6WRHPOamLdayxaY` | 01_MARIANA_Inbound_Chatwoot_v2 | Webhook (`mariana-inbound-chatwoot-v2`) | Receptor; normaliza payload (1×), gate por DB, batching, idempotência, sync de posse, chama o agente. *(Antigo `fvQzWoIDMOjPCX78` arquivado = rollback.)* |
| `720ctWGuuJg3EyRx` | 02_MARIANA_Agent | executeWorkflow | Cérebro (OpenAI gpt-5.4-mini) + memória + RAG + tools |
| `ZjFXkgc1khhHoUIJ` | 03_MARIANA_Calendar_Booker | executeWorkflow | Agenda a call (Google Calendar + Meet); marca qualificado; move p/ acompanhamento |
| `FIA7Ft9fTdk8gtjv` | 04_MARIANA_Followup_Scheduler | Cron `*/15` | Cadência de nutrição. **Desativado.** |
| `Zc10Av1eOdwwUy4I` | MARIANA_Health_Check | Cron `*/10` | Pings + `health_snapshot()` → `events`. **Inativo.** |
| `vue9B9uKlP4pmFvO` | 03_MARIANA_Tool_Chatwoot_Sync | executeWorkflow | Labels / atribuição de team / nota privada (Chatwoot) |
| `i3taPBbO9FXre3NB` | 03_MARIANA_Tool_DB | executeWorkflow | Semeia o follow-up D+1 (tool `schedule_followup`) |
| `fm9yChgcrPXd95e9` | 03_MARIANA_Tool_Request_Handoff | executeWorkflow | Mapeia outcome → team + label + status |
| `DB1yfnMEtFvVzeM1` | 03_MARIANA_Tool_Save_Info | executeWorkflow | Grava `lead_facts` + espelha atributos no Chatwoot |
| `tfvYiYNvLy9E2vJs` | 03_MARIANA_Tool_Enrich | executeWorkflow | Dispara o Pesquisador (async) |
| `SACdvgzHgmRx8bAD` | 03_MARIANA_Pesquisador | executeWorkflow | Enriquecimento (Apify+Jina+Gemini→Claude Sonnet 4.6) + proativo |
| `tZnvDD9D3zrgl7Ck` | MARIANA_Inbound_Form | Webhook | Formulário; cria contato/conversa + HSM boas-vindas |
| `Kmdx9C76KtORuOFh` | MARIANA_Error_Logger | errorTrigger | Error workflow global → `events('infra_error')` |

## 2. Deep-dive por workflow

**Inbound_Chatwoot (v2)** — Webhook (`onReceived`) → **Normalize Event** (parseia o payload cru **1×** → envelope canônico; sanity `account_id`; echo-drop de saída — ver `docs/contracts/normalizacao.md`) → **Route by `event_type`** (só `message_created` / `conversation_updated`). Ramo `conversation_updated` → **Sync Team** (`UPDATE conversations.current_team_id`) e encerra. Ramo `message_created` → (áudio? → Whisper) → **Finalize Text** → Batching Redis (debounce, last-wins) → **Resolve State** (upsert contato+conversa+lead + reconcilia `current_team_id = COALESCE(team_id_payload, current_team_id, 6)` + claim de idempotência em `messages.metadata`, tudo numa query) → **Gate** (lê `current_team_id` do **DB**: `==6` + não opt-out + texto + não duplicado) → claim de posse via Chatwoot_Sync (se novo) → chama o Agent → split em bolhas + POST Chatwoot → Mark Processed. Subscrição Chatwoot mínima: `message_created` + `conversation_updated`.

**Agent** — `Load Lead Facts + Summary` → `Prep Agent Input` → `Mariana SDR Agent` (LangChain). LLM OpenAI `gpt-5.4-mini`, `maxIterations` 8. Memória: Postgres Chat Memory (`mariana_{conversation_id}`, 25 turnos). RAG: `buscar_conhecimento` (PGVector sobre `rag_knowledge_base`). Tools = §5.

**Calendar_Booker** — `Build Context` (config inline; valida `lead_email` → `attendees`; `durationMinutes=30`) → cria evento (30min, Meet, **lead como convidado** via `sendUpdates:externalOnly`) → persiste `agendamentos` + `leads.status='qualified'` → **DB-first** (`Set Team Cache`=8 **antes** do Chatwoot) → lembrete pré-call. Modos `list_slots`/`create`/`reschedule`/`cancel`; os 4 nós `googleCalendar` com `resource`/`operation` explícitos **e campo `Calendar` em modo `list` literal `primary`** (nunca expressão — ver gotcha §6).

**Followup_Scheduler** (**PAUSADO** = `active=false`) — `Load Window Config` → `Pick Eligible Follow-Ups` (`FOR UPDATE SKIP LOCKED`; `current_team_id=6` ou tipos especiais; **reclaim de `in_progress` órfão >30min**) → `Compute Window 24h` → free-form (dentro 24h) ou HSM (fora) → **`Send OK?`** (sucesso → marca `sent` + agenda próximo; falha → retry 3×/`failed` + `events('followup_failed')`) → cadência d1→d3→d7→monthly (×3, com teto). Liga/desliga = `active` nativo. Reativar = gate de opt-out (`do_not_contact`, ver PONTOS).

**Tool_Save_Info** — **Validate Input** (`JSON.parse` defensivo aceita objeto OU string; whitelist 11 chaves; coerção/drop de sentinelas) → upsert `lead_facts` (`ON CONFLICT (contact_id,key)`) → espelha `custom_attributes` no contato Chatwoot → `Done` (`{ok,saved_keys,ignored_keys}`).

**Tool_DB** — `On DB Tool Call` (input **só `contact_id`**; `action` removido) → **Validate Input** → `Seed Followup` (**CTE 1-statement**: dedup d1/d3/d7/monthly + INSERT `follow_ups` D+1 + `events('followup_seeded')` atômico; sempre 1 linha) → `Done` (`{ok,error,seeded,already_scheduled}`).

**Tool_Enrich** — **Validate Input** (`contact_id`+`conversation_id`+`chatwoot_conversation_id`+`instagram`) → guard anti-reprocesso (janela 15min, null-safe) → `events('enrichment_started'|'enrichment_skipped')` → dispara Pesquisador (fire-and-forget, `waitForSubWorkflow:false`). **Normalização de IG é fonte única no Pesquisador** (`Build Targets`), não aqui.

**Tool_Chatwoot_Sync** — **Validate Input** (6 inputs) + gate `Input Valid?` → **Resolve Chatwoot Id** (SELECT, tolerante uuid|chatwoot-id) → merge de labels + atribuição (gate **`team_id>0` numérico**; assignee honrado c/ fallback team→agente) + nota privada → `Build Response` (`{ok,error}`). **Writer único** de team/label/nota no Chatwoot (inbound/handoff/calendar delegam a ele).

**Tool_Request_Handoff** — `Build Plan` (outcome → team/label/status) → `Persist Lead State` (`leads.status` + `conversations.current_team_id`) → `Call Chatwoot Sync` (passa `conversation_id` uuid) → loga evento. Map: `qualified`→7 (label `qualificado`), `lead_request`→7, `compliance`→7 (`compliance_hold`), `escalation_price`→7, `unqualified`→9.

**Pesquisador** — Claim (`status='running'`) → gate de input → Apify + Jina + Gemini Vision → `Synthesize Dossier` (Claude Sonnet 4.6, temp 0) → grava `enriquecimento.dossier`/`dossier_text` + `conversation_summaries.summary` → escreve `negocio`/`instagram`/`dossie` no contato Chatwoot → Proactive Guard (`current_team_id=6` + `do_not_contact=false` + `last_inbound_at`<24h) → chama o Agent proativo. (Nó proativo aponta p/ `720ctWGuuJg3EyRx`.) **Falha em qualquer nó de risco → `Mark Enrich Error`** (`status='error'` + `events('enrichment_error')`), via `onError:continueErrorOutput` — órfão `running` se recupera na hora.

## 3. Schema Supabase (essencial)

| Tabela | Guarda |
|---|---|
| `contacts` | lead (phone, name, instagram, `do_not_contact`, chatwoot_contact_id) |
| `conversations` | uuid interno + `chatwoot_conversation_id` (text), `current_team_id`, timestamps |
| `messages` | mensagens (+ `metadata` jsonb p/ idempotência: `claimed_at`/`processed_at`) |
| `lead_facts` | dados key-value por contato (+ confidence) |
| `conversation_summaries` | `summary` (contexto p/ o agente) |
| `enriquecimento` | `dossier` jsonb + `dossier_text` + `raw` + status/claim/confidence |
| `leads` | qualificação (origem, status, score) |
| `follow_ups` | fila da cadência (`tipo`, `due_at`, `status`, `template_key`, `attempt_count`) |
| `agendamentos` | calls (evento, Meet, status) |
| `events` | auditoria/observabilidade (taxonomia em `docs/contracts/maquina-de-estado.md`) |
| `rag_knowledge_base` | conhecimento vetorizado (pgvector 1536, IVFFLAT cosine) |
| `n8n_chat_histories` | buffer de memória de sessão do agente |

- `conversations.id` (uuid interno) ≠ `chatwoot_conversation_id` (text) — tools/Supabase usam o uuid; API Chatwoot usa o id Chatwoot.
- Função `health_snapshot()` agrega saúde. **A tabela `settings` foi DROPADA em 2026-06-08** (backup em `.claude/backups/`).

## 4. Configuração (nativa, sem tabela `settings`)
- **Kill switch:** `active` nativo do n8n por workflow.
- **Tuning cravado nos nós:** `business_hours`+`grace` no Followup (`Load Window Config`); cadência/templates HSM no `Compute Window 24h`; duração/buffer/lookahead/calendar_id no `Build Context` do Calendar; modelo/`max_iterations`/RAG nos nós do Agent.
- **Identidade Chatwoot/Meta e teams (6/7/8/9):** cravados nas URLs/expressões dos nós e no código.

## 5. Tools do agente

| Tool (nome do node) | Workflow alvo | Efeito |
|---|---|---|
| `buscar_conhecimento` | (RAG interno) | Recupera conhecimento da Alma (`rag_knowledge_base`) |
| `salvar_info` | `DB1yfnMEtFvVzeM1` | Grava `lead_facts` + espelha no Chatwoot |
| `pesquisar_perfil` | `tfvYiYNvLy9E2vJs` | Dispara o enriquecimento (aceita @, handle ou URL) |
| `schedule_meeting` | `ZjFXkgc1khhHoUIJ` | Agenda a call (→ team 8) |
| `request_handoff_marco` | `fm9yChgcrPXd95e9` | Handoff por outcome (→ team 7/9) |
| `schedule_followup` | `i3taPBbO9FXre3NB` | Semeia o follow-up D+1 |

> **6 tools.** O `set_label_and_attr` (→ `vue9B9uKlP4pmFvO`) foi **REMOVIDO do Agent** (2026-06-09): labels viram efeito determinístico do fluxo. O `Tool_Chatwoot_Sync` segue como **infra** (writer único, §1/§2), não como tool do LLM. `schedule_meeting` expõe modos `list_slots`/`create`/`reschedule`/`cancel`.
> O nome da tool que o LLM vê = **nome do node** no Agent (o `toolWorkflow` v2.2 não tem campo `name`). O `workflowId` roteia por ID — o nome do workflow alvo é irrelevante pro LLM.

## 6. Gotchas de edição n8n
- **`queryReplacement` sempre em array** `={{ [a,b,c] }}` → `$1,$2,$3`. Forma com vírgula vira string e quebra o bind.
- **Conversão de tipos nas fronteiras de tool/sub-workflow** (`Attempt To Convert Types` ligado): Chatwoot manda número, trigger espera string.
- **Idempotência two-phase** em `messages.metadata` (sem DDL): `claimed_at` no INSERT; reprocessa só se `processed_at IS NULL` e claim antigo; `processed_at` ao final.
- **Data-flow:** um nó consome a saída do nó que o alimenta (`$json`); desconfie de `$('OutroNó')` que "pula" o alimentador.
- **`renameNode` NÃO atualiza referência `$('Nó')` em código** — corrigir o jsCode à mão.
- **Postgres 0 linhas PARA o fluxo** — bug quando quer continuar, feature quando quer parar.
- **Webhook = `responseMode: onReceived`** (Chatwoot é at-least-once).
- **API edit + UI aberta = save da UI sobrescreve** — dar refresh sem salvar por cima.
- **Nó `googleCalendar` — DOIS bugs distintos (ambos quebraram o Calendar em 2026-06-10, descobertos por execução real):**
  1. **`resource`/`operation`:** se o `resource` é o default (`event`), omitir `operation` é ok (n8n usa `create`). Mas se o `resource` é **não-default** (`calendar` p/ availability), o **`operation` PRECISA ser explícito** — senão cai no default `create`. O `setNodeParameter` no path `/calendar` **APAGA** `resource`/`operation` (gotcha do AGENTS.md). **Receita:** `resource`+`operation` explícitos nos 4 nós, via REST PUT.
  2. **O resourceLocator `Calendar` NÃO pode ser EXPRESSÃO (causa do `"Calendar parameter's value is invalid. URL incorrect"`):** o `extractValueRLC` do n8n (`packages/core/.../extract-value.ts`) roda a **regex do modo na STRING CRUA do valor — sem avaliar a expressão**. O modo **`id`** do `calendar` tem regex que **exige e-mail** (`...@dominio`) → tanto `={{...}}` quanto um literal `primary` no modo `id` **falham**. **Fix:** `calendar` em modo **`list`** com valor literal (`{__rl,mode:'list',value:'primary',cachedResultName:'primary'}`) — `list` **não tem regex**, o valor passa direto. **Regra geral:** resourceLocator (`__rl`) nunca por expressão quando o modo tem regex (`id`/`url`); use `list` + literal. (Causa confirmada no fonte n8n; `get_node_types`/context7 deram o resource/operation mas NÃO o resourceLocator — só a leitura do fonte pegou.)
- **Verificar sempre com fetch fresco** (`GET /api/v1/workflows/{id}`, nome de arquivo único) — snapshot stale em `/tmp` engana o laudo.

## 7. Credenciais n8n (nomes canônicos)

Valores reais em `.claude/CREDENCIAIS.md`. n8n liga por **nome** (sem prefixo `mariana_` — instância dedicada).

| Nome | Tipo | Uso |
|---|---|---|
| `chatwoot` | httpHeaderAuth (`api_access_token`) | Único caminho leitura/escrita Chatwoot |
| `supabase` | postgres (pooler 5432) | Banco de negócio |
| `redis` | redis | Queue mode + batching |
| `openai` | openAiApi | Cérebro (gpt-5.4-mini) + embeddings + Whisper |
| `anthropic` | anthropicApi | Claude Sonnet 4.6 — síntese do dossiê (Pesquisador) |
| `google_calendar` | googleCalendarOAuth2Api | FreeBusy + create events |
| `meta_admin` | httpBearerAuth | **Só** HSM administrativo + Health Check. Nunca mensagens. |
| `apify` · `jina` · `firecrawl` | httpHeaderAuth | Enriquecimento (Pesquisador) |
| `google_gemini` | googlePalmApi | Gemini Vision (Pesquisador) |
| `browserless` | httpQueryAuth | Enriquecimento (Pesquisador) |
