-- Migration 005 — Seed das chaves operacionais (~37 chaves)
-- Idempotente via INSERT ... ON CONFLICT DO NOTHING.
--
-- Para alterar valor depois de seed: UPDATE settings SET value = ... WHERE key = '...';
-- Para adicionar chave nova: migration sequencial 0NN_settings_*.sql

-- ============ Kill switches ============
INSERT INTO public.settings (key, value, description) VALUES
  ('ai_enabled_global', 'true'::jsonb,
    'Kill switch global. false = Mariana 100% pausada')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('workflows_enabled',
    '{"MARIANA_Inbound_Chatwoot":true,"MARIANA_Inbound_Form":true,"MARIANA_Followup_Scheduler":false}'::jsonb,
    'Flag por workflow. Followup começa false até CHK-7 autorizar go-live')
ON CONFLICT (key) DO NOTHING;

-- ============ Negócio ============
INSERT INTO public.settings (key, value, description) VALUES
  ('business_hours',
    '{"start":"09:00","end":"18:00","timezone":"America/Sao_Paulo","days":[1,2,3,4,5]}'::jsonb,
    'Horário comercial Marco. Mariana opera 24/7 mas business_hours afeta routing de handoff e janela de follow-up')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('holidays', '[]'::jsonb,
    'Array de feriados ISO date. Ex: ["2026-12-25"]. Evita disparar follow-up nesses dias')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('do_not_contact_keywords',
    '["parar","sair","remover","não quero","nao quero","cancelar","descadastrar","unsubscribe","stop"]'::jsonb,
    'Palavras-chave de opt-out (case-insensitive, substring match)')
ON CONFLICT (key) DO NOTHING;

-- ============ Meta (apenas administrativo HSM) ============
-- Esses valores precisam ser PREENCHIDOS pelo usuário antes do bootstrap das Fases 2+.
-- Não há webhook verify token aqui — Chatwoot é quem recebe webhook Meta, não n8n.
INSERT INTO public.settings (key, value, description) VALUES
  ('meta_phone_number_id', '""'::jsonb,
    'Phone Number ID Meta. PREENCHER antes de submeter HSMs. Configurado também na inbox Chatwoot.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('meta_waba_id', '""'::jsonb,
    'WhatsApp Business Account ID. PREENCHER antes de submeter HSMs.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('meta_24h_window_grace_seconds', '60'::jsonb,
    'Folga em segundos antes de considerar fora da janela 24h Meta (defensive coding contra clock drift)')
ON CONFLICT (key) DO NOTHING;

-- ============ Chatwoot ============
INSERT INTO public.settings (key, value, description) VALUES
  ('chatwoot_account_id', '0'::jsonb,
    'Account ID Chatwoot. PREENCHER após criar account.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('chatwoot_inbox_whatsapp_id', '0'::jsonb,
    'Inbox WhatsApp Cloud Chatwoot. PREENCHER após seed-chatwoot.sh.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('chatwoot_inbox_instagram_id', '0'::jsonb,
    'Inbox Instagram Chatwoot. PREENCHER após seed-chatwoot.sh.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('chatwoot_webhook_hmac_secret', '""'::jsonb,
    'HMAC secret pro webhook Chatwoot→n8n. Validado em MARIANA_Inbound_Chatwoot ANTES de processar.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('team_atendimento_marco_id', '0'::jsonb,
    'Team Chatwoot "atendimento marco" (lead em jornada com Marco)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('team_mariana_ativa_id', '0'::jsonb,
    'Team Chatwoot "mariana ativa" (lead novo qualificando)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('team_handoff_aguardando_id', '0'::jsonb,
    'Team Chatwoot "handoff aguardando marco" (pós-handoff fora horário)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('team_agendado_id', '0'::jsonb,
    'Team Chatwoot "agendado" (lead com call agendada)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('team_nao_qualificado_id', '0'::jsonb,
    'Team Chatwoot "nao qualificado" (pós-handoff unqualified)')
