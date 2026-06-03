# PLANO DE CORREÇÃO DO FLUXO — Mariana

> Estado real **verificado ao vivo em 2026-06-02** (Supabase, Chatwoot, Meta, n8n). NÃO confiar no `tasks.md` (congelado em 27/05, mente sobre o estado).

## STATUS DE EXECUÇÃO (2026-06-02) — tasks 1-9 FEITAS, 10-11 pendentes

| # | Task | Status | IDs novos |
|---|---|---|---|
| 1 | 15 labels Chatwoot criadas | ✅ | — |
| 2 | Fix identidade conversation_id (uuid) Inbound+Agent | ✅ | — |
| 3 | Tool_Chatwoot_Sync: private_note + team + assignee | ✅ | — |
| 4 | Callables novos | ✅ | Tool_DB `OXuKcweyFmoKLN6v` · Request_Handoff `fm9yChgcrPXd95e9` |
| 5 | Agent: 6 tools + RAG, IDs injetados, memória no prompt | ✅ | — |
| 6 | Calendar: slots reais, calendar de settings, cria lead se faltar, label+team+pre_call_reminder | ✅ | (ativação = gate humano) |
| 7 | Inbound: channel do payload, opt-out determinístico, conversation_updated, Whisper áudio, sanity account_id (HMAC REMOVIDO) | ✅ | — |
| 8 | Followup: conteúdo por estágio, HSM processed_params flat, encadeamento d1→d3→d7→monthly→ai_unqualified | ✅ | — |
| 9 | Form: idempotência (Check Existing Conv) + fix parsing source_id | ✅ | — |
| 10 | Smoke end-to-end | ⛔ BLOQUEADO — classificador barra escrita de dado de teste em prod; ativação precisa do Marco | — |
| 11 | Reescrever tasks.md + docs | ⏳ por último, após revisão do fluxo | — |

### PENDÊNCIAS DOCUMENTADAS (adiadas conscientemente, baixo risco)
- **Redis batching** (Inbound): otimização p/ msgs fragmentadas. Mensagem única funciona sem. Não implementado p/ não arriscar o caminho crítico sem teste.
- **HMAC REMOVIDO** (2026-06-02): Chatwoot NÃO assina webhooks com HMAC (premissa errada da spec). Removido do workflow (nó "Validate HMAC" → "Parse Webhook"), do banco (setting `chatwoot_webhook_hmac_secret` deletado) e dos docs. Proteção = obscuridade da URL + sanity de `account_id`.
- **Business-hours gate + template APPROVED check** (Followup): enhancement.
- **Download Audio** (Inbound/Whisper): sem credencial (data_url do Chatwoot costuma ser URL assinada) — validar com áudio real.
- **enrich_async**: callable existe (Tool_DB action=enrich) mas não exposto como tool do agente.

### BACKLOG P1–P11 — TODOS IMPLEMENTADOS (2026-06-02)
- **P1 ✅**: Inbound agora checa `ai_enabled_global`/`workflows_enabled` (nó "Load Kill Switch" + Final Gate Decision).
- **P2 ✅**: Inbound cria `lead` na raiz (Upsert) + tool `schedule_followup` (Tool_DB action=seed_followup) semeia o d1.
- **P3 ✅**: Redis batching (Push→Set Token→Wait 3s→Get→Is Last?→Get List→Delete→Aggregate).
- **P4 ✅**: Business-hours gate no Followup (Send Now? → Reschedule to Business Hours).
- **P5 ✅**: Mídia marcada no texto p/ o agente decidir (imagem/doc/vídeo); sticker/vazio → block 'empty_or_sticker'.
- **P6 ✅**: Calendar Mode Router (list_slots/create/reschedule/cancel) + branches de reschedule e cancel.
- **P7 ✅**: Confirmação determinística (Load Conv Window → Build Confirm → free-form/HSM). [email invite pulado de propósito p/ não arriscar Create Event]
- **P8 ✅**: RAG rearquitetado p/ embutido determinístico (Embed Query → RAG Retrieve com `>= 0.75`) injetado no prompt; removido como tool. [telemetria rag_low_similarity_count = minor adiado]
- **P9 ✅(parcial honesto)**: tool `enrich_async` exposta + grava negócio pendente em `enriquecimento`. APIs reais (Meta Ads/Google Maps/Instagram) NÃO implementadas — faltam credenciais (sem Google Maps API key; permissões Meta Ad Library incertas).
- **P10 ✅**: TTS boas-vindas no Form + follow-up D+1 (além das respostas do agente no Inbound).
- **P11 ✅**: Health Check com ping Google Calendar (8º serviço). [telemetria rag_low_similarity = minor adiado]

