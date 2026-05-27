-- Migration 006 — Schema específico Mariana
-- Idempotente. Tabelas que não existem no Igor (porque Mariana tem fluxos próprios).
--
--   agendamentos          — calls Google Calendar marcadas
--   follow_ups            — fila de mensagens agendadas (D+1, D+3, D+7, mensal, lembrete)
--   enriquecimento        — dados externos (Meta Ads, Maps, IG) — 1:N com contacts
--   conversation_summaries — memória camada 2 (sumarização evolutiva)
--   lead_facts            — memória camada 3 (fatos estruturados key/value/confidence)

-- ============ agendamentos ============
CREATE TABLE IF NOT EXISTS public.agendamentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  scheduled_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL DEFAULT 45,
  calendar_event_id text,
  meeting_url text,
  status text NOT NULL DEFAULT 'agendado' CHECK (status IN (
    'agendado', 'realizado', 'no_show', 'cancelled', 'reschedule'
  )),
  outcome text CHECK (outcome IN ('ganhou', 'perdeu', 'follow_up', 'no_show', NULL)),
  parent_appointment_id uuid REFERENCES public.agendamentos(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'agendamentos_set_updated_at') THEN
    CREATE TRIGGER agendamentos_set_updated_at BEFORE UPDATE ON public.agendamentos
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

-- ============ follow_ups ============
-- Fila de mensagens agendadas. Estados transient: 'in_progress' (não 'sending' — lição Igor 11).
CREATE TABLE IF NOT EXISTS public.follow_ups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('d1', 'd3', 'd7', 'monthly', 'pre_call_reminder', 'nps_followup')),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN (
    'scheduled', 'in_progress', 'sent', 'failed', 'cancelled'
  )),
  template_key text,
  attempt_count integer NOT NULL DEFAULT 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'follow_ups_set_updated_at') THEN
    CREATE TRIGGER follow_ups_set_updated_at BEFORE UPDATE ON public.follow_ups
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;

-- ============ enriquecimento ============
-- Dados externos coletados via Meta Ads Library, Google Maps, Instagram Graph.
-- 1 row por contact_id (upsert mantém o snapshot mais recente).
CREATE TABLE IF NOT EXISTS public.enriquecimento (
  contact_id uuid PRIMARY KEY REFERENCES public.contacts(id) ON DELETE CASCADE,
  meta_ads jsonb NOT NULL DEFAULT '{}'::jsonb,
  google_maps jsonb NOT NULL DEFAULT '{}'::jsonb,
  instagram_graph jsonb NOT NULL DEFAULT '{}'::jsonb,
  sources_attempted jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_run_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ conversation_summaries ============
-- Memória camada 2 (sumarização evolutiva). Atualizada pelo tool `update_summary`
-- a cada 8-10 turnos. Chave: contact_id (NÃO conversation_id) — pra cross-canal.
CREATE TABLE IF NOT EXISTS public.conversation_summaries (
  contact_id uuid PRIMARY KEY REFERENCES public.contacts(id) ON DELETE CASCADE,
  summary text NOT NULL,
  turn_range_start integer NOT NULL DEFAULT 0,
  turn_range_end integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============ lead_facts ============
-- Memória camada 3 (fatos estruturados). Atualizada pelo tool `set_fact`.
-- Chave: (contact_id, key). Cross-canal por contact_id.
CREATE TABLE IF NOT EXISTS public.lead_facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  key text NOT NULL,
  value text NOT NULL,
  confidence numeric(3,2) NOT NULL DEFAULT 1.0 CHECK (confidence BETWEEN 0 AND 1),
  source_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (contact_id, key)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'lead_facts_set_updated_at') THEN
    CREATE TRIGGER lead_facts_set_updated_at BEFORE UPDATE ON public.lead_facts
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;
