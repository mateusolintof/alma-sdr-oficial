-- Migration 002 — Schema core
-- Idempotente. Cria as 6 tabelas base que sustentam identidade, conversa, mensagens e eventos.
--
-- Modelo (separação herdada do Igor):
--   contacts        — identidade do lead (phone único)
--   conversations   — estado da conversa por canal (1:N contacts)
--   messages        — espelho de mensagens Chatwoot (1:N conversations)
--   events          — audit log (handoff, qualified, infra_error, etc.)
--   leads           — aspecto comercial (qualificação, score, fonte)
--   assignments     — atribuição de conv a humano (Marco) ou team

-- ============ contacts ============
CREATE TABLE IF NOT EXISTS public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL UNIQUE,
  name text,
  instagram_handle text,
  email text,
  chatwoot_contact_id text,
  do_not_contact boolean NOT NULL DEFAULT false,
  consent_marketing boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============ conversations ============
-- Nota: coluna owner_flow é adicionada na migration 003 (depende do ENUM).
CREATE TABLE IF NOT EXISTS public.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  chatwoot_conversation_id text UNIQUE,
  chatwoot_inbox_id integer,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'instagram', 'form')),
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'active', 'paused', 'closed', 'existing')),
  ai_enabled boolean NOT NULL DEFAULT true,
  human_locked boolean NOT NULL DEFAULT false,
  journey_started_at timestamptz,
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  turn_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============ messages ============
-- Espelho de mensagens Chatwoot. Necessário para "Check IA Match" (distinguir bot vs Marco).
-- chatwoot_message_id pode ser NULL para mensagens internas ou de migração.
CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  chatwoot_message_id text,
  role text NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content text,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ events ============
-- Audit log central. Todos os pontos críticos (handoff, qualified, opt_out, scheduled,
-- infra_error, infra_warn, health_check) emitem rows aqui.
CREATE TABLE IF NOT EXISTS public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============ leads ============
-- Aspecto comercial (qualificação, score, fonte). Separado de contacts/conversations
-- porque um contact pode ter múltiplos "momentos" de qualificação (ex: voltou 6 meses depois).
CREATE TABLE IF NOT EXISTS public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  origem text CHECK (origem IN ('whatsapp_inbound', 'instagram_dm', 'form_proativo', 'manual')),
  qualification_score integer CHECK (qualification_score BETWEEN 0 AND 100),
  callback_period text,
  status text NOT NULL DEFAULT 'in_qualification' CHECK (status IN (
    'in_qualification', 'qualified', 'agendado', 'unqualified', 'closed_won', 'closed_lost'
  )),
  observations text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ============ assignments ============
-- Atribuição de conv a humano (Marco) ou team Chatwoot.
CREATE TABLE IF NOT EXISTS public.assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  assignee_user_id text,
  team_id integer,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  reason text
);

-- ============ trigger updated_at ============
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'contacts_set_updated_at') THEN
    CREATE TRIGGER contacts_set_updated_at BEFORE UPDATE ON public.contacts
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'conversations_set_updated_at') THEN
    CREATE TRIGGER conversations_set_updated_at BEFORE UPDATE ON public.conversations
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'leads_set_updated_at') THEN
    CREATE TRIGGER leads_set_updated_at BEFORE UPDATE ON public.leads
      FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
  END IF;
END $$;