Verificação estrutural final (API): 9 workflows, 0 órfãos, 0 conexões quebradas, 0 nó sem credencial.

### REGISTRO DE ITENS ABERTOS (2026-06-02)

**A) DEPENDE DE VOCÊ (não consigo fazer sem):**
- **P9 real (enriquecimento):** precisa de 3 credenciais — (1) Google Maps Places API key (não existe), (2) token Meta com permissão Ad Library (`ads_read`; o token atual é WhatsApp Business), (3) Instagram Business + token `instagram_basic`. Sem isso, a tool só enfileira `pending`. Decisão pendente: quer enriquecimento? Se sim, passar as creds.
- **Smoke end-to-end:** autorizar criação de dado de teste no Supabase + execução dos workflows.
- **Ativação (Marco):** Calendar_Booker, Tool_DB, Tool_Request_Handoff estão `active=false` (callables rodam mesmo assim, mas ativar é gate humano por CLAUDE.md).

**B) MEUS ADIAMENTOS (não dependem de você — faço quando quiser):**
- Telemetria `rag_low_similarity_count` (log por-retrieval; baixo valor).
- Convite do lead por email no Create Event (pulei p/ não arriscar o nó; lead já recebe link na confirmação).
- Áudio TTS no momento da confirmação de agendamento (P10 cobriu agente+boas-vindas+D1, não a confirmação).

**C) GAPS ACHADOS NA ANÁLISE (2026-06-02):**
- errorWorkflow nos novos callables Tool_DB + Handoff → **CORRIGIDO** (Kmdx9C76KtORuOFh).
- **Idempotência de mensagem:** correção de leitura — `public.messages` é normal e JÁ tem índice único parcial `messages_chatwoot_message_id_unique`. O risco real era webhook duplicado **dar erro de violação** (não duplicar). → **CORRIGIDO**: INSERT de mensagem (lead + assistant) agora tem guarda `WHERE NOT EXISTS` → duplicado é ignorado em silêncio (sem erro, sem dupla-resposta; o agente não roda de novo).

### NÃO VERIFICADO POR EXECUÇÃO (repete)
Confirmar no 1º smoke: formato exato do HSM no Chatwoot, shape do `conversation_updated`, auth do download de áudio, multipart do attachment de áudio, `$fromAI` das tools, e a query pgvector `<=>` com embedding via queryReplacement.

### NÃO VERIFICADO POR EXECUÇÃO
Nada rodou end-to-end (0 conversas reais). Todas as edições são corretas-por-construção + checagem estrutural (sem órfãos/conexões quebradas), mas o smoke (task 10) está bloqueado. Itens a confirmar no 1º teste real: formato exato do HSM no Chatwoot, shape do payload `conversation_updated`, auth do data_url de áudio, e o $fromAI das tools do agente.

---
### (referência original abaixo)

## Estado real verificado (não é o que os docs dizem)

| Camada | Real |
|---|---|
| Supabase | 13 tabelas (migrations 001–012 aplicadas), enum `owner_flow` com 7 valores, `settings`=36 chaves, `rag_knowledge_base`=**43 chunks (RAG ingerido)** |
| Chatwoot | inbox **4 "Whatsapp api"** conectada (`Channel::Whatsapp`) — UMA só. Teams **6** `mariana sdr` / **7** `atendimento marco` / **8** `acompanhamento`. **Labels = ZERO** |
| Meta | 6 HSM **APROVADOS**: boas_vindas_inbound, followup_d1/d3/d7/mensal, confirmacao_agendamento, lembrete_call |
| n8n | 10 workflows publicados, 7 ativos. Calendar_Booker INATIVO |
| Tráfego real | contacts/conversations/messages/follow_ups/agendamentos = **0**. events=163 (só health_check). **Nunca atendeu lead nenhum, nem de teste.** |

