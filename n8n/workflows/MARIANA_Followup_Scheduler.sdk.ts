import {
  workflow,
  node,
  trigger,
  newCredential,
  splitInBatches,
  nextBatch,
  ifElse,
  sticky,
  expr,
} from '@n8n/workflow-sdk';

const everyTic = trigger({
  type: 'n8n-nodes-base.scheduleTrigger',
  version: 1.3,
  config: {
    name: 'Every 15 minutes',
    parameters: {
      rule: {
        interval: [{ field: 'cronExpression', expression: '*/15 * * * *' }],
      },
    },
    position: [240, 300],
  },
  output: [{}],
});

const guardGlobal = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Check Global Gates',
    parameters: {
      operation: 'executeQuery',
      query: `
SELECT
  (SELECT (value::text)::boolean FROM public.settings WHERE key = 'ai_enabled_global') AS ai_enabled_global,
  (SELECT (value->>'MARIANA_Followup_Scheduler')::boolean
     FROM public.settings WHERE key = 'workflows_enabled') AS wf_enabled;
      `.trim(),
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [540, 300],
  },
  output: [{ ai_enabled_global: true, wf_enabled: true }],
});

const shouldProceed = ifElse({
  version: 2.3,
  config: {
    name: 'Should Proceed?',
    parameters: {
      conditions: {
        combinator: 'and',
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            leftValue: expr("{{ $json.ai_enabled_global }}"),
            rightValue: 'true',
            operator: { type: 'boolean', operation: 'true' },
          },
          {
            leftValue: expr("{{ $json.wf_enabled }}"),
            rightValue: 'true',
            operator: { type: 'boolean', operation: 'true' },
          },
        ],
      },
      options: {},
    },
    position: [840, 300],
  },
});

const noOp = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Skip — gates off',
    parameters: { mode: 'manual', includeOtherFields: false, options: {} },
    position: [1140, 500],
  },
  output: [{ skipped: true }],
});

const pickEligible = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Pick Eligible Follow-Ups',
    parameters: {
      operation: 'executeQuery',
      query: `
WITH due AS (
  SELECT fu.*
  FROM public.follow_ups fu
  JOIN public.leads l ON l.id = fu.lead_id
  JOIN public.contacts c ON c.id = l.contact_id
  JOIN public.conversations conv ON conv.id = fu.conversation_id
  WHERE fu.status = 'scheduled'
    AND fu.due_at <= now()
    AND c.do_not_contact = false
    AND conv.owner_flow NOT IN ('opt_out', 'ai_unqualified', 'human_daytime', 'handoff_marco', 'agendado', 'compliance_hold')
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
      `.trim(),
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [1140, 300],
  },
  output: [{ id: 'uuid-followup', tipo: 'd1', template_key: 'followup_d1' }],
});

const loadChatwootSettings = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Load Settings',
    parameters: {
      operation: 'executeQuery',
      query:
        "SELECT key, value FROM public.settings WHERE key IN ('chatwoot_url', 'chatwoot_account_id', 'meta_24h_window_grace_seconds');",
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [1440, 300],
  },
  output: [{ key: 'chatwoot_url', value: 'https://chatwoot.example.com' }],
});

const batch = splitInBatches({
  version: 3,
  config: {
    name: 'Loop Per Follow-Up',
    parameters: { batchSize: 1 },
    position: [1740, 300],
  },
});

const computeWindow = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Compute Window 24h',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const item = $input.first().json;
const settings = $('Load Settings').all().reduce((acc, s) => {
  acc[s.json.key] = s.json.value;
  return acc;
}, {});
const grace = Number(settings.meta_24h_window_grace_seconds || 60);

const lastInbound = item.last_inbound_at ? new Date(item.last_inbound_at) : null;
const now = new Date();
const within24h = lastInbound
  ? (now.getTime() - lastInbound.getTime()) / 1000 < (24 * 3600 - grace)
  : false;

const chatwootUrl = (settings.chatwoot_url || '').replace(/\\/$/, '');

