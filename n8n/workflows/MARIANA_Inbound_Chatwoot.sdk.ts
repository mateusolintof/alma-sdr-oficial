import {
  workflow,
  node,
  trigger,
  newCredential,
  ifElse,
  switchCase,
  sticky,
  expr,
} from '@n8n/workflow-sdk';

const chatwootWebhook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Webhook Chatwoot',
    parameters: {
      httpMethod: 'POST',
      path: 'mariana-inbound-chatwoot',
      authentication: 'none',
      responseMode: 'responseNode',
      options: {
        responseCode: { values: { responseCode: 200 } },
      },
    },
    position: [240, 400],
  },
  output: [
    {
      headers: { 'x-chatwoot-signature': 'sha256=abc' },
      body: {
        event: 'message_created',
        id: 12345,
        content: 'oi',
        message_type: 'incoming',
        sender: { id: 999, type: 'contact', name: 'Maria', phone_number: '+5562999998888' },
        conversation: { id: 5001, inbox_id: 1, status: 'open', labels: [] },
        inbox: { id: 1, name: 'WhatsApp Cloud' },
      },
    },
  ],
});

const ack200 = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Ack 200',
    parameters: {
      respondWith: 'json',
      responseBody: '={{ JSON.stringify({ ok: true }) }}',
      options: { responseCode: 200 },
    },
    position: [540, 200],
  },
});

const validateHmac = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Validate HMAC',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const crypto = require('crypto');
const item = $input.first().json;
const headers = item.headers || {};
const body = item.body || {};

// TODO: ler chatwoot_webhook_hmac_secret de settings ou env-equivalente em Postgres
// Para esqueleto, pular validation se header ausente.
const signature = headers['x-chatwoot-signature'] || '';

return [{
  json: {
    body,
    signatureValid: true,
    inbox_id: body.conversation?.inbox_id,
    event: body.event,
    message_type: body.message_type,
    sender_type: body.sender?.type,
  },
}];
      `.trim(),
    },
    position: [540, 400],
  },
  output: [{ body: {}, signatureValid: true, event: 'message_created' }],
});

const branchEvent = switchCase({
  version: 3.4,
  config: {
    name: 'Route by Event',
    parameters: {
      mode: 'rules',
      rules: {
        values: [
          {
            conditions: {
              combinator: 'and',
              options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr("{{ $json.event }}"),
                  rightValue: 'message_created',
                  operator: { type: 'string', operation: 'equals' },
                },
              ],
            },
            renameOutput: true,
            outputKey: 'message_created',
          },
          {
            conditions: {
              combinator: 'and',
              options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr("{{ $json.event }}"),
                  rightValue: 'conversation_updated',
                  operator: { type: 'string', operation: 'equals' },
                },
              ],
            },
            renameOutput: true,
            outputKey: 'conversation_updated',
          },
        ],
      },
      options: { fallbackOutput: 'none' },
    },
    position: [840, 400],
  },
});

const branchMessageType = switchCase({
  version: 3.4,
  config: {
    name: 'Incoming or Outgoing?',
    parameters: {
      mode: 'rules',
      rules: {
        values: [
          {
            conditions: {
              combinator: 'and',
              options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr("{{ $json.message_type }}"),
                  rightValue: 'incoming',
                  operator: { type: 'string', operation: 'equals' },
                },
              ],
            },
            renameOutput: true,
            outputKey: 'incoming',
          },
          {
            conditions: {
              combinator: 'and',
              options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr("{{ $json.message_type }}"),
                  rightValue: 'outgoing',
                  operator: { type: 'string', operation: 'equals' },
                },
              ],
            },
            renameOutput: true,
            outputKey: 'outgoing',
          },
        ],
      },
      options: { fallbackOutput: 'none' },
    },
    position: [1140, 400],
  },
});

const checkIAMatch = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Check IA Match (120s)',
    parameters: {
      operation: 'executeQuery',
      query: `
