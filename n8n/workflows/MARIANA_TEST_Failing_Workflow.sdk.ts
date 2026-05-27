import {
  workflow,
  node,
  trigger,
  sticky,
} from '@n8n/workflow-sdk';

const manualTrigger = trigger({
  type: 'n8n-nodes-base.manualTrigger',
  version: 1,
  config: {
    name: 'When clicking Test',
    parameters: {},
    position: [240, 300],
  },
  output: [{}],
});

const throwError = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Throw On Purpose',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: "throw new Error('MARIANA_TEST_Failing_Workflow — falha proposital para validar Error_Logger');",
    },
    position: [540, 300],
  },
  output: [{}],
});

export default workflow('mariana-test-failing', 'MARIANA_TEST_Failing_Workflow')
  .add(
    sticky(
      '## TEST fixture — não ativar em prod\n\nWorkflow que sempre falha. Usado para validar que `MARIANA_Error_Logger` está capturando erros corretamente.\n\nUso:\n1. Setar `errorWorkflow = <ID de MARIANA_Error_Logger>` neste workflow.\n2. Disparar via `MARIANA_TEST_Trampoline` (execute manual).\n3. Validar que `events(infra_error)` recebeu uma row.',
      [manualTrigger, throwError],
      { color: 4 }
    )
  )
  .add(manualTrigger)
  .to(throwError);
