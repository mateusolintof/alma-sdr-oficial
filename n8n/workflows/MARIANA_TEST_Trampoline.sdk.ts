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

const callFailing = node({
  type: 'n8n-nodes-base.executeWorkflow',
  version: 1.3,
  config: {
    name: 'Call MARIANA_TEST_Failing_Workflow',
    parameters: {
      mode: 'once',
      source: 'database',
      workflowId: {
        __rl: true,
        mode: 'id',
        value: 'TODO_REPLACE_WITH_FAILING_WORKFLOW_ID',
      },
      options: {
        waitForSubWorkflow: true,
      },
    },
    position: [540, 300],
  },
  output: [{}],
});

export default workflow('mariana-test-trampoline', 'MARIANA_TEST_Trampoline')
  .add(
    sticky(
      '## TEST fixture — não ativar em prod\n\nDispara `MARIANA_TEST_Failing_Workflow` via executeWorkflow. Necessário porque `errorTrigger` só captura erros de workflows acionados por outro workflow (não pelo trigger manual).\n\nUso: execute manual → workflow falha → Error_Logger registra em `events`.',
      [manualTrigger, callFailing],
      { color: 4 }
    )
  )
  .add(manualTrigger)
  .to(callFailing);
