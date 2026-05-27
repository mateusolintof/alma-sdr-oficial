-- Migration 012 — Functions de smoke / asserts
-- Idempotente. Helpers SQL para validar estado do sistema rapidamente.
--
-- Uso recomendado em RUNBOOK.md (seção "Diagnóstico rápido").

-- ============ assert_schema_complete() ============
-- Retorna count de tabelas esperadas. Deve ser 13.
CREATE OR REPLACE FUNCTION public.assert_schema_complete()
RETURNS integer AS $$
DECLARE
  expected_tables text[] := ARRAY[
    'contacts', 'conversations', 'messages', 'events', 'leads',
    'assignments', 'agendamentos', 'follow_ups', 'enriquecimento',
    'conversation_summaries', 'lead_facts', 'rag_knowledge_base', 'settings'
  ];
  found_count integer;
BEGIN
  SELECT COUNT(*) INTO found_count
  FROM information_schema.tables
  WHERE table_schema = 'public'
    AND table_name = ANY(expected_tables);
  RETURN found_count;
END;
$$ LANGUAGE plpgsql STABLE;

-- ============ assert_settings_seeded() ============
-- Retorna count de chaves canônicas em settings. Deve ser >= 33.
CREATE OR REPLACE FUNCTION public.assert_settings_seeded()
RETURNS integer AS $$
DECLARE
  found_count integer;
BEGIN
  SELECT COUNT(*) INTO found_count FROM public.settings;
  RETURN found_count;
END;
$$ LANGUAGE plpgsql STABLE;

-- ============ health_snapshot() ============
-- Retorna jsonb com métricas operacionais. Usado pelo MARIANA_Health_Check workflow.
CREATE OR REPLACE FUNCTION public.health_snapshot()
RETURNS jsonb AS $$
DECLARE
  result jsonb;
BEGIN
  SELECT jsonb_build_object(
    'errors_last_hour', (
      SELECT count(*) FROM public.events
      WHERE event_type = 'infra_error'
        AND created_at > now() - interval '1 hour'
    ),
    'messages_last_hour', (
      SELECT count(*) FROM public.messages
      WHERE created_at > now() - interval '1 hour'
    ),
    'conversations_by_owner_flow', (
      SELECT jsonb_object_agg(owner_flow, c)
      FROM (
        SELECT owner_flow::text, count(*) AS c FROM public.conversations GROUP BY owner_flow
      ) sub
    ),
    'follow_ups_by_status', (
      SELECT jsonb_object_agg(status, c)
      FROM (
        SELECT status, count(*) AS c FROM public.follow_ups GROUP BY status
      ) sub
    ),
    'upcoming_agendamentos', (
      SELECT count(*) FROM public.agendamentos
      WHERE scheduled_at > now() AND scheduled_at < now() + interval '7 days'
        AND status IN ('agendado', 'realizado')
    ),
    'rag_chunks_count', (SELECT count(*) FROM public.rag_knowledge_base),
    'do_not_contact_count', (SELECT count(*) FROM public.contacts WHERE do_not_contact = true),
    'snapshot_at', now()
  ) INTO result;
  RETURN result;
END;
$$ LANGUAGE plpgsql STABLE;

-- ============ get_setting(key text) ============
-- Helper para leitura ergonômica de uma chave settings.
CREATE OR REPLACE FUNCTION public.get_setting(p_key text)
RETURNS jsonb AS $$
DECLARE
  v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  RETURN v;
END;
$$ LANGUAGE plpgsql STABLE;

-- ============ is_lead_novo(p_chatwoot_conversation_id text) ============
-- Implementação local da Camada 1 da defesa em profundidade.
-- Retorna true se a conv NÃO existe no Supabase OU existe com owner_flow='ai_active' e journey_started_at IS NULL.
CREATE OR REPLACE FUNCTION public.is_lead_novo(p_chatwoot_conversation_id text)
RETURNS boolean AS $$
DECLARE
  has_row boolean;
  is_novo boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.conversations
    WHERE chatwoot_conversation_id = p_chatwoot_conversation_id
  ) INTO has_row;

  IF NOT has_row THEN
    RETURN true;
  END IF;

  SELECT (owner_flow = 'ai_active' AND journey_started_at IS NULL) INTO is_novo
  FROM public.conversations
  WHERE chatwoot_conversation_id = p_chatwoot_conversation_id;

  RETURN COALESCE(is_novo, false);
END;
$$ LANGUAGE plpgsql STABLE;