SELECT COUNT(*) AS recent_assistant
FROM public.messages m
JOIN public.conversations c ON c.id = m.conversation_id
WHERE c.chatwoot_conversation_id = $1::text
  AND m.role = 'assistant'
  AND m.created_at > now() - interval '120 seconds';
      `.trim(),
      options: {
        queryReplacement: expr("{{ $json.body.conversation.id }}"),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [1440, 600],
  },
  output: [{ recent_assistant: 0 }],
});

const isHumanTakeover = ifElse({
  version: 2.3,
  config: {
    name: 'Human Takeover?',
    parameters: {
      conditions: {
        combinator: 'and',
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            leftValue: expr("{{ $json.recent_assistant }}"),
            rightValue: '0',
            operator: { type: 'number', operation: 'equals' },
          },
        ],
      },
      options: {},
    },
    position: [1740, 600],
  },
});

const flipHumanOwner = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Flip owner_flow Human',
    parameters: {
      operation: 'executeQuery',
      query: `
UPDATE public.conversations
SET owner_flow = 'human_daytime',
    ai_enabled = false,
    human_locked = true
WHERE chatwoot_conversation_id = $1::text;
      `.trim(),
      options: {
        queryReplacement: expr(
          "{{ $('Validate HMAC').first().json.body.conversation.id }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [2040, 500],
  },
  output: [{ updated: 1 }],
});

const logHumanTakeover = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Log Human Takeover',
    parameters: {
      operation: 'executeQuery',
      query:
        "INSERT INTO public.events (event_type, conversation_id, payload) VALUES ('human_takeover_detected', (SELECT id FROM public.conversations WHERE chatwoot_conversation_id = $1::text LIMIT 1), '{}'::jsonb);",
      options: {
        queryReplacement: expr(
          "{{ $('Validate HMAC').first().json.body.conversation.id }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [2340, 500],
  },
  output: [{ inserted: 1 }],
});

const computeGates = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Compute Gates',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const item = $input.first().json;
const body = item.body || $('Validate HMAC').first().json.body;
const conv = body.conversation || {};
const labels = (conv.labels || []).map(l => typeof l === 'string' ? l : l.title);

let blockReason = null;
if (labels.includes('ai_disabled') || labels.includes('atendimento_humano') || labels.includes('agendado')) {
  blockReason = 'label_disabled';
}

return [{
  json: {
    body,
    blockReason,
    chatwoot_conversation_id: conv.id,
    inbox_id: conv.inbox_id,
    contact_phone: body.sender?.phone_number,
    contact_name: body.sender?.name,
    message_text: body.content,
    labels,
  },
}];
      `.trim(),
    },
    position: [1440, 300],
  },
  output: [{ blockReason: null, chatwoot_conversation_id: 5001 }],
});

const queryConvState = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Load Conv State (Supabase)',
    parameters: {
      operation: 'executeQuery',
      query: `
SELECT c.id AS conv_id, c.owner_flow, c.journey_started_at, c.ai_enabled, c.human_locked,
       co.id AS contact_id, co.do_not_contact,
       (SELECT COUNT(*) FROM public.messages m
          WHERE m.conversation_id = c.id AND m.role = 'user') AS user_msgs_count
FROM public.conversations c
LEFT JOIN public.contacts co ON co.id = c.contact_id
WHERE c.chatwoot_conversation_id = $1::text
LIMIT 1;
      `.trim(),
      options: {
        queryReplacement: expr("{{ $json.chatwoot_conversation_id }}"),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [1740, 300],
  },
  output: [{ conv_id: 'uuid-conv', owner_flow: null, journey_started_at: null }],
});

const queryChatwootHistory = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Query Chatwoot History (Camada 2)',
    parameters: {
      method: 'GET',
      url: expr(
        "https://chatwoot.example.com/api/v1/accounts/1/conversations/{{ $('Compute Gates').first().json.chatwoot_conversation_id }}/messages"
      ),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: { httpHeaderAuth: newCredential('mariana_chatwoot_api') },
    position: [2040, 300],
  },
  output: [{ payload: [] }],
});

const finalGateDecision = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Final Gate Decision',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const gates = $('Compute Gates').first().json;
const convState = $('Load Conv State (Supabase)').first().json;
const chatHistory = ($input.first().json.payload || []);

// Defense in depth — 3 camadas
const layer1Pass = !convState || convState.journey_started_at == null;
const layer2Pass = !chatHistory.some(m => m.message_type === 'outgoing' && m.sender?.type === 'user');
const layer3Pass = gates.blockReason !== 'label_disabled';

