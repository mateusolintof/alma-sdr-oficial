import {
  workflow,
  node,
  trigger,
  newCredential,
  sticky,
  expr,
  nodeJson,
} from '@n8n/workflow-sdk';

const callableTrigger = trigger({
  type: 'n8n-nodes-base.executeWorkflowTrigger',
  version: 1.1,
  config: {
    name: 'On Tool Call',
    parameters: {
      inputSource: 'workflowInputs',
      workflowInputs: {
        values: [
          { name: 'conversation_id', type: 'number' },
          { name: 'labels_add', type: 'array' },
          { name: 'labels_remove', type: 'array' },
          { name: 'custom_attributes', type: 'object' },
          { name: 'private_note', type: 'string' },
          { name: 'team_id', type: 'number' },
          { name: 'assignee_user_id', type: 'number' },
        ],
      },
    },
    position: [240, 300],
  },
  output: [
    {
      conversation_id: 5001,
      labels_add: ['mariana_ativa'],
      labels_remove: [],
      custom_attributes: { origem: 'whatsapp_inbound' },
      private_note: null,
      team_id: null,
      assignee_user_id: null,
    },
  ],
});

const loadSettings = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Load Chatwoot Settings',
    parameters: {
      operation: 'executeQuery',
      query:
        "SELECT key, value FROM public.settings WHERE key IN ('chatwoot_url', 'chatwoot_account_id');",
    },
    credentials: {
      postgres: newCredential('mariana_supabase_postgres'),
    },
    position: [540, 300],
  },
  output: [
    { key: 'chatwoot_url', value: 'https://chatwoot.example.com' },
    { key: 'chatwoot_account_id', value: 1 },
  ],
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
const input = $('On Tool Call').first().json;
const settings = $input.all().reduce((acc, item) => {
  acc[item.json.key] = item.json.value;
  return acc;
}, {});

const chatwootUrl = (settings.chatwoot_url || '').replace(/\\/$/, '');
const accountId = settings.chatwoot_account_id;

return [{
  json: {
    input,
    chatwootUrl,
    accountId,
    baseUrl: chatwootUrl + '/api/v1/accounts/' + accountId,
    convUrl: chatwootUrl + '/api/v1/accounts/' + accountId + '/conversations/' + input.conversation_id,
  },
}];
      `.trim(),
    },
    position: [840, 300],
  },
  output: [
    {
      input: { conversation_id: 5001 },
      chatwootUrl: 'https://chatwoot.example.com',
      accountId: 1,
      baseUrl: 'https://chatwoot.example.com/api/v1/accounts/1',
      convUrl: 'https://chatwoot.example.com/api/v1/accounts/1/conversations/5001',
    },
  ],
});

const getCurrentLabels = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Get Current Labels',
    parameters: {
      method: 'GET',
      url: expr('{{ $(\'Build Context\').first().json.convUrl }}/labels'),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: {
      httpHeaderAuth: newCredential('mariana_chatwoot_api'),
    },
    position: [1140, 300],
  },
  output: [{ payload: ['existing_label'] }],
});

const mergeLabels = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Merge Labels',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `
const ctx = $('Build Context').first().json;
const current = ($input.first().json.payload || []);
const toAdd = ctx.input.labels_add || [];
const toRemove = ctx.input.labels_remove || [];

const merged = Array.from(new Set([...current, ...toAdd]))
  .filter(l => !toRemove.includes(l));

return [{
  json: {
    ...ctx,
    labels: merged,
    body: { labels: merged },
  },
}];
      `.trim(),
    },
    position: [1440, 300],
  },
  output: [{ labels: ['existing_label', 'mariana_ativa'], body: { labels: [] } }],
});

const setLabels = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Set Labels',
    parameters: {
      method: 'POST',
      url: expr('{{ $(\'Build Context\').first().json.convUrl }}/labels'),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ JSON.stringify({ labels: $(\'Merge Labels\').first().json.labels }) }}'),
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: {
      httpHeaderAuth: newCredential('mariana_chatwoot_api'),
    },
    position: [1740, 300],
  },
  output: [{ payload: ['mariana_ativa'] }],
});

const patchAttributes = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.4,
  config: {
    name: 'Patch Custom Attributes',
    parameters: {
      method: 'PATCH',
      url: expr(
        '{{ $(\'Build Context\').first().json.convUrl }}/custom_attributes'
      ),
      authentication: 'genericCredentialType',
      genericAuthType: 'httpHeaderAuth',
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr(
        '{{ JSON.stringify({ custom_attributes: $(\'Build Context\').first().json.input.custom_attributes || {} }) }}'
      ),
      options: {
        response: { response: { fullResponse: false, neverError: true } },
      },
    },
    credentials: {
      httpHeaderAuth: newCredential('mariana_chatwoot_api'),
    },
    position: [2040, 300],
  },
  output: [{ ok: true }],
});

const buildResponse = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Build Response',
    parameters: {
      mode: 'manual',
      includeOtherFields: false,
      options: {},
    },
    position: [2340, 300],
  },
  output: [{ ok: true, applied: { labels: [], custom_attributes: {} } }],
});

export default workflow('mariana-tool-chatwoot-sync', 'MARIANA_Tool_Chatwoot_Sync')
  .add(
    sticky(
      '## MARIANA_Tool_Chatwoot_Sync\n\nCallable — único ponto de escrita administrativa Chatwoot.\n\nInputs: conversation_id, labels_add, labels_remove, custom_attributes, private_note, team_id, assignee_user_id.\n\nFluxo: Load Settings -> Build Context -> GET current labels -> Merge -> POST labels -> PATCH custom_attributes -> Build Response.\n\n**Extensões pendentes** (pos primeira validacao):\n- Branch para POST private_note quando input nao for vazio\n- Branch para POST assignments quando team_id ou assignee_user_id presente',
      [callableTrigger, buildResponse],
      { color: 3 }
    )
  )
  .add(callableTrigger)
  .to(loadSettings)
  .to(buildContext)
  .to(getCurrentLabels)
  .to(mergeLabels)
  .to(setLabels)
  .to(patchAttributes)
  .to(buildResponse);
