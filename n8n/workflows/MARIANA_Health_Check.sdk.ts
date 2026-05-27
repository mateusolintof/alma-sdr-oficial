import {
  workflow,
  node,
  trigger,
  newCredential,
  merge,
  sticky,
  placeholder,
  expr,
} from '@n8n/workflow-sdk';

const scheduleEvery10Min = trigger({
  type: 'n8n-nodes-base.scheduleTrigger',
  version: 1.3,
  config: {
    name: 'Every 10 minutes',
    parameters: {
      rule: {
        interval: [{ field: 'cronExpression', expression: '*/10 * * * *' }],
      },
    },
    position: [240, 400],
  },
  output: [{}],
});

const pingChatwoot = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Ping Chatwoot',
    parameters: {
      method: 'GET',
      url: placeholder('URL Chatwoot, ex https://chatwoot.example.com/api/v1/accounts/1'),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      options: {
        timeout: 5000,
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
    credentials: {
      httpHeaderAuth: newCredential('mariana_chatwoot_api'),
    },
    position: [540, 100],
  },
  output: [{ statusCode: 200, headers: {}, body: {} }],
});

const pingMeta = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Ping Meta Graph',
    parameters: {
      method: 'GET',
      url: 'https://graph.facebook.com/v20.0/me',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      options: {
        timeout: 5000,
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
    credentials: {
      httpHeaderAuth: newCredential('mariana_meta_admin'),
    },
    position: [540, 200],
  },
  output: [{ statusCode: 200, headers: {}, body: {} }],
});

const pingSupabase = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Ping Supabase',
    parameters: {
      operation: 'executeQuery',
      query: 'SELECT 1 AS ok;',
    },
    credentials: {
      postgres: newCredential('mariana_supabase_postgres'),
    },
    position: [540, 300],
  },
  output: [{ ok: 1 }],
});

const pingOpenAi = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Ping OpenAI',
    parameters: {
      method: 'GET',
      url: 'https://api.openai.com/v1/models',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpBearerAuth',
      options: {
        timeout: 5000,
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
    credentials: {
      httpBearerAuth: newCredential('mariana_openai'),
    },
    position: [540, 400],
  },
  output: [{ statusCode: 200, headers: {}, body: {} }],
});

const pingAnthropic = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Ping Anthropic',
    parameters: {
      method: 'GET',
      url: 'https://api.anthropic.com/v1/models',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendHeaders: true,
      headerParameters: {
        parameters: [{ name: 'anthropic-version', value: '2023-06-01' }],
      },
      options: {
        timeout: 5000,
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
    credentials: {
      httpHeaderAuth: newCredential('mariana_anthropic'),
    },
    position: [540, 500],
  },
  output: [{ statusCode: 200, headers: {}, body: {} }],
});

const pingElevenLabs = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Ping ElevenLabs',
    parameters: {
      method: 'GET',
      url: 'https://api.elevenlabs.io/v1/voices',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      options: {
        timeout: 5000,
        response: { response: { fullResponse: true, neverError: true } },
      },
    },
    credentials: {
      httpHeaderAuth: newCredential('mariana_elevenlabs'),
    },
    position: [540, 600],
  },
  output: [{ statusCode: 200, headers: {}, body: {} }],
});

const pingGoogleCalendar = node({
  type: 'n8n-nodes-base.googleCalendar',
  version: 1.3,
  config: {
    name: 'Ping Google Calendar',
    parameters: {
      resource: 'calendar',
      operation: 'availability',
      calendar: { __rl: true, mode: 'list', value: 'primary' },
    },
    credentials: {
      googleCalendarOAuth2Api: newCredential('mariana_google_calendar'),
    },
    position: [540, 700],
  },
  output: [{ available: true }],
});

const consolidate = merge({
  version: 3.2,
  config: {
    name: 'Consolidate Pings',
    parameters: {
      mode: 'combine',
      combineBy: 'combineByPosition',
      numberInputs: 7,
    },
    position: [840, 400],
  },
});

const snapshot = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'SQL Snapshot',
    parameters: {
      operation: 'executeQuery',
      query: 'SELECT public.health_snapshot() AS snapshot;',
    },
    credentials: {
      postgres: newCredential('mariana_supabase_postgres'),
    },
    position: [1140, 400],
  },
  output: [{ snapshot: { errors_last_hour: 0, messages_last_hour: 0 } }],
});

const writeHealthEvent = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Write Health Event',
    parameters: {
      operation: 'executeQuery',
      query: "INSERT INTO public.events (event_type, payload) VALUES ('health_check', $1::jsonb);",
      options: {
        queryReplacement: expr(
          '{{ JSON.stringify({ snapshot: $json.snapshot, ts: $now.toISO() }) }}'
        ),
      },
    },
    credentials: {
      postgres: newCredential('mariana_supabase_postgres'),
    },
    position: [1440, 400],
  },
  output: [{ inserted: 1 }],
});

export default workflow('mariana-health-check', 'MARIANA_Health_Check')
  .add(
    sticky(
      '## MARIANA_Health_Check\n\nSchedule */10 min. Ping 7 servicos + snapshot SQL -> INSERT events(health_check).\n\nTODO antes de publicar: substituir o placeholder URL Chatwoot pelo URL real da inbox (depende de credenciais Marco).',
      [scheduleEvery10Min, snapshot, writeHealthEvent],
      { color: 6 }
    )
  )
  .add(scheduleEvery10Min)
  .to(pingChatwoot.to(consolidate.input(0)))
  .add(scheduleEvery10Min)
  .to(pingMeta.to(consolidate.input(1)))
  .add(scheduleEvery10Min)
  .to(pingSupabase.to(consolidate.input(2)))
  .add(scheduleEvery10Min)
  .to(pingOpenAi.to(consolidate.input(3)))
  .add(scheduleEvery10Min)
  .to(pingAnthropic.to(consolidate.input(4)))
  .add(scheduleEvery10Min)
  .to(pingElevenLabs.to(consolidate.input(5)))
  .add(scheduleEvery10Min)
  .to(pingGoogleCalendar.to(consolidate.input(6)))
  .add(consolidate)
  .to(snapshot)
  .to(writeHealthEvent);
