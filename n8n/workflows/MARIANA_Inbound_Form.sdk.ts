import {
  workflow,
  node,
  trigger,
  newCredential,
  sticky,
  expr,
} from '@n8n/workflow-sdk';

const formWebhook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Webhook Form',
    parameters: {
      httpMethod: 'POST',
      path: 'mariana-inbound-form',
      authentication: 'headerAuth',
      responseMode: 'responseNode',
      options: {
        responseCode: { values: { responseCode: 200 } },
      },
    },
    credentials: {
      httpHeaderAuth: newCredential('mariana_form_webhook_secret'),
    },
    position: [240, 300],
  },
  output: [
    {
      body: {
        form: {
          name: 'Pedro Forme',
          phone: '+5511977776666',
          email: 'pedro@cliente.com',
          empresa: 'Clínica Bem-Estar',
          setor: 'clinica',
          objetivo: 'queremos atrair mais pacientes',
        },
        source: 'typebot.alma-form',
      },
    },
  ],
});

const ackImmediately = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Ack 200',
    parameters: {
      respondWith: 'json',
      responseBody: '={{ JSON.stringify({ ok: true, queued: true }) }}',
      options: { responseCode: 200 },
    },
    position: [540, 200],
  },
});

const validateAndNormalize = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Validate + Normalize',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const body = $input.first().json.body || {};
const form = body.form || {};

if (!form.phone || !form.name) {
  throw new Error('form payload invalido: phone e name sao obrigatorios');
}

const phoneE164 = form.phone.replace(/[^0-9+]/g, '');

return [{
  json: {
    phone: phoneE164,
    name: form.name,
    email: form.email || null,
    empresa: form.empresa || null,
    setor: form.setor || null,
    objetivo: form.objetivo || null,
    source: body.source || 'form',
  },
}];
      `.trim(),
    },
    position: [540, 400],
  },
  output: [{ phone: '+5511977776666', name: 'Pedro Forme', setor: 'clinica' }],
});

const upsertContact = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Upsert Contact',
    parameters: {
      operation: 'executeQuery',
      query: `
INSERT INTO public.contacts (phone, name, email)
VALUES ($1, $2, $3)
ON CONFLICT (phone) DO UPDATE
  SET name = COALESCE(EXCLUDED.name, public.contacts.name),
      email = COALESCE(EXCLUDED.email, public.contacts.email)
RETURNING id;
      `.trim(),
      options: {
        queryReplacement: expr(
          '{{ $json.phone }},{{ $json.name }},{{ $json.email }}'
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [840, 400],
  },
  output: [{ id: 'uuid-contact' }],
});

const loadChatwootSettings = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Load Chatwoot Settings',
    parameters: {
      operation: 'executeQuery',
      query:
        "SELECT key, value FROM public.settings WHERE key IN ('chatwoot_url', 'chatwoot_account_id', 'chatwoot_inbox_whatsapp_id');",
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [1140, 400],
  },
  output: [{ key: 'chatwoot_url', value: 'https://chatwoot.example.com' }],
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
const settings = $input.all().reduce((acc, item) => {
  acc[item.json.key] = item.json.value;
  return acc;
}, {});
const form = $('Validate + Normalize').first().json;
const contact = $('Upsert Contact').first().json;

const chatwootUrl = (settings.chatwoot_url || '').replace(/\\/$/, '');

return [{
  json: {
    form,
    contact_id: contact.id,
    chatwootUrl,
    accountId: settings.chatwoot_account_id,
    inboxId: settings.chatwoot_inbox_whatsapp_id,
    baseUrl: chatwootUrl + '/api/v1/accounts/' + settings.chatwoot_account_id,
  },
}];
      `.trim(),
    },
    position: [1440, 400],
  },
  output: [
    {
      form: { phone: '+5511977776666', name: 'Pedro Forme' },
      contact_id: 'uuid-contact',
      chatwootUrl: 'https://chatwoot.example.com',
      accountId: 1,
      inboxId: 1,
      baseUrl: 'https://chatwoot.example.com/api/v1/accounts/1',
    },
  ],
});

const findOrCreateChatwootContact = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Find/Create Chatwoot Contact',
    parameters: {
      method: 'POST',
      url: expr('{{ $json.baseUrl }}/contacts'),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr(
        "{{ JSON.stringify({ inbox_id: $json.inboxId, name: $json.form.name, phone_number: $json.form.phone, identifier: $json.form.phone }) }}"
      ),
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: { httpHeaderAuth: newCredential('mariana_chatwoot_api') },
    position: [1740, 400],
  },
  output: [{ payload: { contact: { id: 999, source_id: 'src_abc' } } }],
});

