# Arquitetura ATUAL — Mariana (estado real)

**DESATUALIZADO - NAO USAR COMO FONTE DA VERDADE**

> **Descreve o fluxo como está implementado no n8n ao vivo em 2026-06-02**, após as correções base + P1–P11. NÃO é spec aspiracional. Fonte de verdade = workflows ao vivo no n8n; este doc é um retrato. IDs em `.claude/CREDENCIAIS.md`.

## 1. Visão geral

**Mariana** é uma SDR conversacional (Claude Sonnet 4.6) que se passa por humana, atende leads em WhatsApp (e Instagram, quando a inbox existir) **via Chatwoot como transport único**, qualifica em até 5 perguntas, agenda call de 45min no Google Calendar do Marco, mantém cadência de follow-up e faz handoff. Áudios TTS (ElevenLabs) reforçam a persona.

**Transport:** o n8n nunca fala Meta direto para mensagens. Recebe webhook do Chatwoot e responde via API Chatwoot. Meta só para HSM administrativo.

## 2. Workflows (10) — todos com `errorWorkflow = MARIANA_Error_Logger`

| Workflow | Tipo | Papel |
|---|---|---|
| `MARIANA_Error_Logger` | errorTrigger | INSERT `events('infra_error')` |
| `MARIANA_Health_Check` | schedule */10min | ping 8 serviços (Chatwoot, Meta, Supabase, OpenAI, Anthropic, ElevenLabs, Redis, **Google Calendar**) + `health_snapshot()` → `events('health_check')` |
| `MARIANA_Inbound_Chatwoot` | webhook | **único receptor de mensagens** |
| `MARIANA_Inbound_Form` | webhook | formulário externo proativo |
| `MARIANA_Agent` | callable | cérebro (LLM + memória + RAG + tools) |
| `MARIANA_Calendar_Booker` | callable | agenda Google Calendar (list/create/reschedule/cancel) |
| `MARIANA_Followup_Scheduler` | schedule */15min | cadência de follow-up |
| `MARIANA_Tool_Chatwoot_Sync` | callable | única escrita Chatwoot (labels/attrs/note/team/assignee) |
| `MARIANA_Tool_DB` | callable | persistência (set_fact/update_summary/mark_qualified/enrich/seed_followup) |
| `MARIANA_Tool_Request_Handoff` | callable | handoff para o Marco |

## 3. Fluxo Inbound (MARIANA_Inbound_Chatwoot) — detalhado

```
Webhook Chatwoot (responseMode=onReceived: 200 instantâneo, SEM node Ack 200) → Parse Webhook (sanity account_id; SEM HMAC)
  → Route by Event:
    ├─ message_created → Incoming or Outgoing?
    │   ├─ incoming → Is Audio?
    │   │     ├─ audio → Download Audio → Transcribe Audio (Whisper) → Compute Gates
    │   │     └─ resto → Compute Gates
    │   │   Compute Gates (normaliza texto; áudio→transcript; mídia→nota p/ agente;
    │   │                  detecta channel e opt-out; sticker/vazio marcado)
    │   │     → REDIS BATCHING: Batch Push → Set Token → Wait 3s → Get Token → Is Last Msg?
    │   │         ├─ não-última → (fim; outra execução processa o burst)
    │   │         └─ última → Get List → Delete → Batch Aggregate (junta o burst)
    │   │           → Load Kill Switch → Load Conv State → Query Chatwoot History
    │   │           → Final Gate Decision → Block or Proceed?
    │   │               ├─ block → Log Inbound Blocked
    │   │               └─ proceed → Upsert Contact + Conv (contact/conv/LEAD + CLAIM da msg na metadata; SELECT sempre 1 linha c/ to_process)
    │   │                   → To Process? (to_process==true?)
    │   │                       ├─ não (duplicado/já processado) → Log Duplicate Skipped (events) → fim
    │   │                       └─ sim → Opt-out?
    │   │                           ├─ sim → Handle Opt-out (do_not_contact + owner_flow=opt_out) → Apply Opt-out Label
    │   │                           └─ não → Call MARIANA_Agent → Send Reply via Chatwoot
    │   │                               → Load TTS Settings → TTS? (enable_tts + whatsapp + 40-350 chars)
    │   │                                   ├─ sim → Generate TTS (ElevenLabs) → Post Audio (attachment) → Persist Assistant Message
    │   │                                   └─ não → Persist Assistant Message
    │   │                               → Update last_outbound_at → Mark Processed (metadata.processed_at)
    │   └─ outgoing → Check IA Match (120s) → Human Takeover? → Flip owner_flow=human_daytime → Log
    └─ conversation_updated → Handle conversation_updated → Conv Update Side-effects
            (ai_disabled/atendimento_humano → bloqueia IA; pos_call → agenda NPS)
```

