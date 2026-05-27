-- Migration 009 — Indexes e constraints adicionais (após tabelas criadas)
-- Idempotente.

-- contacts
CREATE INDEX IF NOT EXISTS contacts_chatwoot_contact_id_idx
  ON public.contacts(chatwoot_contact_id) WHERE chatwoot_contact_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS contacts_do_not_contact_idx
  ON public.contacts(do_not_contact) WHERE do_not_contact = true;

-- conversations
CREATE INDEX IF NOT EXISTS conversations_contact_id_idx
  ON public.conversations(contact_id);

CREATE INDEX IF NOT EXISTS conversations_channel_state_idx
  ON public.conversations(channel, state);

CREATE INDEX IF NOT EXISTS conversations_owner_flow_idx
  ON public.conversations(owner_flow);

CREATE INDEX IF NOT EXISTS conversations_last_inbound_at_idx
  ON public.conversations(last_inbound_at) WHERE last_inbound_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS conversations_journey_started_at_null_idx
  ON public.conversations(id) WHERE journey_started_at IS NULL;

-- messages
CREATE INDEX IF NOT EXISTS messages_conversation_id_created_at_idx
  ON public.messages(conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS messages_role_recent_idx
  ON public.messages(role, created_at DESC);

-- Partial UNIQUE em chatwoot_message_id (permite NULLs para msgs de migração)
CREATE UNIQUE INDEX IF NOT EXISTS messages_chatwoot_message_id_unique
  ON public.messages(chatwoot_message_id) WHERE chatwoot_message_id IS NOT NULL;

-- events
CREATE INDEX IF NOT EXISTS events_event_type_created_at_idx
  ON public.events(event_type, created_at DESC);

CREATE INDEX IF NOT EXISTS events_conversation_id_idx
  ON public.events(conversation_id) WHERE conversation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS events_contact_id_idx
  ON public.events(contact_id) WHERE contact_id IS NOT NULL;

-- leads
CREATE INDEX IF NOT EXISTS leads_contact_id_idx ON public.leads(contact_id);
CREATE INDEX IF NOT EXISTS leads_status_idx ON public.leads(status);
CREATE INDEX IF NOT EXISTS leads_origem_idx ON public.leads(origem);

-- assignments
CREATE INDEX IF NOT EXISTS assignments_conversation_id_idx
  ON public.assignments(conversation_id);

-- agendamentos
CREATE INDEX IF NOT EXISTS agendamentos_scheduled_at_idx
  ON public.agendamentos(scheduled_at);

CREATE INDEX IF NOT EXISTS agendamentos_status_scheduled_idx
  ON public.agendamentos(status, scheduled_at) WHERE status IN ('agendado', 'realizado');

-- follow_ups
-- Index crítico para o Scheduler (SELECT FOR UPDATE SKIP LOCKED)
CREATE INDEX IF NOT EXISTS follow_ups_due_scheduled_idx
  ON public.follow_ups(due_at) WHERE status = 'scheduled';

CREATE INDEX IF NOT EXISTS follow_ups_lead_id_idx
  ON public.follow_ups(lead_id);

-- enriquecimento
CREATE INDEX IF NOT EXISTS enriquecimento_last_run_idx
  ON public.enriquecimento(last_run_at);

-- conversation_summaries
-- Já tem PK em contact_id (cobre o lookup principal)

-- lead_facts
CREATE INDEX IF NOT EXISTS lead_facts_contact_id_key_idx
  ON public.lead_facts(contact_id, key);
