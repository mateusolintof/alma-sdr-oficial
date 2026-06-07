# Auditoria 04 — Agendamento, Follow-up & Formulário Inbound

> **Data:** 2026-06-05 · **Fonte:** workflows VIVOS no n8n (REST API) + ground-truth do schema/settings Supabase (`postgres.gaytbrlojmhqedwrpkml`).
> **Escopo:** `MARIANA_Calendar_Booker` (`h61GX5RNsEnVSlQg`), `MARIANA_Followup_Scheduler` (`FIA7Ft9fTdk8gtjv`), `MARIANA_Inbound_Form` (`tZnvDD9D3zrgl7Ck`).
> Os três estão `active: true`. Sub-workflow auxiliar auditado: `MARIANA_Tool_Chatwoot_Sync` (`IEwWtUlgZb98zZnQ`).

---

## 0. Estado real do banco (ground-truth, no momento da auditoria)

`settings` (jsonb) — chaves consumidas pelos 3 WFs:

| key | value | obs |
|---|---|---|
| `google_calendar_id` | `"primary"` | **calendarId do Marco = `primary`** (NÃO é um ID de calendário dedicado) |
| `google_calendar_event_duration_minutes` | `45` | |
| `google_calendar_buffer_minutes` | `15` | |
| `google_calendar_lookahead_days` | `5` | |
| `business_hours` | `{"start":"09:00","end":"18:00","days":[1,2,3,4,5],"timezone":"America/Sao_Paulo"}` | jsonb **object** |
| `holidays` | `[]` | vazio |
| `team_acompanhamento_id` | `8` | confirma o move pro acompanhamento |
| `ai_enabled_global` | `true` | |
| `workflows_enabled` | `{"MARIANA_Inbound_Form":true,"MARIANA_Inbound_Chatwoot":true,"MARIANA_Followup_Scheduler":false}` | ⚠️ **Followup está DESLIGADO** (gate `false`) |
| `meta_24h_window_grace_seconds` | `60` | |
| `chatwoot_inbox_whatsapp_id` | `4` | |
| `followup_max_attempts` | `4` | **existe mas NENHUM WF lê** (ver Risco R-F3) |

Schema confirmado (todas as colunas escritas existem): `agendamentos`, `follow_ups`, `lead_facts (UNIQUE(contact_id,key))`, `conversations (current_team_id int, last_inbound_at, state, journey_started_at)`, `contacts (UNIQUE(phone), do_not_contact)`, `leads (origem,status)`, `events`.
Dados ao vivo: `agendamentos` e `follow_ups` **vazias** (pré-lançamento); `events` só tem `health_check`/`infra_error`/`workflow_success` (os event_types novos — `appointment_scheduled`, `followup_sent`, `form_received`, etc. — ainda não dispararam).

---

## 1. Sumário por workflow (gatilho → lógica → estados que escreve)

### 1.1 `MARIANA_Calendar_Booker` — `h61GX5RNsEnVSlQg` (27 nós)

**Gatilho:** `On Calendar Tool Call` = `executeWorkflowTrigger`. **É uma sub-workflow chamada como TOOL pelo agente** (não webhook, não schedule). Inputs declarados: `lead_id`, `conversation_id`, `mode`, `slot_iso`, `lead_email`, `lead_name`.

**Roteamento:** `Load Calendar Settings` (lê settings) → `Build Context` (consolida settings + defaults) → `Mode Router` (switch por `mode`) com 4 saídas + fallback:

| `mode` | saída | cadeia | Response |
|---|---|---|---|
| `list_slots` | 0 → `Get FreeBusy` | FreeBusy → `Compute Available Slots` → `Response Slots` | `{ok:true, mode:"list_slots", slots:[...]}` |
| `create` | 1 → `Create Event` | (ver cadeia create abaixo) | `{ok:true, mode:"created", meeting_url, scheduled_at}` |
| `reschedule` | 2 → `Resched Get Old` | `Has Old Event?`→(del antigo + marca `reschedule`)→`Create Event`→cadeia create | idem create |
| `cancel` | 3 → `Cancel Get Old` | del evento → `Cancel Mark` → `Cancel Remove Label` → `Response Cancelled` | `{ok:true, mode:"cancelled"}` |
| (outro) | fallback "extra" | **não conectado** → no-op | — |