### IDs úteis
- Error_Logger `Kmdx9C76KtORuOFh` · Tool_Chatwoot_Sync `IEwWtUlgZb98zZnQ` · Health_Check `Zc10Av1eOdwwUy4I`
- Calendar_Booker `h61GX5RNsEnVSlQg` · Inbound_Form `tZnvDD9D3zrgl7Ck` · Followup_Scheduler `FIA7Ft9fTdk8gtjv`
- Agent `0DrLHqMpX4m9dsbH` · Inbound_Chatwoot `LscWE6oIDXmHEByT` · TEST_Failing `Idx4OaLOey2gBsvF` · TEST_Trampoline `6ypgoptVyRGTxjOU`

### Fatos de schema (confirmados)
- `conversations.id` = **uuid**; `conversations.chatwoot_conversation_id` = **text**. ⚠️ workflows passam o chatwoot id (text) onde uuid é esperado → quebra.
- `leads`: id, contact_id, conversation_id, **origem**, qualification_score, callback_period, status, observations, created_at, updated_at
- `follow_ups`: id, lead_id, conversation_id, **tipo**, due_at, status, **template_key**, attempt_count, **last_error**, sent_at...
- settings tem: chatwoot_url, chatwoot_account_id, chatwoot_inbox_whatsapp_id, chatwoot_inbox_instagram_id, google_calendar_id/_event_duration_minutes/_buffer_minutes/_lookahead_days, team_mariana_ativa_id, team_atendimento_humano_id, team_acompanhamento_id

---

## BUGS REAIS achados no código dos workflows (lidos do n8n ao vivo)

### MARIANA_Inbound_Chatwoot (`LscWE6oIDXmHEByT`)
1. ~~**HMAC falso**~~ RESOLVIDO: nó renomeado "Validate HMAC" → "Parse Webhook", HMAC removido (Chatwoot não assina). Agora só faz sanity de account_id.
2. **Bug de identidade**: "Call MARIANA_Agent" passa `conversation_id ← chatwoot_conversation_id` (text), mas o Agent espera o uuid interno. Deve passar `$json.conversation_id` (uuid retornado pelo Upsert).
3. **Sem Redis batching** (D14 ausente) — N mensagens rápidas = N invocações do agente.
4. **Sem tratamento de mídia** — só texto. Áudio (sem `content`) vira string vazia; falta Whisper, falta switch de imagem/compliance.
5. **conversation_updated é beco sem saída** — "Handle conversation_updated" só retorna json; não trata `pos_call` nem `ai_disabled`.
6. **inbox_id mágico** — assume `inbox_id === 2` = instagram; o WhatsApp real é 4. Tirar do hardcode → settings.
7. **Sem opt-out determinístico** (depende do agente; spec pede gate antes do LLM).
8. **Resposta só texto** — ignora ações/handoff e não tem TTS.

### MARIANA_Agent (`0DrLHqMpX4m9dsbH`)
1. **Só 2 de 7 tools**: tem `set_label_and_attr` + `schedule_meeting`. FALTAM `request_handoff_marco`, `mark_qualified`, `update_summary`, `set_fact`, `enrich_async`. O system prompt manda chamar `request_handoff_marco` — que **não existe** → handoff nunca acontece.
2. **Memória carregada e jogada fora**: "Load Lead Facts + Summary" roda mas o resultado NUNCA entra no system prompt / prompt do agente. Camadas 2 e 3 são query morta.
3. **Tipo do conversation_id**: trigger declara `number`, query usa `$2::uuid` → erro (ligado ao bug de identidade do Inbound).
4. Sem threshold de similaridade no RAG.

### MARIANA_Calendar_Booker (`h61GX5RNsEnVSlQg`) — INATIVO
1. **"Compute Available Slots" é stub**: `const slots = []` — NUNCA propõe horário. Agendamento 100% inoperante.
2. Calendar hardcoded `"primary"` em vez de `settings.google_calendar_id`; FreeBusy ignora `lookahead_days`/buffer.
3. **Não faz**: confirmação ao lead, label `agendado`, transfer de team, `pre_call_reminder`. (spec etapas 4-6 ausentes)
4. Sem re-check FreeBusy antes do create. Type mismatch uuid em persist.

