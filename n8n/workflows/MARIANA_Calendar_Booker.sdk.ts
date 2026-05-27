import {
  workflow,
  node,
  trigger,
  newCredential,
  ifElse,
  sticky,
  expr,
} from '@n8n/workflow-sdk';

const callableTrigger = trigger({
  type: 'n8n-nodes-base.executeWorkflowTrigger',
  version: 1.1,
  config: {
    name: 'On Calendar Tool Call',
    parameters: {
      inputSource: 'workflowInputs',
      workflowInputs: {
        values: [
          { name: 'lead_id', type: 'string' },
          { name: 'conversation_id', type: 'number' },
          { name: 'mode', type: 'string' },
          { name: 'slot_iso', type: 'string' },
          { name: 'lead_email', type: 'string' },
          { name: 'lead_name', type: 'string' },
        ],
      },
    },
    position: [240, 300],
  },
  output: [
    {
      lead_id: 'uuid-lead',
      conversation_id: 5001,
      mode: 'list_slots',
      slot_iso: null,
      lead_email: null,
      lead_name: 'Maria Teste',
    },
  ],
});

const loadCalendarSettings = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Load Calendar Settings',
    parameters: {
      operation: 'executeQuery',
      query:
        "SELECT key, value FROM public.settings WHERE key IN ('google_calendar_id', 'google_calendar_event_duration_minutes', 'google_calendar_buffer_minutes', 'google_calendar_lookahead_days', 'business_hours', 'holidays', 'team_agendado_id');",
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [540, 300],
  },
  output: [{ key: 'google_calendar_id', value: 'primary' }],
});

const buildContext = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build Context',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const input = $('On Calendar Tool Call').first().json;
const settings = $input.all().reduce((acc, item) => {
  acc[item.json.key] = item.json.value;
  return acc;
}, {});

return [{
  json: {
    input,
    settings,
    calendarId: settings.google_calendar_id || 'primary',
    durationMinutes: settings.google_calendar_event_duration_minutes || 45,
    bufferMinutes: settings.google_calendar_buffer_minutes || 15,
    lookaheadDays: settings.google_calendar_lookahead_days || 5,
    businessHours: settings.business_hours || { start: '09:00', end: '18:00', days: [1,2,3,4,5] },
    holidays: settings.holidays || [],
  },
}];
      `.trim(),
    },
    position: [840, 300],
  },
  output: [
    {
      input: { mode: 'list_slots' },
      calendarId: 'primary',
      durationMinutes: 45,
      bufferMinutes: 15,
      lookaheadDays: 5,
      businessHours: { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5] },
      holidays: [],
    },
  ],
});

const branchMode = ifElse({
  version: 2.3,
  config: {
    name: 'List Slots or Create Event?',
    parameters: {
      conditions: {
        combinator: 'and',
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            leftValue: expr("{{ $('On Calendar Tool Call').first().json.mode }}"),
            rightValue: 'create',
            operator: { type: 'string', operation: 'equals' },
          },
        ],
      },
      options: {},
    },
    position: [1140, 300],
  },
});

const queryFreeBusy = node({
  type: 'n8n-nodes-base.googleCalendar',
  version: 1.3,
  config: {
    name: 'Get FreeBusy',
    parameters: {
      resource: 'calendar',
      operation: 'availability',
      calendar: { __rl: true, mode: 'list', value: 'primary' },
      timeMin: expr("{{ $now.toISO() }}"),
      timeMax: expr("{{ $now.plus({ days: 5 }).toISO() }}"),
      options: { outputFormat: 'bookedSlots', timezone: { __rl: true, mode: 'list', value: 'America/Sao_Paulo' } },
    },
    credentials: { googleCalendarOAuth2Api: newCredential('mariana_google_calendar') },
    position: [1440, 200],
  },
  output: [{ bookedSlots: [] }],
});

const computeAvailableSlots = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Compute Available Slots',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const ctx = $('Build Context').first().json;
const booked = ($input.first().json.bookedSlots || []);

const slots = [];
return [{
  json: {
    slots,
    ctx,
  },
}];
      `.trim(),
    },
    position: [1740, 200],
  },
  output: [{ slots: ['2026-05-28T10:00:00-03:00', '2026-05-28T14:00:00-03:00'] }],
});