### Gates determinísticos (ordem real, no Final Gate Decision)
1. label `ai_disabled`/`atendimento_humano`/`agendado` (Compute Gates)
2. **texto vazio/sticker** → block `empty_or_sticker`
3. **kill-switch global** `ai_enabled_global` + `workflows_enabled.MARIANA_Inbound_Chatwoot`
4. defesa em profundidade lead novo (journey_started_at + histórico Chatwoot)
5. `owner_flow` ≠ `ai_active`
6. `do_not_contact`

### Idempotência (two-phase claim + recuperação de falha)
O webhook do Chatwoot é at-least-once (reenvia em timeout/falha). O Upsert faz um **claim** da mensagem do lead na coluna `messages.metadata` (jsonb): grava `claimed_at` no INSERT, e no `ON CONFLICT` só re-claima se `processed_at IS NULL` **e** o `claimed_at` for mais velho que 90s. O `SELECT` final sempre retorna 1 linha com `to_process`:
- **mensagem nova** → `to_process=true` → processa.
- **duplicado recém-claimed (<90s)** → `to_process=false` → `Log Duplicate Skipped` e encerra (não duplica resposta).
- **retry após falha (claimed >90s, nunca processado)** → `to_process=true` → **reprocessa** (recuperação).
No fim do fluxo, `Mark Processed` grava `metadata.processed_at` — só então a mensagem conta como concluída. (A `Persist Assistant Message` mantém guarda própria por `chatwoot_message_id`.)

### Mídia
- **áudio** → Whisper transcreve.
- **imagem/documento/vídeo** → texto recebe uma nota instruindo o agente (compliance p/ doc, contexto p/ imagem, handoff p/ vídeo).
- **sticker/reaction/vazio** → bloqueado (`empty_or_sticker`).

## 4. MARIANA_Agent (cérebro)

`On Agent Call` (inputs: conversation_id **uuid**, contact_id uuid, message_text, channel, contact_phone, contact_name, chatwoot_conversation_id)
→ Load Lead Facts + Summary → **Embed Query** (OpenAI) → **RAG Retrieve** (pgvector, `similarity >= 0.75`, top-5, **Always Output Data**) → **Prep Agent Input** → Mariana SDR Agent → Build Agent Response (`response_text`).

- **Modelo:** Claude Sonnet 4.6, temp 0.4, maxIterations 8.
- **Memória 3 camadas:** buffer (Postgres Chat Memory, sessionKey `mariana_{conversation_id}`, 25 msgs) + summary (`conversation_summaries` via tool) + facts (`lead_facts` via tool). Facts+summary injetados no system prompt.
- **RAG:** embutido e determinístico (NÃO é tool); threshold 0.75; injetado no prompt via `$('RAG Retrieve').all()`. **NÃO multiplica o agente:** o `Prep Agent Input` (Code, run-once) garante exatamente **1 item** na entrada do agente independente de quantos chunks o RAG retorne (0..5); o RAG tem `alwaysOutputData` para não zerar o item quando 0 chunks. Param do vetor vai em **forma array** (`{{ [ JSON.stringify(embedding) ] }}`) — senão o n8n faria `split(',')` nos 1536 números. Se vazio, o agente não inventa.
- **Tools no prompt:** o `systemMessage` enumera a **assinatura exata** de cada tool (ASX-style, ex: `request_handoff_marco({ outcome, reason, summary })`) — os campos fixos (`conversation_id`/`contact_id`) são injetados por expressão; só os campos que o modelo decide vão via `$fromAI`.
- **7 tools** (todas `toolWorkflow`, com IDs injetados do contexto via expressão + campos via `$fromAI`):
  - `set_label_and_attr` → Tool_Chatwoot_Sync (usa chatwoot_conversation_id)
  - `schedule_meeting` → Calendar_Booker (modes list_slots/create/reschedule/cancel)
  - `request_handoff_marco` → Tool_Request_Handoff
  - `set_fact` / `update_summary` / `mark_qualified` / `enrich_async` / `schedule_followup` → Tool_DB (por `action`)