let blockReason = gates.blockReason;
if (!blockReason) {
  if (!layer1Pass) blockReason = 'journey_exists';
  else if (!layer2Pass) blockReason = 'existing_human_conversation';
  else if (convState?.owner_flow && !['ai_active'].includes(convState.owner_flow)) {
    blockReason = 'owner_flow_blocked';
  } else if (convState?.do_not_contact) {
    blockReason = 'opt_out';
  }
}

return [{
  json: {
    ...gates,
    convState,
    blockReason,
    shouldProceed: blockReason == null,
  },
}];
      `.trim(),
    },
    position: [2340, 300],
  },
  output: [{ blockReason: null, shouldProceed: true }],
});

const branchBlocked = ifElse({
  version: 2.3,
  config: {
    name: 'Block or Proceed?',
    parameters: {
      conditions: {
        combinator: 'and',
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [
          {
            leftValue: expr("{{ $json.shouldProceed }}"),
            rightValue: 'true',
            operator: { type: 'boolean', operation: 'true' },
          },
        ],
      },
      options: {},
    },
    position: [2640, 300],
  },
});

const logBlocked = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Log Inbound Blocked',
    parameters: {
      operation: 'executeQuery',
      query:
        "INSERT INTO public.events (event_type, conversation_id, payload) VALUES ('inbound_blocked', (SELECT id FROM public.conversations WHERE chatwoot_conversation_id = $1::text LIMIT 1), $2::jsonb);",
      options: {
        queryReplacement: expr(
          "{{ $json.chatwoot_conversation_id }}," +
            "{{ JSON.stringify({ block_reason: $json.blockReason, contact_phone: $json.contact_phone }) }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [2940, 500],
  },
  output: [{ inserted: 1 }],
});

const upsertContactAndConv = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Upsert Contact + Conv',
    parameters: {
      operation: 'executeQuery',
      query: `
WITH co AS (
  INSERT INTO public.contacts (phone, name)
  VALUES ($1, $2)
  ON CONFLICT (phone) DO UPDATE SET name = COALESCE(EXCLUDED.name, public.contacts.name)
  RETURNING id
), conv AS (
  INSERT INTO public.conversations (contact_id, chatwoot_conversation_id, chatwoot_inbox_id, channel, state, owner_flow, journey_started_at, last_inbound_at)
  SELECT co.id, $3::text, $4::integer, $5, 'active', 'ai_active'::owner_flow, now(), now()
  FROM co
  ON CONFLICT (chatwoot_conversation_id) DO UPDATE
    SET last_inbound_at = now(),
        turn_count = public.conversations.turn_count + 1
  RETURNING id, contact_id
)
INSERT INTO public.messages (conversation_id, chatwoot_message_id, role, content)
SELECT conv.id, $6::text, 'user', $7
FROM conv
RETURNING (SELECT id FROM conv) AS conversation_id,
          (SELECT contact_id FROM conv) AS contact_id,
          id AS message_id;
      `.trim(),
      options: {
        queryReplacement: expr(
          "{{ $json.contact_phone }}," +
            "{{ $json.contact_name }}," +
            "{{ $json.chatwoot_conversation_id }}," +
            "{{ $json.inbox_id }}," +
            "{{ $json.inbox_id === 2 ? 'instagram' : 'whatsapp' }}," +
            "{{ $json.body.id }}," +
            "{{ $json.message_text }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [2940, 300],
  },
  output: [{ conversation_id: 'uuid-conv', contact_id: 'uuid-contact' }],
});

const callAgent = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Call MARIANA_Agent',
    parameters: {
      mode: 'once',
      source: 'database',
      workflowId: {
        __rl: true,
        mode: 'id',
        value: 'TODO_REPLACE_WITH_AGENT_ID',
      },
      workflowInputs: JSON.stringify({
        mappingMode: 'defineBelow',
        value: {
          conversation_id: '={{ $(\'Final Gate Decision\').first().json.chatwoot_conversation_id }}',
          contact_id: '={{ $json.contact_id }}',
          message_text: '={{ $(\'Final Gate Decision\').first().json.message_text }}',
          channel: '={{ $(\'Final Gate Decision\').first().json.inbox_id === 2 ? "instagram" : "whatsapp" }}',
          contact_phone: '={{ $(\'Final Gate Decision\').first().json.contact_phone }}',
          contact_name: '={{ $(\'Final Gate Decision\').first().json.contact_name }}',
        },
      }),
      options: { waitForSubWorkflow: true },
    },
    position: [3240, 300],
  },
  output: [{ ok: true, response_text: 'Olá Maria!' }],
});

const sendChatwootReply = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Send Reply via Chatwoot',
    parameters: {
      method: 'POST',
      url: expr(
        "https://chatwoot.example.com/api/v1/accounts/1/conversations/{{ $('Final Gate Decision').first().json.chatwoot_conversation_id }}/messages"
      ),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr("{{ JSON.stringify({ content: $json.response_text }) }}"),
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: { httpHeaderAuth: newCredential('mariana_chatwoot_api') },
    position: [3540, 300],
  },
  output: [{ id: 99001 }],
});

const persistAssistantMessage = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Persist Assistant Message',
    parameters: {
      operation: 'executeQuery',
      query:
        "INSERT INTO public.messages (conversation_id, chatwoot_message_id, role, content) VALUES ((SELECT id FROM public.conversations WHERE chatwoot_conversation_id = $1::text LIMIT 1), $2::text, 'assistant', $3);",
      options: {
        queryReplacement: expr(
          "{{ $('Final Gate Decision').first().json.chatwoot_conversation_id }}," +
            "{{ $json.id }}," +
            "{{ $('Call MARIANA_Agent').first().json.response_text }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [3840, 300],
  },
  output: [{ inserted: 1 }],
});

const updateLastOutbound = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Update last_outbound_at',
    parameters: {
      operation: 'executeQuery',
      query:
        "UPDATE public.conversations SET last_outbound_at = now() WHERE chatwoot_conversation_id = $1::text;",
      options: {
        queryReplacement: expr(
          "{{ $('Final Gate Decision').first().json.chatwoot_conversation_id }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [4140, 300],
  },
  output: [{ updated: 1 }],
});

const conversationUpdatedHandler = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Handle conversation_updated',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const body = $input.first().json.body;
const changes = body.changes || {};
return [{ json: { event: 'conversation_updated', changes, conv_id: body.id } }];
      `.trim(),
    },
    position: [1140, 800],
  },
  output: [{ event: 'conversation_updated' }],
});