**Cadeia `create`** (compartilhada por create e reschedule):
`Create Event` (googleCalendar) → `Persist Agendamento` (INSERT agendamentos + move team) → `Apply Label + Team` (sub-WF Chatwoot Sync) → `Create Pre-call Reminder` (agenda follow-up `pre_call_reminder`) → `Load Conv Window` → `Build Confirm` → `Confirm Within 24h?` → free-form **ou** HSM → `Log Scheduled Event` → `Response Created`.

**Estados que ESCREVE:**
- `conversations.current_team_id` → **`team_acompanhamento_id` (=8)** ao criar/reagendar (dentro do `Persist Agendamento`, via subselect em settings); → **`6`** ao cancelar (`Cancel Mark`).
- `agendamentos`: INSERT `status='agendado'` (create); UPDATE `status='reschedule'` (no reagendamento, no registro antigo); UPDATE `status='cancelled'` (cancel).
- `leads`: INSERT `status='qualified', origem='whatsapp_inbound'` SE ainda não existir lead pra aquela conversa.
- `follow_ups`: INSERT `tipo='pre_call_reminder', template_key='lembrete_call', due_at = slot − 1h`.
- `events`: INSERT `event_type='appointment_scheduled'`.
- **Lado Chatwoot** (via sub-WF `MARIANA_Tool_Chatwoot_Sync`): POST `/assignments` `team_id=8` + label `agendado` (create); `team_id=6` + remove label `agendado` (cancel). → **DB e Chatwoot são escritos nos dois lados.**

**calendarId do Marco:** `{{ $('Build Context').first().json.calendarId }}` = `settings.google_calendar_id` = **`primary`** (RL mode `id`).

**Config dos nós googleCalendar:**
- `Create Event`: `resource=event, operation=create`; `start={{slot_iso}}`, `end=DateTime.fromISO(slot_iso).plus({minutes: durationMinutes})`; `conferenceDataUi.hangoutsMeet` (gera Google Meet); summary `Call Marco x {lead_name}`.
- `Get FreeBusy`: `resource=calendar, operation=availability`; `timeMin=$now`, `timeMax=$now+lookaheadDays`; `outputFormat=bookedSlots`, timezone `America/Sao_Paulo`.
- `Resched Delete Old` / `Cancel Delete Event`: `resource=event, operation=delete`; eventId vindo do registro antigo.

**Decisão free-form vs HSM (confirmação):** `Build Confirm` calcula `within24h = (now − last_inbound_at) < 24h−60s`. `Confirm Within 24h?` → output0 free-form (texto plain), output1 HSM `confirmacao_agendamento` (UTILITY, 4 params: nome/data/hora/meeting). Envio via `POST /conversations/{chatwoot_id}/messages` (cred `chatwoot`, `neverError:true`).

---

### 1.2 `MARIANA_Followup_Scheduler` — `FIA7Ft9fTdk8gtjv` (16 nós)

**Gatilho:** `Every 15 minutes` = scheduleTrigger, cron `*/15 * * * *`.

**Fluxo:**
`Check Global Gates` (lê `ai_enabled_global`, `workflows_enabled.MARIANA_Followup_Scheduler`, `grace_seconds`, `business_hours`) → `Should Proceed?` (IF: `ai_enabled_global==true AND wf_enabled==true`) → se não, `Skip — gates off`; se sim, `Pick Eligible Follow-Ups` (claim atômico) → `Loop Per Follow-Up` (splitInBatches `batchSize:1`).

Por item: `Compute Window 24h` (decide janela + texto + cadência + horário comercial) → `Send Now?` (IF `shouldSendNow`):
- output0 → `Dentro Janela 24h?` (IF `within24h`): out0 `Send Free-Form` (texto plain), out1 `Send HSM Template` → ambos → `Mark Follow-Up Sent` → `Schedule Next or Close` → `Log Followup Sent` → volta pro loop.
- output1 → `Reschedule to Business Hours` (reagenda `due_at` pro próximo horário comercial, sem enviar) → volta pro loop.

**Estados que ESCREVE:**
- `follow_ups`: claim `status='in_progress', attempt_count+1` (na seleção); `status='sent', sent_at=now()` (após envio); INSERT do próximo estágio da cadência `status='scheduled'` (gated por `hasNext`); UPDATE `due_at` + `status='scheduled'` (reschedule fora do horário comercial).
- `events`: INSERT `event_type='followup_sent'`.
- **NÃO toca `current_team_id`** (correto — followup não muda posse).
- Envio: `POST /conversations/{chatwoot_id}/messages` (cred `chatwoot`).

