-- Migration 003 — ENUM owner_flow + coluna em conversations
-- Idempotente. DIA 0 (lição Igor 5).
--
-- owner_flow é o gate determinístico ANTES do LLM. Diz "quem é dono dessa conversa".
-- Mariana só responde se owner_flow IN ('ai_active', NULL).
--
-- Estados:
--   ai_active        — Mariana qualificando (default lead novo)
--   human_daytime    — Marco assumiu manualmente
--   handoff_marco    — Pós-handoff aguardando Marco
--   ai_unqualified   — Lead não-ICP, follow-ups esgotados
--   opt_out          — Lead pediu parar
--   agendado         — Call agendada
--   compliance_hold  — Conteúdo sensível detectado

DO $$ BEGIN
  CREATE TYPE owner_flow AS ENUM (
    'ai_active',
    'human_daytime',
    'handoff_marco',
    'ai_unqualified',
    'opt_out',
    'agendado',
    'compliance_hold'
  );
EXCEPTION WHEN duplicate_object THEN
  -- ENUM já existe, ok
  NULL;
END $$;

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS owner_flow owner_flow NOT NULL DEFAULT 'ai_active';
