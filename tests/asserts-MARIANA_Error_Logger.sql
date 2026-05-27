-- asserts-MARIANA_Error_Logger.sql
-- Validar que errorWorkflow captura falhas e registra em events('infra_error').

-- ============ Após disparar MARIANA_TEST_Trampoline manualmente ============
-- Trampoline executa Failing_Workflow via executeWorkflow. Failing throws.
-- Error_Logger captura e registra.

SELECT 'Erro capturado' AS check, payload
  FROM events
  WHERE event_type = 'infra_error'
    AND created_at > now() - interval '5 minutes'
  ORDER BY created_at DESC
  LIMIT 1;

-- Payload esperado conter: workflow_name, execution_id, error_message, node_name
