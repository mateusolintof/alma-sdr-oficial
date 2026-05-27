import {
  workflow,
  node,
  trigger,
  newCredential,
  sticky,
  expr,
} from '@n8n/workflow-sdk';

const errorTrigger = trigger({
  type: 'n8n-nodes-base.errorTrigger',
  version: 1,
  config: {
    name: 'On Error',
    parameters: {},
    position: [240, 300],
  },
  output: [
    {
      execution: {
        id: '12345',
        url: 'https://n8n.example.com/execution/12345',
        retryOf: null,
        error: {
          message: 'Error message',
          name: 'NodeOperationError',
          description: 'Error description',
          context: { node: 'Some Node' },
        },
        lastNodeExecuted: 'Some Node',
        mode: 'trigger',
      },
      workflow: {
        id: 'wf_id',
        name: 'MARIANA_Some_Workflow',
      },
    },
  ],
});

const insertErrorEvent = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Insert Infra Error',
    parameters: {
      operation: 'executeQuery',
      query: `
INSERT INTO public.events (event_type, payload)
VALUES (
  'infra_error',
  jsonb_build_object(
    'workflow_id', $1,
    'workflow_name', $2,
    'execution_id', $3,
    'execution_url', $4,
    'last_node', $5,
    'error_message', $6,
    'error_name', $7,
    'error_description', $8,
    'mode', $9
  )
);
      `.trim(),
      options: {
        queryReplacement: expr(
          '{{ $json.workflow.id }},' +
            '{{ $json.workflow.name }},' +
            '{{ $json.execution.id }},' +
            '{{ $json.execution.url }},' +
            '{{ $json.execution.lastNodeExecuted }},' +
            '{{ $json.execution.error?.message }},' +
            '{{ $json.execution.error?.name }},' +
            '{{ $json.execution.error?.description }},' +
            '{{ $json.execution.mode }}'
        ),
      },
    },
    credentials: {
      postgres: newCredential('mariana_supabase_postgres'),
    },
    position: [540, 300],
  },
  output: [{ inserted: 1 }],
});

export default workflow('mariana-error-logger', 'MARIANA_Error_Logger')
  .add(
    sticky(
      '## MARIANA_Error_Logger\n\nTarget de `errorWorkflow` em **TODOS** os workflows `MARIANA_*`.\n\nDepois de criar este workflow, o agente executor deve:\n1. Pegar o `id` retornado pelo n8n.\n2. Setar `settings.errorWorkflow = "<este id>"` em todos os outros workflows MARIANA_* via PATCH no /api/v1/workflows/{id}.\n\nNão pode ele mesmo apontar pra si — error trigger não captura erros do próprio workflow.',
      [errorTrigger, insertErrorEvent],
      { color: 5 }
    )
  )
  .add(errorTrigger)
  .to(insertErrorEvent);