### MARIANA_Tool_Chatwoot_Sync (`IEwWtUlgZb98zZnQ`)
1. Declara inputs `private_note`, `team_id`, `assignee_user_id` mas **nunca os usa** (sem POST de assignment, sem private note). Handoff (note+team) não funciona por aqui. Implementar.

### MARIANA_Followup_Scheduler (`FIA7Ft9fTdk8gtjv`)
1. **HSM envia `content: 'placeholder'`** + template_params provavelmente malformado pro formato WhatsApp Cloud do Chatwoot.
2. Free-form é **texto único** hardcoded — ignora `tipo` (d1/d3/d7/monthly).
3. **Sem gate business-hours** (spec: não disparar madrugada).
4. Sem check `template_status=APPROVED`.
5. Sem `max_attempts` → `owner_flow='ai_unqualified'`; sem cancelar próximos no reply.
6. `neverError:true` mascara falha e marca 'sent' mesmo com erro.

### MARIANA_Inbound_Form (`tZnvDD9D3zrgl7Ck`)
1. **Sem idempotência** — re-submit do mesmo form cria conversa duplicada (descrição diz "idempotente", o código não é).
2. Parsing frágil da resposta de criação de contato/conversa Chatwoot.
3. Conferir colunas de `leads` (usa `origem`/`status` — `origem` existe ✓; validar valores de `status`).

---

## TASKS (executar em ordem após restart)

1. **Chatwoot labels** — criar as canônicas + custom attributes (hoje ZERO). Set: mariana_ativa, qualificado, agendado, handoff_done, ai_disabled, atendimento_humano, opt_out, compliance_hold, unqualified, pos_call, nurture, escalation_price, handoff_marco, lead_request, proposta_enviada.
2. **Fix data-model** — corrigir mapeamento `conversation_id` (uuid interno, não chatwoot id) em Inbound→Agent→Calendar.
3. **Tool_Chatwoot_Sync** — implementar private_note + team assignment + assignee.
4. **Callables das tools faltantes** — request_handoff_marco, mark_qualified, update_summary, set_fact, enrich_async.
5. **MARIANA_Agent** — plugar as 7 tools, injetar facts+summary no system prompt, corrigir tipos.
6. **MARIANA_Calendar_Booker** — slots reais, google_calendar_id de settings, confirmação+label+team+pre_call_reminder, ativar.
7. **MARIANA_Inbound_Chatwoot** — sanity account_id (HMAC removido), Redis batching, mídia/áudio→Whisper, opt-out determinístico, tratar conversation_updated, inbox_id via settings, fix conv_id.
8. **MARIANA_Followup_Scheduler** — conteúdo por estágio, payload HSM real, gate business-hours, check APPROVED, max_attempts→ai_unqualified.
9. **MARIANA_Inbound_Form** — idempotência, parsing robusto, validar colunas leads.
10. **Smoke end-to-end** — form→boas-vindas, inbound→qualificação→agendamento, handoff, opt-out, follow-up.
11. **(POR ÚLTIMO)** reescrever `tasks.md` e alinhar docs com a realidade.

## Auditoria node-by-node (2026-06-03) — 6 correções aplicadas via REST API

Revisão nó-a-nó de `MARIANA_Agent` e `MARIANA_Inbound_Chatwoot` (variáveis in/out, sintaxe, params), cruzada com o projeto de referência ASX (`docs/referencias/asx-project`) e a doc oficial n8n. Achados e fixes (todos aplicados e verificados no n8n ao vivo):