**Cadência D+1/D+3/D+7/mensal** (lógica em `Compute Window 24h`):
- `chain = { d1→d3, d3→d7, d7→monthly, monthly→null }`
- `cadence (delay seg) = { d3:259200 (3d), d7:604800 (7d), monthly:2592000 (30d) }`
- `tmpl = { d1:followup_d1, d3:followup_d3, d7:followup_d7, monthly:followup_mensal }`
- `isCadence = tipo ∈ {d1,d3,d7,monthly}`. `pre_call_reminder`/`nps_followup` ⇒ `isCadence=false` ⇒ `hasNext=false` ⇒ **não agendam próximo** (terminam ali). ✅
- **Evita reenvio** por DOIS mecanismos: (a) o claim transacional `FOR UPDATE SKIP LOCKED` + `UPDATE status='in_progress'` na própria CTE de seleção (um item nunca é pego 2×); (b) `NOT EXISTS (... last_inbound_at > created_at)` — **se o lead respondeu depois do follow-up ser criado, ele é descartado** (não reenvia em cima de quem voltou a falar).

**Gate furado de propósito (CONFIRMADO):** a seleção tem
`AND (conv.current_team_id = 6 OR fu.tipo IN ('pre_call_reminder','nps_followup'))`
→ **`pre_call_reminder` e `nps_followup` FURAM o gate de team** e rodam mesmo com a conversa fora do team 6 (ex.: já no team 8 após agendar). Cadências normais (d1/d3/d7/mensal) só rodam com `current_team_id=6`. ✅

**Texto do d3 é niche-agnostic (CONFIRMADO):** free-form d3 = *"...Posso te mostrar rapidamente como a Alma ajuda **negocios como o seu** a crescer?"* — sem citar nicho. ✅ (o HSM `followup_d3` aprovado também é genérico.)

**Decisão free-form vs HSM:** `within24h = (now − last_inbound_at) < 24h − grace_seconds(60)`. Dentro ⇒ free-form; fora ⇒ HSM `template_key`.

---

### 1.3 `MARIANA_Inbound_Form` — `tZnvDD9D3zrgl7Ck` (16 nós)

**Gatilho:** `Webhook Form` = webhook `POST /mariana-inbound-form`, `responseMode: onReceived` (200 instantâneo, conforme padrão ASX).

**Payload esperado do form:**
```json
{ "source": "form",
  "form": { "phone": "(req)", "name": "(req)", "email": "?", "empresa": "?", "setor": "?", "objetivo": "?" } }
```
`Validate + Normalize` **lança erro** se `phone` ou `name` faltarem; normaliza phone via `replace(/[^0-9+]/g,'')`.

**Fluxo:**
`Validate + Normalize` → `Upsert Contact` (ON CONFLICT phone) → `Check Existing Conv` (busca conversa `state='active'` do contato) → `Has Active Conv?`:
- out0 (tem) → `Log Form Skipped` (`form_duplicate_skipped`) — **idempotência: não cria 2ª conversa**.
- out1 (não tem) → `Load Inbox ID` → `Build Context` → `Find/Create Chatwoot Contact` (POST `/contacts`) → `Create Conversation` (POST `/conversations`, `team_id:6`) → `Chatwoot Conv OK?`:
  - out0 (id presente) → `Persist Conversation + Lead` (INSERT conversations `current_team_id=6, channel='form', state='active'` + lead `origem='form_proativo', status='in_qualification'`) → `Seed Form Profile` (lead_facts) → `Send HSM Boas Vindas` (`boas_vindas_inbound`) → `Log Form Received`.
  - out1 (sem id) → `Log Form Error` (`form_chatwoot_error`).

**Estados que ESCREVE:**
- `contacts`: upsert.
- `conversations`: INSERT `current_team_id=6` (atribui team 6 = Mariana atua ✅), `channel='form'`, `state='active'`, `journey_started_at=now()`.
- `leads`: INSERT `origem='form_proativo', status='in_qualification'`.
- `lead_facts`: SEMEIA (ver abaixo).
- `events`: `form_received` / `form_duplicate_skipped` / `form_chatwoot_error`.
- Chatwoot: cria contato + conversa (team 6) + dispara HSM `boas_vindas_inbound` (MARKETING, 1 param: nome).