ON CONFLICT (key) DO NOTHING;

-- ============ Agente Claude ============
INSERT INTO public.settings (key, value, description) VALUES
  ('claude_model_id', '"claude-sonnet-4-6-20250514"'::jsonb,
    'Modelo Claude Sonnet 4.6 (cérebro do agente)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('claude_temperature', '0.4'::jsonb,
    'Temperatura Claude. 0.4 = consultivo, baixa variação')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('claude_max_iterations', '8'::jsonb,
    'Tool calls máximas por turno do agente')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('max_mariana_turns', '25'::jsonb,
    'Turnos máximos antes de forçar handoff. Protege contra loops longos sem qualificação')
ON CONFLICT (key) DO NOTHING;

-- ============ RAG ============
INSERT INTO public.settings (key, value, description) VALUES
  ('rag_top_k', '5'::jsonb,
    'Top-k retrieval embutido no Agent (decisão D19 — não exposto via tool)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('rag_min_similarity', '0.75'::jsonb,
    'Threshold cosine similarity. Chunks abaixo descartados.')
ON CONFLICT (key) DO NOTHING;

-- ============ TTS (ElevenLabs) ============
INSERT INTO public.settings (key, value, description) VALUES
  ('enable_tts', 'true'::jsonb,
    'Kill switch áudios TTS WhatsApp. Decisão D18: ligado desde MVP, com matar-switch runtime.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('elevenlabs_voice_id', '""'::jsonb,
    'Voice ID ElevenLabs. PREENCHER após cloning de voz.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('elevenlabs_model_id', '"eleven_multilingual_v2"'::jsonb,
    'Modelo TTS ElevenLabs (pt-BR via multilingual)')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('tts_min_chars', '40'::jsonb,
    'Mínimo de chars do texto pra gerar áudio. Abaixo: só texto.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('tts_max_chars', '350'::jsonb,
    'Máximo de chars pra gerar áudio. Acima: só texto (custo + UX).')
ON CONFLICT (key) DO NOTHING;

-- ============ Google Calendar ============
INSERT INTO public.settings (key, value, description) VALUES
  ('google_calendar_id', '"primary"'::jsonb,
    'Calendar ID Marco. "primary" = calendar padrão.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('google_calendar_event_duration_minutes', '45'::jsonb,
    'Duração padrão da call')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('google_calendar_buffer_minutes', '15'::jsonb,
    'Buffer antes/depois de cada evento existente quando calculando FreeBusy')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('google_calendar_lookahead_days', '5'::jsonb,
    'Janela de dias úteis pra propor slots')
ON CONFLICT (key) DO NOTHING;

-- ============ Follow-up ============
INSERT INTO public.settings (key, value, description) VALUES
  ('followup_cadence',
    '{"d1":86400,"d3":259200,"d7":604800,"monthly":2592000}'::jsonb,
    'Cadência em segundos. D+1=24h, D+3=72h, D+7=7d, monthly=30d')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('followup_template_keys',
    '{"d1":"followup_d1","d3":"followup_d3","d7":"followup_d7","monthly":"followup_mensal"}'::jsonb,
    'Mapeamento tipo → nome do template HSM Meta')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('followup_max_attempts', '4'::jsonb,
    'Total de tentativas (D+1, D+3, D+7, 1 mensal) antes de marcar ai_unqualified')
ON CONFLICT (key) DO NOTHING;

-- ============ Enriquecimento async ============
INSERT INTO public.settings (key, value, description) VALUES
  ('enrich_async_enabled', 'true'::jsonb,
    'Liga enriquecimento via Meta Ads Library / Google Maps / Instagram Graph')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value, description) VALUES
  ('enrich_sources',
    '["meta_ads_library","google_maps","instagram_graph"]'::jsonb,
    'Fontes ativas pro enrich_async')
ON CONFLICT (key) DO NOTHING;
