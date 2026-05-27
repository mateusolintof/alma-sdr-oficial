-- Migration 011 — RLS mínima (lição Igor)
-- Idempotente.
--
-- Filosofia: RLS habilitada em todas as tabelas, mas SEM policies fortes.
-- Controle real é via:
--   - n8n usa service_role key (bypass RLS)
--   - Marco acessa apenas via Chatwoot UI (não Supabase direto)
--   - Sem frontend público que toque Supabase
--
-- Habilitar RLS sem policies = nenhum acesso sem service_role (default deny).
-- Isso é intencional pra dia 0. Se algum dia houver acesso anon, criar policy específica.

ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agendamentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follow_ups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.enriquecimento ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rag_knowledge_base ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;

-- ============ Policies de leitura para role 'service_role' ============
-- service_role bypassa RLS por default no Supabase. Não precisa policy.
-- Se quiser ser explícito:
--
-- CREATE POLICY service_role_all ON public.contacts FOR ALL TO service_role USING (true) WITH CHECK (true);
-- (repetir para cada tabela)
--
-- Pulamos isso pra não criar ruído. Default behavior já cobre.

COMMENT ON SCHEMA public IS 'RLS enabled, no policies. Access only via service_role key (n8n) or Supabase admin.';