**lead_facts semeados (CONFIRMADO):** `Seed Form Profile` faz `jsonb_each_text` sobre um objeto montado com **DOIS facts**, ignorando vazios:
- `negocio` = `[empresa, setor].filter(Boolean).join(' - ')`
- `objetivo` = `objetivo`
→ INSERT `confidence=0.9, source_message_id=NULL`, `ON CONFLICT (contact_id,key) DO UPDATE`.
**Os campos `phone`, `name`, `email` do form NÃO viram lead_facts** (vão pra `contacts`). `empresa`/`setor` são fundidos num único fact `negocio`. ⚠️ (ver R-I1).

---

## 2. Query de elegibilidade do Follow-up (VERBATIM)

Nó `Pick Eligible Follow-Ups` (`executeQuery`, sem queryReplacement):

```sql
WITH due AS (
  SELECT fu.*
  FROM public.follow_ups fu
  JOIN public.leads l ON l.id = fu.lead_id
  JOIN public.contacts c ON c.id = l.contact_id
  JOIN public.conversations conv ON conv.id = fu.conversation_id
  WHERE fu.status = 'scheduled'
    AND fu.due_at <= now()
    AND c.do_not_contact = false
    AND (conv.current_team_id = 6 OR fu.tipo IN ('pre_call_reminder','nps_followup'))
  AND NOT EXISTS (SELECT 1 FROM public.conversations cc WHERE cc.id = fu.conversation_id AND cc.last_inbound_at > fu.created_at)
ORDER BY fu.due_at ASC
  LIMIT 50
  FOR UPDATE SKIP LOCKED
)
UPDATE public.follow_ups
SET status = 'in_progress', attempt_count = attempt_count + 1
WHERE id IN (SELECT id FROM due)
RETURNING follow_ups.*,
  (SELECT phone FROM public.contacts WHERE id = (SELECT contact_id FROM public.leads WHERE id = follow_ups.lead_id)) AS contact_phone,
  (SELECT name FROM public.contacts WHERE id = (SELECT contact_id FROM public.leads WHERE id = follow_ups.lead_id)) AS contact_name,
  (SELECT chatwoot_conversation_id FROM public.conversations WHERE id = follow_ups.conversation_id) AS chatwoot_conversation_id,
  (SELECT last_inbound_at FROM public.conversations WHERE id = follow_ups.conversation_id) AS last_inbound_at;
```

> Nota técnica: o `FOR UPDATE SKIP LOCKED` está numa CTE **e** o `UPDATE` é feito numa segunda etapa via `WHERE id IN (SELECT id FROM due)`. O lock vale dentro da transação; como o n8n roda a query numa transação só, o claim é seguro contra execuções concorrentes do schedule (`*/15`). Critério de cadência **não** está na query — está no `Compute Window 24h` (a query só decide *o que está due agora*; o estágio seguinte é semeado pós-envio).

---

## 3. Divergências vs documentação

| # | Item | Doc diz | WF vivo faz | Severidade |
|---|---|---|---|---|
| D1 | **`google_calendar_id`** | docs/README sugerem calendário do Marco | `settings.google_calendar_id = "primary"` → eventos caem no calendário **primário da conta OAuth** `google_calendar`. Se a credencial OAuth não for a conta do Marco, os eventos vão pro calendário errado. **Verificar de quem é o OAuth.** | Alta |
| D2 | **`workflows_enabled.MARIANA_Followup_Scheduler`** | cadência D+1/D+3/D+7/mensal "ativa" | `false` em prod → `Should Proceed?` sempre cai em `Skip — gates off`. **Nenhum follow-up é enviado hoje**, incluindo `pre_call_reminder` (o lembrete 1h antes da call **não dispara** enquanto o gate global do WF estiver off). | Alta |
| D3 | **`followup_max_attempts`** (README cita p/ `followup_mensal` "até followup_max_attempts") | cap de tentativas no mensal | Setting existe (`=4`) mas **nenhuma query/Code lê**. O `monthly` é terminal (`chain.monthly=null`) ⇒ dispara **1× só** e nunca reentra — então não há loop infinito, mas o `followup_max_attempts` é **dead config** e o comportamento "mensal recorrente" prometido **não existe** (manda uma vez e para). | Média |
| D4 | **HSM `category` no Followup** | `lembrete_call`=UTILITY, `nps`=n/d | `Send HSM Template` hardcoda `category:'MARKETING'` pra TODO tipo. Se `pre_call_reminder` cair na via HSM (fora da janela 24h), envia `lembrete_call` rotulado como MARKETING (≠ UTILITY aprovado). | Média (ver R-F4) |
| D5 | **lead_facts do form** | "quais campos do form viram facts" (espera-se mapa rico) | Só 2 facts: `negocio` (empresa+setor fundidos) e `objetivo`. `email`/`name`/`phone` não viram fact. | Baixa/Média |
| D6 | **`leads.origem` no Calendar** | — | `Persist Agendamento` cria lead com `origem='whatsapp_inbound'` mesmo quando a conversa veio do form (`form_proativo`). Só afeta leads agendados que **ainda não tinham** registro em `leads` (caso raro: agendou sem ter passado por qualificação/form). | Baixa |