## 5. Callables

- **Tool_Chatwoot_Sync:** GET+merge+POST labels; PATCH custom_attributes; POST assignment (team/assignee, condicional); POST private note (condicional). Input `conversation_id` = **chatwoot id**.
- **Tool_DB:** switch por `action` → set_fact (`lead_facts`), update_summary (`conversation_summaries`), mark_qualified (`leads`), enrich (grava negócio pendente em `enriquecimento`), seed_followup (cria `follow_ups` d1).
- **Tool_Request_Handoff:** mapeia outcome→owner_flow, UPDATE conversa, chama Chatwoot_Sync (label handoff_done + outcome + private note + team Atendimento Humano), INSERT `events('handoff_complete')`. Recebe conversation_id **uuid** e busca o chatwoot id.

## 6. MARIANA_Calendar_Booker (4 modos via Mode Router)

- **list_slots** → Get FreeBusy → Compute Available Slots (cálculo real: business hours, buffer, holidays, lookahead) → Response Slots.
- **create** → Create Event (Google Meet auto, calendar de settings) → Persist Agendamento (CTE cria lead se faltar) → Apply Label + Team (`agendado` + team Acompanhamento) → Create Pre-call Reminder (follow_up 1h antes) → confirmação (Load Conv Window → Build Confirm → free-form se dentro 24h / HSM `confirmacao_agendamento` se fora) → Log.
- **reschedule** → Resched Get Old (`alwaysOutputData`) → **Has Old Event?** (se existe evento antigo: deleta + marca `reschedule`; se não: pula direto pro Create Event) → entra no fluxo create.
- **cancel** → deleta evento + marca `cancelled` + owner_flow=ai_active + remove label `agendado`.

## 7. MARIANA_Followup_Scheduler (*/15min)

Check Global Gates (`ai_enabled_global` + `workflows_enabled` + business_hours) → Should Proceed? → Pick Eligible Follow-Ups (`FOR UPDATE SKIP LOCKED`, status='scheduled' AND due) → loop:
Compute Window 24h (texto por estágio d1/d3/d7/monthly; janela 24h; **business hours**; próximo estágio) → **Send Now?** (se fora do horário e não-urgente → Reschedule to Business Hours) → Dentro Janela 24h? (free-form vs HSM) → [d1 free-form → TTS] → Mark Sent → **Schedule Next or Close** (encadeia d1→d3→d7→monthly; após monthly → owner_flow=ai_unqualified) → Log.

## 8. MARIANA_Inbound_Form

Webhook (responseMode=onReceived, SEM Ack 200) → Validate/Normalize → Upsert Contact → **Check Existing Conv** (idempotência: pula se já há conversa ativa) → Load Inbox ID (`NULLIF(value,'')::int`) → Find/Create Chatwoot Contact → Create Conversation → **Chatwoot Conv OK?** (se `$json.id` ausente → Log Form Error e encerra; senão segue) → Persist Conversation + Lead → Send HSM `boas_vindas_inbound` → **Gen Welcome TTS → Post Welcome Audio** → Log.

## 9. Banco (Supabase) — pontos críticos

- **`conversations.id` = uuid (interno); `chatwoot_conversation_id` = text.** Tools/Supabase usam o uuid; API Chatwoot usa o chatwoot id.
- Tabelas: contacts, conversations, messages (índice único parcial em `chatwoot_message_id`), leads, agendamentos, follow_ups, events, conversation_summaries, lead_facts, enriquecimento, rag_knowledge_base (43 chunks), settings (~35 chaves).
- `owner_flow` ENUM: ai_active, human_daytime, handoff_marco, ai_unqualified, opt_out, agendado, compliance_hold.
- Chatwoot: account 1, inbox WhatsApp = 4, teams 6 (mariana sdr) / 7 (atendimento marco) / 8 (acompanhamento), 15 labels.

## 10. O que NÃO está implementado (ver PLANO-CORRECAO-FLUXO.md)

- **Enriquecimento real** (Meta Ads/Google Maps/Instagram) — só enfileira pendente; faltam credenciais.
- Telemetria `rag_low_similarity_count`; convite do lead por email no Calendar; áudio TTS na confirmação de agendamento.
- **Nada rodou end-to-end ainda** — smoke pendente (precisa autorização p/ dado de teste + ativação dos callables pelo Marco).
- Segurança do webhook = obscuridade da URL + sanity `account_id` (Chatwoot não assina; HMAC removido).