return [{
  json: {
    ...item,
    within24h,
    chatwootUrl,
    accountId: settings.chatwoot_account_id,
    sendUrl: chatwootUrl + '/api/v1/accounts/' + settings.chatwoot_account_id +
             '/conversations/' + item.chatwoot_conversation_id + '/messages',
  },
}];
      `.trim(),
    },
    position: [2040, 300],
  },
  output: [{ within24h: false, sendUrl: 'https://...' }],
});

const branchWindow = ifElse({
  version: 2.3,
  config: {
    name: 'Dentro Janela 24h?',
    parameters: {
      conditions: {
        combinator: 'and',
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            leftValue: expr("{{ $json.within24h }}"),
            rightValue: 'true',
            operator: { type: 'boolean', operation: 'true' },
          },
        ],
      },
      options: {},
    },
    position: [2340, 300],
  },
});

const sendFreeForm = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Send Free-Form',
    parameters: {
      method: 'POST',
      url: expr("{{ $json.sendUrl }}"),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr(
        "{{ JSON.stringify({ content: 'Oi ' + ($json.contact_name || '') + ', voltei aqui rapidinho. Quer que a gente retome a conversa?' }) }}"
      ),
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: { httpHeaderAuth: newCredential('mariana_chatwoot_api') },
    position: [2640, 200],
  },
  output: [{ id: 99002 }],
});

const sendHsm = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Send HSM Template',
    parameters: {
      method: 'POST',
      url: expr("{{ $json.sendUrl }}"),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr(
        "{{ JSON.stringify({ content: 'placeholder', template_params: { name: $json.template_key, category: 'MARKETING', language: 'pt_BR', processed_params: { body: { '1': $json.contact_name } } } }) }}"
      ),
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: { httpHeaderAuth: newCredential('mariana_chatwoot_api') },
    position: [2640, 400],
  },
  output: [{ id: 99003 }],
});

const markSent = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Mark Follow-Up Sent',
    parameters: {
      operation: 'executeQuery',
      query:
        "UPDATE public.follow_ups SET status = 'sent', sent_at = now() WHERE id = $1::uuid;",
      options: {
        queryReplacement: expr("{{ $('Compute Window 24h').first().json.id }}"),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [2940, 300],
  },
  output: [{ updated: 1 }],
});

const logSent = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Log Followup Sent',
    parameters: {
      operation: 'executeQuery',
      query:
        "INSERT INTO public.events (event_type, conversation_id, payload) VALUES ('followup_sent', (SELECT id FROM public.conversations WHERE chatwoot_conversation_id = $1::text LIMIT 1), $2::jsonb);",
      options: {
        queryReplacement: expr(
          "{{ $('Compute Window 24h').first().json.chatwoot_conversation_id }}," +
            "{{ JSON.stringify({ tipo: $('Compute Window 24h').first().json.tipo, template_key: $('Compute Window 24h').first().json.template_key, within24h: $('Compute Window 24h').first().json.within24h }) }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [3240, 300],
  },
  output: [{ inserted: 1 }],
});

const allDone = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'All Done',
    parameters: { mode: 'manual', includeOtherFields: false, options: {} },
    position: [3540, 300],
  },
  output: [{ ok: true }],
});

export default workflow('mariana-followup-scheduler', 'MARIANA_Followup_Scheduler')
  .add(
    sticky(
      '## MARIANA_Followup_Scheduler\n\nSchedule */15 min.\n\nFluxo: gates globais -> pick eligible (FOR UPDATE SKIP LOCKED) -> loop por follow-up -> compute janela 24h Meta -> send free-form (dentro) ou HSM template (fora) -> mark sent + log event.\n\n**Pendente**:\n- Conteudo das mensagens free-form (atualmente texto generico — precisa variantes por tipo)\n- Validacao do formato exato do POST de HSM via Chatwoot API\n- Implementar attempt_count para marcar ai_unqualified depois de followup_max_attempts',
      [everyTic, allDone],
      { color: 5 }
    )
  )
  .add(everyTic)
  .to(guardGlobal)
  .to(
    shouldProceed
      .onFalse(noOp)
      .onTrue(
        pickEligible
          .to(loadChatwootSettings)
          .to(
            batch
              .onDone(allDone)
              .onEachBatch(
                computeWindow.to(
                  branchWindow
                    .onTrue(sendFreeForm.to(markSent).to(logSent).to(nextBatch(batch)))
                    .onFalse(sendHsm.to(markSent).to(logSent).to(nextBatch(batch)))
                )
              )
          )
      )
  );