---

## 4. Riscos

### Calendar_Booker
- **R-C1 (Alta) — calendarId `primary` + OAuth ambíguo:** todos os eventos vão pro calendário "primary" da credencial `google_calendar`. Se essa credencial não for a conta Google do Marco, os agendamentos e o FreeBusy ficam no calendário errado (e o FreeBusy não enxerga a agenda real do Marco → double-booking). **Validar a conta OAuth antes do go-live.**
- **R-C2 (Média) — sem checagem de erro do Google entre `Create Event` e `Persist Agendamento`:** se `Create Event` falhar, `Persist Agendamento` recebe `$('Create Event').first().json.id` undefined → `calendar_event_id` NULL gravado como agendado, e o team já move pra 8. Não há nó de verificação do retorno do Google (diferente do form, que tem `Chatwoot Conv OK?`). Agendamento "fantasma" + posse perdida.
- **R-C3 (Média) — confirmação free-form/HSM com `neverError:true`:** se o POST ao Chatwoot falhar, o fluxo segue pra `Log Scheduled Event`/`Response Created` como sucesso. O agente é informado que agendou e confirmou, mas o lead pode não ter recebido a confirmação. (Trade-off de robustez aceito no projeto, mas é risco de UX.)
- **R-C4 (Baixa) — reschedule sem novo `slot_iso` válido:** `Create Event` no reschedule usa o mesmo `slot_iso` do input; se o agente chamar `reschedule` sem `slot_iso` novo, recria no mesmo horário. Depende do prompt do agente passar o slot correto.

### Followup_Scheduler
- **R-F1 (Alta, atual) — WF desligado:** com `workflows_enabled.MARIANA_Followup_Scheduler=false`, **toda a cadência + o `pre_call_reminder` (lembrete 1h antes) estão inertes**. Isso significa que hoje, mesmo agendando, o lembrete pré-call **não sai**. Ligar o gate é pré-requisito de operação.
- **R-F2 (Média) — `nps_followup` sem texto HSM e sem template aprovado:** `tipo='nps_followup'` tem free-form definido em `Compute Window 24h`, mas **não há template `nps_followup` em `meta-whatsapp/templates/`** nem no README (lista 7 HSMs, nenhum NPS). Se um `nps_followup` cair fora da janela 24h → via HSM com `template_key` que o `Compute Window 24h` **não define** (não está no mapa `tmpl`, que só cobre d1/d3/d7/monthly) ⇒ `template_key` vem do banco (o que foi gravado no INSERT) e pode não existir na Meta ⇒ envio rejeitado. Hoje nada cria `nps_followup` (nenhum WF audita gera esse tipo), então é risco latente, não ativo.
- **R-F3 (Média) — `followup_max_attempts` não aplicado / "mensal" não recorre:** ver D3. A promessa de manutenção mensal recorrente não está implementada; `monthly` é one-shot. Se o desejado for recorrência mensal com teto de 4, falta lógica (re-semear `monthly` com cap em `attempt_count`).
- **R-F4 (Média) — categoria HSM fixa MARKETING:** ver D4. `pre_call_reminder` (UTILITY) enviado como MARKETING fora da janela 24h pode ser barrado/penalizado pela Meta. Além disso o HSM do followup manda **só `processed_params:{'1':contact_name}`** — `lembrete_call` precisa de 3 params ({{1}},{{2}},{{3}}); via esta rota o lembrete sairia malformado. (Na prática o `pre_call_reminder` quase sempre está DENTRO da janela 24h → via free-form, mascarando o bug — mas não é garantido.)
- **R-F5 (Baixa) — `business_hours` em UTC manual (`-3h`):** `Compute Window 24h` faz `now − 3*3600000` pra simular BRT e ignora horário de verão/timezone do setting. Funciona pra fuso fixo −03:00 (Brasil hoje não tem DST), mas é frágil se a política mudar.