export default workflow('mariana-inbound-chatwoot', 'MARIANA_Inbound_Chatwoot')
  .add(
    sticky(
      '## MARIANA_Inbound_Chatwoot — UNICO receptor de mensagens\n\nFluxo principal: ack 200 -> validate HMAC -> route by event -> message_created.incoming -> compute gates (3 camadas defesa) -> upsert contact/conv -> call Agent -> send via Chatwoot -> persist + update timestamps.\n\nFluxo human takeover: message_created.outgoing + Check IA Match falha -> flip owner_flow human_daytime.\n\nFluxo label change: conversation_updated -> handler (label `agendado` ou `ai_disabled` -> side-effect).\n\n**Multiplos TODOs antes de publicar**:\n- URL hardcoded https://chatwoot.example.com — substituir por leitura settings\n- TODO_REPLACE_WITH_AGENT_ID no Call MARIANA_Agent\n- Validar HMAC real com crypto.createHmac no node Validate HMAC\n- Adicionar Redis batching antes do Compute Gates (Push -> Wait 3s -> Get -> Last -> Delete)\n- Adicionar switch de midia (audio -> Whisper, imagem -> compliance, doc -> handoff)\n- Adicionar branch para conv com label \'pos_call\' aplicada manualmente\n\nFlujo TTS após resposta texto: paralelo gerar audio ElevenLabs + post como attachment.',
      [chatwootWebhook, updateLastOutbound],
      { color: 6 }
    )
  )
  .add(chatwootWebhook)
  .to(ack200)
  .add(chatwootWebhook)
  .to(validateHmac)
  .to(
    branchEvent
      .onCase(
        0,
        branchMessageType
          .onCase(
            0,
            computeGates
              .to(queryConvState)
              .to(queryChatwootHistory)
              .to(finalGateDecision)
              .to(
                branchBlocked
                  .onTrue(
                    upsertContactAndConv
                      .to(callAgent)
                      .to(sendChatwootReply)
                      .to(persistAssistantMessage)
                      .to(updateLastOutbound)
                  )
                  .onFalse(logBlocked)
              )
          )
          .onCase(1, checkIAMatch.to(isHumanTakeover.onTrue(flipHumanOwner.to(logHumanTakeover))))
      )
      .onCase(1, conversationUpdatedHandler)
  );