const createEvent = node({
  type: 'n8n-nodes-base.googleCalendar',
  version: 1.3,
  config: {
    name: 'Create Event',
    parameters: {
      resource: 'event',
      operation: 'create',
      calendar: { __rl: true, mode: 'list', value: 'primary' },
      start: expr("{{ $('On Calendar Tool Call').first().json.slot_iso }}"),
      end: expr("{{ DateTime.fromISO($('On Calendar Tool Call').first().json.slot_iso).plus({ minutes: $('Build Context').first().json.durationMinutes }).toISO() }}"),
      useDefaultReminders: true,
      additionalFields: {
        summary: expr("Call Marco x {{ $('On Calendar Tool Call').first().json.lead_name || 'Lead' }}"),
        description: expr("Lead conversation: {{ $('On Calendar Tool Call').first().json.conversation_id }}"),
        conferenceDataUi: {
          conferenceDataValues: { conferenceSolution: 'hangoutsMeet' },
        },
      },
    },
    credentials: { googleCalendarOAuth2Api: newCredential('mariana_google_calendar') },
    position: [1440, 400],
  },
  output: [
    {
      id: 'evt_abc',
      htmlLink: 'https://www.google.com/calendar/event?eid=...',
      start: { dateTime: '2026-05-28T10:00:00-03:00' },
      end: { dateTime: '2026-05-28T10:45:00-03:00' },
      hangoutLink: 'https://meet.google.com/abc-defg-hij',
    },
  ],
});

const persistAgendamento = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Persist Agendamento',
    parameters: {
      operation: 'executeQuery',
      query: `
INSERT INTO public.agendamentos (lead_id, conversation_id, scheduled_at, duration_minutes, calendar_event_id, meeting_url, status)
VALUES ($1::uuid, $2::uuid, $3::timestamptz, $4::integer, $5, $6, 'agendado')
RETURNING *;
      `.trim(),
      options: {
        queryReplacement: expr(
          "{{ $('On Calendar Tool Call').first().json.lead_id }}," +
            "{{ $('On Calendar Tool Call').first().json.conversation_id }}," +
            "{{ $json.start.dateTime }}," +
            "{{ $('Build Context').first().json.durationMinutes }}," +
            "{{ $json.id }}," +
            "{{ $json.hangoutLink }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [1740, 400],
  },
  output: [{ id: 'uuid-agendamento', status: 'agendado' }],
});

const insertScheduledEvent = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Log Scheduled Event',
    parameters: {
      operation: 'executeQuery',
      query:
        "INSERT INTO public.events (event_type, conversation_id, payload) VALUES ('appointment_scheduled', $1::uuid, $2::jsonb);",
      options: {
        queryReplacement: expr(
          "{{ $('On Calendar Tool Call').first().json.conversation_id }}," +
            "{{ JSON.stringify({ calendar_event_id: $('Create Event').first().json.id, meeting_url: $('Create Event').first().json.hangoutLink, scheduled_at: $('Create Event').first().json.start.dateTime }) }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [2040, 400],
  },
  output: [{ inserted: 1 }],
});

const responseList = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Response Slots',
    parameters: { mode: 'manual', includeOtherFields: false, options: {} },
    position: [2040, 200],
  },
  output: [{ ok: true, mode: 'list_slots', slots: [] }],
});

const responseCreated = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Response Created',
    parameters: { mode: 'manual', includeOtherFields: false, options: {} },
    position: [2340, 400],
  },
  output: [{ ok: true, mode: 'created', meeting_url: 'https://meet.google.com/abc', scheduled_at: '2026-05-28T10:00:00-03:00' }],
});

export default workflow('mariana-calendar-booker', 'MARIANA_Calendar_Booker')
  .add(
    sticky(
      '## MARIANA_Calendar_Booker\n\nCallable. Modes:\n- `list_slots`: FreeBusy -> retorna lista de slots disponiveis (top-3 deve ser computado pelo caller ou no Code).\n- `create`: cria evento Google Calendar + persiste agendamentos + INSERT event.\n\n**Pendente apos validacao**:\n- Compute Available Slots (Code) precisa logica real de filtragem (business_hours, holidays, buffer)\n- Aplicar label `agendado` via MARIANA_Tool_Chatwoot_Sync apos persist (executeWorkflow callable)\n- Enviar mensagem de confirmacao via Chatwoot API',
      [callableTrigger, responseCreated],
      { color: 3 }
    )
  )
  .add(callableTrigger)
  .to(loadCalendarSettings)
  .to(buildContext)
  .to(
    branchMode
      .onTrue(createEvent.to(persistAgendamento).to(insertScheduledEvent).to(responseCreated))
      .onFalse(queryFreeBusy.to(computeAvailableSlots).to(responseList))
  );
