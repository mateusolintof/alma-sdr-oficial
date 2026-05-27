-- Migration 004 — Tabela settings (configs operacionais)
-- Idempotente. Lição Igor 1: configs em DB, NUNCA em env vars (container n8n bloqueia $env).
--
-- Schema: key/value/description/updated_at. Value é jsonb (suporta bool, int, string, array, object).
-- Leitura via SELECT value FROM settings WHERE key = '...'. Update via UPDATE ... jsonb_set(...).

CREATE TABLE IF NOT EXISTS public.settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  description text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.settings_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'settings_set_updated_at') THEN
    CREATE TRIGGER settings_set_updated_at BEFORE UPDATE ON public.settings
      FOR EACH ROW EXECUTE FUNCTION public.settings_set_updated_at();
  END IF;
END $$;