### Inbound_Form
- **R-I1 (Média) — perda de granularidade dos facts:** `empresa` e `setor` são fundidos em `negocio` ("Empresa - Setor"). O extrator determinístico downstream e o Marco (custom attributes) perdem `setor` como dimensão separada. Avaliar semear `setor`/`empresa` como facts distintos + `nome`/`email`.
- **R-I2 (Média) — idempotência só por `state='active'`:** `Check Existing Conv` bloqueia 2ª conversa se houver uma `active`. Se a conversa anterior estiver `resolved`/outro estado, um reenvio do form **cria nova conversa + novo lead + novo HSM** (possível duplicidade). Não há dedup por janela de tempo nem por `chatwoot_conversation_id`. Forms reenviados pelo mesmo lead após encerramento geram duplicata.
- **R-I3 (Baixa) — `Find/Create Chatwoot Contact` com `neverError:true` + dependência de shape:** `Create Conversation` lê `payload.contact.id` / `contact_inbox.source_id` do retorno do POST de contato. Se o Chatwoot responder 422 (contato já existe) com shape diferente, `source_id` pode vir undefined → `Create Conversation` falha → `Chatwoot Conv OK?` manda pra `Log Form Error` (degrada com log, bom), mas o lead **não entra** e nenhum retry existe.
- **R-I4 (Baixa) — sem HMAC/auth no webhook:** `mariana-inbound-form` aceita qualquer POST com `form.phone`+`form.name`. Coerente com a decisão "HMAC removido / segurança secundária", mas o endpoint é abusável (criação de contatos/leads/HSM por terceiros). Registrar como dívida consciente.

---

## 5. Confirmações solicitadas (checklist)

**Calendar_Booker**
- ✅ Modos `list_slots` (FreeBusy) e `create` (cria evento + persiste agendamento + INSERT em events) existem; +`reschedule` e `cancel`.
- ✅ Ao agendar grava `conversations.current_team_id = 8` — via `Persist Agendamento` (subselect `team_acompanhamento_id`, hoje =8) **e** lado Chatwoot via sub-WF `/assignments team_id=8`.
- ✅ No cancelamento devolve a `6` — `Cancel Mark` (`UPDATE ... current_team_id=6`) + sub-WF `/assignments team_id=6` (remove label `agendado`).
- ✅ calendarId do Marco = `primary` (ver R-C1).
- ✅ googleCalendar: `Create Event` (event/create + hangoutsMeet), `Get FreeBusy` (calendar/availability, bookedSlots), deletes (event/delete).
- ✅ Input: sub-WF chamada como **tool do agente** (`executeWorkflowTrigger`, inputs lead_id/conversation_id/mode/slot_iso/lead_email/lead_name).

**Followup_Scheduler**
- ✅ Schedule `*/15`.
- ✅ Query de elegibilidade capturada verbatim (§2). Critérios D+1/D+3/D+7/mensal vivem no `Compute Window 24h` (chain/cadence/tmpl); evita reenvio por claim transacional + `NOT EXISTS(last_inbound_at > created_at)`.
- ✅ Free-form vs HSM pela janela 24h (`within24h`, grace 60s).
- ✅ `pre_call_reminder` e `nps_followup` furam o gate de team (`OR fu.tipo IN (...)`).
- ✅ d3 niche-agnostic.
- ✅ Envio via HTTP Chatwoot (`POST /messages`); marca enviado com `status='sent', sent_at=now()`.
- ⚠️ MAS: WF **desligado** em prod (R-F1); `followup_max_attempts` não aplicado / mensal não recorre (R-F3); HSM categoria fixa + params incompletos (R-F4).

**Inbound_Form**
- ✅ Conversa Chatwoot idempotente (por `state='active'`; ressalva R-I2).
- ✅ Semeia lead_facts: `negocio` (empresa+setor) e `objetivo` (ressalva R-I1/D5).
- ✅ Atribui team 6 (DB `current_team_id=6` + Chatwoot `team_id:6` na criação da conversa).
- ✅ Dispara HSM `boas_vindas_inbound`.
- ✅ Payload do form e queries capturados (§1.3).

---

## 6. Caminho do arquivo

`/Users/mateusolintof/Projetos/Convert/Produção/Alma-SDR-Mariana/docs/_audit-estado-2026-06-05/04-agendamento-followup-form.md`
