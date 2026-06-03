-- Onda 1 (R1.2): gating por team no jeito ASX (estado no banco, não lido do Chatwoot).
-- current_team_id: time dono da conversa. 6=mariana sdr (IA atua), 7=atendimento marco, 8=acompanhamento.
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS current_team_id integer;
COMMENT ON COLUMN public.conversations.current_team_id IS 'Team Chatwoot dono da conversa; gate da IA (6=Mariana). Escrito pelo n8n (claim/handoff/agendado).';
