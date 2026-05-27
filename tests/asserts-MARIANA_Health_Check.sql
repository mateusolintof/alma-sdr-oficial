-- asserts-MARIANA_Health_Check.sql
-- Validar Health Check rodando corretamente.

-- ============ Após esperar 11 minutos ============
SELECT 'Health check rodou' AS check, count(*)
  FROM events
  WHERE event_type = 'health_check'
    AND created_at > now() - interval '12 minutes';

-- Payload deve ter os 7 serviços + métricas SQL
SELECT 'Payload completo' AS check, payload
  FROM events
  WHERE event_type = 'health_check'
  ORDER BY created_at DESC
  LIMIT 1;

-- Espera-se chaves: chatwoot_latency_ms, meta_latency_ms, supabase_latency_ms,
-- openai_latency_ms, anthropic_latency_ms, elevenlabs_latency_ms, google_calendar_latency_ms,
-- errors_last_hour, messages_last_hour, conversations_by_owner_flow, follow_ups_by_status

-- ============ Em caso de warn (algum serviço fora) ============
SELECT 'Warns recentes' AS check, payload
  FROM events
  WHERE event_type = 'infra_warn'
    AND created_at > now() - interval '1 hour';
