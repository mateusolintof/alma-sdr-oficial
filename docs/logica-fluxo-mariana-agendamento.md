# Lógica funcional — Agendamento Google Calendar

> Spec funcional. Detalhes técnicos em `ARCHITECTURE.md` seção 10.

## Quando este fluxo executa

Tool `schedule_meeting` chamada pelo `MARIANA_Agent` durante uma conversa. Aciona o callable `MARIANA_Calendar_Booker`.

## Pré-condições

A Mariana só chama essa tool quando:
1. Qualificação completa (5 perguntas respondidas)
2. Lead é ICP (setor + budget compatíveis)
3. Lead expressou interesse em conversar com Marco
4. Lead é decisor (ou tem decisor disponível para a call)

## Fluxo

### Etapa 1 — Lead confirma intenção
Mariana: "Posso te marcar uma conversa rápida com o Marco, nosso head de operações? Dura uns 45min."
Lead: "pode"

### Etapa 2 — Mariana consulta agenda
Tool `schedule_meeting` é acionada com `query_only=true`. Callable executa:

1. FreeBusy Google Calendar para o calendar `settings.google_calendar_id` (Marco)
2. Range: próximos `5 dias úteis` (configurável)
3. Aplica `business_hours` (08:00-18:00 BRT default)
4. Exclui `holidays`
5. Aplica buffer `google_calendar_buffer_minutes=15` antes/depois de cada evento existente
6. Slots de `google_calendar_event_duration_minutes=45`
7. Retorna 3 slots com timezone explícito

### Etapa 3 — Mariana apresenta opções
"Tenho 3 horários:
- Amanhã (qua) às 14h
- Quinta às 10h
- Sexta às 15h
Qual prefere?"

### Etapa 4 — Lead escolhe
Lead: "quinta 10h"

### Etapa 5 — Mariana confirma e cria
Tool `schedule_meeting` re-acionada com `slot_iso='2026-05-28T10:00:00-03:00'`. Callable executa:

1. Verifica que slot ainda está livre (FreeBusy re-check)
2. POST `/calendars/{cal_id}/events` Google Calendar:
   - `summary`: "Call Marco x {nome_lead}"
   - `start`/`end`: slot escolhido + 45min
   - `attendees`: `[email_marco, email_lead_se_coletado]`
   - `conferenceData.createRequest`: gera Google Meet auto
   - `description`: link pro Chatwoot da conv (Marco vê contexto)
3. Persiste em `agendamentos`:
   - `lead_id`, `conversation_id`, `scheduled_at`, `calendar_event_id`, `meeting_url`, `status='agendado'`
4. Aplica label `agendado` Chatwoot via `MARIANA_Tool_Chatwoot_Sync`
5. Transfere conv para team `agendado`
6. Cria `follow_ups`:
   - `pre_call_reminder` due 1h antes do scheduled_at
7. INSERT `events('appointment_scheduled', {scheduled_at, meeting_url})`

### Etapa 6 — Mariana confirma para o lead
"Pronto, marcado pra quinta às 10h. Vou te mandar agora um lembrete com o link da call."

Envia mensagem de confirmação:
- **Dentro janela 24h**: texto livre via Chatwoot API com `meeting_url`
- **Fora janela 24h**: HSM `confirmacao_agendamento` com params `{1: nome_lead, 2: data_formatada, 3: hora_formatada, 4: meeting_url}`

## Reagendamento

Lead pede reagendamento:

1. Tool `schedule_meeting` re-acionada com `reschedule_existing=true`
2. Callable:
   - DELETE evento Google Calendar antigo
   - UPDATE `agendamentos.status='reschedule'` (preserva histórico)
   - Repete fluxo Etapa 2-6 com novo slot
   - Cria nova row `agendamentos` com `status='agendado'` e `parent_appointment_id` = antigo

## Cancelamento

Lead pede cancelamento:

1. Mariana confirma 1x ("tem certeza que quer cancelar?")
2. Se sim: DELETE evento Google Calendar + UPDATE `agendamentos.status='cancelled'`
3. Remove label `agendado`, transfere team de volta para `mariana ativa` ou `nao qualificado` (decide com base em qualif state)
4. Mariana pergunta se quer remarcar — se sim, volta pra Etapa 2

## Edge cases

- **Slot tomado entre Etapa 2 e Etapa 5**: FreeBusy re-check em Etapa 5 detecta. Mariana avisa lead + oferece novos slots.
- **Lead sem email**: cria evento sem `attendees` do lead. Lead recebe `meeting_url` apenas pela mensagem do Chatwoot.
- **Marco editou evento manualmente fora do n8n**: backlog (webhook Calendar `event_updated`). Por enquanto, monitorar via Health Check + revisão manual semanal.
- **No-show no dia**: Marco atualiza `agendamentos.outcome='no_show'` via UI Chatwoot (label `pos_call` ou atributo customizado). `MARIANA_Inbound_Chatwoot` detecta label change → cria `follow_ups` de re-engajamento D+3.
- **Lead aparece pro Marco fora do agendamento**: Marco responde manualmente → Check IA Match → `owner_flow='human_daytime'`. Tudo segue normal sem dupla resposta.
- **Calendar API rate limit**: backoff exponencial. Se falhar 3x, Mariana avisa lead "tive um problema técnico, vou te chamar de volta em 5min" + cria `follow_ups` de retry.
- **Lead pede slot fora janela** (ex: domingo, feriado): Mariana redireciona "só conseguimos em dia útil. Que tal X?"
