# MARIANA — Referência Técnica

> **Detalhe de IMPLEMENTAÇÃO (estado atual do n8n).** A verdade da **lógica** está em `Logica-fluxo.md`; as **divergências** fluxo×lógica em `PONTOS-DE-ATENCAO.md`. Este arquivo é só "como está montado hoje" — pode estar errado vs a lógica. Fonte de verdade do estado: os workflows vivos no n8n. As **regras de montagem** (normalização, identidade, callables, máquina de team) → `docs/contracts/`.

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

**Calendar_Booker** — `Build Context` (config inline) → cria evento (45min, Meet) → persiste `agendamentos` + marca `leads.status='qualified'` → lembrete pré-call → move p/ team 8.

**Followup_Scheduler** — `Load Window Config` (`grace`+`business_hours` cravados) → `Pick Eligible Follow-Ups` (`FOR UPDATE SKIP LOCKED`, `current_team_id=6` ou tipos especiais) → `Compute Window 24h` → free-form (dentro) ou HSM (fora) → marca enviado → agenda próximo estágio. Liga/desliga = `active` nativo.

**Tool_Save_Info** — `contact_id`+`facts` → upsert `lead_facts` (`ON CONFLICT (contact_id,key)`) → espelha `custom_attributes` no contato Chatwoot.

**Tool_DB** — `On DB Tool Call` (`executeWorkflowTrigger`, inputs `action`/`contact_id`) → `Seed Followup` (INSERT `follow_ups` D+1, guard anti-duplicado) → `Done`.

**Tool_Enrich** — `contact_id`+`conversation_id`+`instagram` → normaliza handle → guard anti-reprocesso → dispara Pesquisador (fire-and-forget).

**Tool_Chatwoot_Sync** — recebe `conversation_id` (uuid) → **Resolve Chatwoot Id** (SELECT, tolerante uuid|chatwoot-id) → merge de labels + atribuição team/agente + nota privada (API Chatwoot). **Writer único** de team/label/nota no Chatwoot (inbound/handoff/calendar delegam a ele).

**Tool_Request_Handoff** — `Build Plan` (outcome → team/label/status) → `Persist Lead State` (`leads.status` + `conversations.current_team_id`) → `Call Chatwoot Sync` (passa `conversation_id` uuid) → loga evento. Map: `qualified`→7 (label `qualificado`), `lead_request`→7, `compliance`→7 (`compliance_hold`), `escalation_price`→7, `unqualified`→9.

**Pesquisador** — Claim (`status='running'`) → gate de input → Apify + Jina + Gemini Vision → `Synthesize Dossier` (Claude Sonnet 4.6, temp 0) → grava `enriquecimento.dossier`/`dossier_text` + `conversation_summaries.summary` → escreve `negocio`/`instagram`/`dossie` no contato Chatwoot → Proactive Guard (`current_team_id=6` + `do_not_contact=false` + `last_inbound_at`<24h) → chama o Agent proativo. (Nó proativo aponta p/ `720ctWGuuJg3EyRx`.)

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
| `events` | auditoria/observabilidade |
| `assignments` | atribuição de conversa |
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
| `set_label_and_attr` | `vue9B9uKlP4pmFvO` | Aplica label / atribuição no Chatwoot |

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
- **Nó `googleCalendar`:** discriminadores `resource`/`operation` default ficam OMITIDOS no JSON (o n8n preenche no runtime); o validador acusa "missing resource" como **falso-positivo** — não "consertar" à toa.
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