const createChatwootConversation = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Create Conversation',
    parameters: {
      method: 'POST',
      url: expr(
        "{{ $('Build Context').first().json.baseUrl }}/conversations"
      ),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr(
        "{{ JSON.stringify({ inbox_id: $('Build Context').first().json.inboxId, contact_id: $json.payload.contact.id, source_id: $json.payload.contact.source_id, status: 'open' }) }}"
      ),
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: { httpHeaderAuth: newCredential('mariana_chatwoot_api') },
    position: [2040, 400],
  },
  output: [{ id: 5005, status: 'open' }],
});

const persistConversation = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Persist Conversation + Lead',
    parameters: {
      operation: 'executeQuery',
      query: `
WITH conv AS (
  INSERT INTO public.conversations (contact_id, chatwoot_conversation_id, chatwoot_inbox_id, channel, state, owner_flow, journey_started_at)
  VALUES ($1::uuid, $2::text, $3::integer, 'form', 'active', 'ai_active'::owner_flow, now())
  RETURNING id
)
INSERT INTO public.leads (contact_id, conversation_id, origem, status)
SELECT $1::uuid, conv.id, 'form_proativo', 'in_qualification'
FROM conv
RETURNING (SELECT id FROM conv) AS conversation_id, id AS lead_id;
      `.trim(),
      options: {
        queryReplacement: expr(
          "{{ $('Build Context').first().json.contact_id }}," +
            "{{ $json.id }}," +
            "{{ $('Build Context').first().json.inboxId }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [2340, 400],
  },
  output: [{ conversation_id: 'uuid-conv', lead_id: 'uuid-lead' }],
});

const sendBoasVindas = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Send HSM Boas Vindas',
    parameters: {
      method: 'POST',
      url: expr(
        "{{ $('Build Context').first().json.baseUrl }}/conversations/{{ $('Create Conversation').first().json.id }}/messages"
      ),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr(
        "{{ JSON.stringify({ content: 'Olá ' + $('Build Context').first().json.form.name, template_params: { name: 'boas_vindas_inbound', category: 'MARKETING', language: 'pt_BR', processed_params: { body: { '1': $('Build Context').first().json.form.name } } } }) }}"
      ),
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: { httpHeaderAuth: newCredential('mariana_chatwoot_api') },
    position: [2640, 400],
  },
  output: [{ id: 99001, content: 'Olá Pedro' }],
});

const logFormReceived = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Log Form Received',
    parameters: {
      operation: 'executeQuery',
      query:
        "INSERT INTO public.events (event_type, conversation_id, contact_id, payload) VALUES ('form_received', $1::uuid, $2::uuid, $3::jsonb);",
      options: {
        queryReplacement: expr(
          "{{ $('Persist Conversation + Lead').first().json.conversation_id }}," +
            "{{ $('Build Context').first().json.contact_id }}," +
            "{{ JSON.stringify($('Validate + Normalize').first().json) }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [2940, 400],
  },
  output: [{ inserted: 1 }],
});

export default workflow('mariana-inbound-form', 'MARIANA_Inbound_Form')
  .add(
    sticky(
      '## MARIANA_Inbound_Form\n\nReceptor de formulário externo (Typebot etc.).\n\nFluxo: webhook -> ack imediato (200) // (paralelo) validate -> upsert contact -> load settings -> build context -> find/create chatwoot contact -> create conversation -> persist supabase -> envia HSM boas_vindas -> log event.\n\nIdempotência: ON CONFLICT (phone) DO UPDATE. Se phone ja existe, contact e reusado.\n\n**Pendente**:\n- Validar HMAC do header signature do form (header auth ja configurado, mas verificar secret)\n- Substituir mariana_form_webhook_secret pelo nome real (criar via UI n8n)\n- Verificar formato exato de template_params no POST Chatwoot (pode variar por versao)',
      [formWebhook, sendBoasVindas],
      { color: 6 }
    )
  )
  .add(formWebhook)
  .to(ackImmediately)
  .add(formWebhook)
  .to(validateAndNormalize)
  .to(upsertContact)
  .to(loadChatwootSettings)
  .to(buildContext)
  .to(findOrCreateChatwootContact)
  .to(createChatwootConversation)
  .to(persistConversation)
  .to(sendBoasVindas)
  .to(logFormReceived);