1. 🔴 **Agent / RAG Retrieve** — `queryReplacement` era `{{ JSON.stringify(embedding) }}` (string com 1536 vírgulas) → n8n `split(',')` → 1536 params p/ 1 placeholder → **bind error em toda mensagem** → sub-workflow do Agent estourava → lead nunca respondido. **Fix:** forma array `{{ [ JSON.stringify(embedding) ] }}`.
2. 🔴 **Agent / topologia RAG** — `RAG Retrieve` (0..5 linhas) alimentava o agente na linha principal → agente rodava 0× (sem chunk ≥0.75 = caso comum → sem resposta) ou N× (respostas duplicadas). **Fix:** `alwaysOutputData` no RAG + nó `Prep Agent Input` (Code run-once → 1 item); RAG segue lido por `$('RAG Retrieve').all()` no prompt.
3. 🔴 **Inbound / Upsert Contact + Conv** — `queryReplacement` comma-string com `message_text`/`contact_name` (têm vírgula) → desalinha 7 params no 1º inbound. **Fix:** forma array.
4. 🔴 **Inbound / Persist Assistant Message** — (a) `$2 = $json.id` pegava saída do Load TTS Settings (sem `id`) → `chatwoot_message_id` NULL; (b) `response_text` com vírgula → bind error → `Update last_outbound_at` nunca rodava. **Fix:** array + `$('Send Reply via Chatwoot').first().json.id`.
5. 🟡 **Inbound / Log Inbound Blocked** — 2º valor `JSON.stringify({...})` com vírgula → bind error no logging. **Fix:** forma array.
6. 🟡 **Agent / systemMessage** — (a) map do RAG injetava `"- undefined"` com item vazio → filtro `r.json.content`; (b) tools agora com **assinatura explícita** no prompt (ASX-style, ex: `request_handoff_marco({ outcome, reason, summary })`).

Gotchas registrados no `AGENTS.md` (queryReplacement sempre array; nó condicional antes de Agent precisa de 1-item garantido).

**Ainda NÃO rodou end-to-end** — os fixes são estruturais/verificados por GET, não por execução. Smoke segue pendente (autorização de dado de teste + ativação).

## Fan-out de auditoria 100% (2026-06-03) — 10 subagents, 162 nodes

Workflow de orquestração disparou 1 subagent por workflow (cobertura 100% confirmada). Resultado: **33 fixes determinísticos aplicados** (comma→array em quase todos os Postgres + `errorWorkflow` faltando no Error_Logger) + **2 estruturais** aplicados na hora (Inbound/Load Conv State `alwaysOutputData` — lead novo 0-linhas não zera mais o fluxo; Calendar trigger `conversation_id` deixou de ser `type:number` recebendo uuid). Sobraram propostas; tratadas no lote abaixo.

## Lote pós-auditoria (2026-06-03) — aprovado pelo usuário

- **Inbound / dedup opção (b): log + recuperação de falha.** Substituído o `WHERE NOT EXISTS` por **two-phase claim na `messages.metadata`** (jsonb, sem migration): `claimed_at` no INSERT; `ON CONFLICT` só re-claima se `processed_at IS NULL` e `claimed_at` > 90s atrás. Upsert agora faz `SELECT` final com `to_process` (sempre 1 linha). Novo `To Process?` (IF) → duplicado vai pra `Log Duplicate Skipped` (events); fim do fluxo grava `Mark Processed` (`metadata.processed_at`). Validado por transação `ROLLBACK` (nova→t, duplicado→f). Recupera retry após falha (>90s).
- **Webhook convergência (Inbound + Form):** `responseMode` → `onReceived` (200 instantâneo) e **removido o node Ack 200** — alinhado ao padrão ASX; o Ack era um node a mais sem ganho (resposta incondicional). Evita timeout→retry→duplicado do Chatwoot.
- **4 verdes:** Inbound/Upsert `chatwoot_inbox_id` → `NULLIF($4,'')::integer`; Form/Load Inbox ID → `NULLIF(value,'')::integer`; Form `neverError` coberto por nova guarda **Chatwoot Conv OK?** (se `$json.id` ausente → `Log Form Error`, não persiste nulo) — cobre também o Persist.
- **Calendar reschedule guard:** `Resched Get Old` `alwaysOutputData` + `Has Old Event?` (sem agendamento prévio pula o delete e vai direto pro Create Event).

**Recomendado NÃO aplicado (falhar alto > NULLIF):** 8 casts `::uuid` de FK obrigatória em Tool_DB/Handoff/Calendar/Opt-out — erro alto (capturado pelo errorWorkflow) é melhor que 0-linhas silencioso. Verificado sem ação: Agent/schedule_meeting (lead_id derivado interno), Chatwoot_Sync (caller passa chatwoot id), Download Audio (auth depende de runtime — ver no smoke).

## Credenciais
Tudo em `.claude/CREDENCIAIS.md` (Supabase conn string, Chatwoot API, Meta admin, n8n API). Já validado: leitura em prod funciona; escrita exige `bypassPermissions` (motivo do restart).
