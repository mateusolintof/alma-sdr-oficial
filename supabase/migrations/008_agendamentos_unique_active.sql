-- Onda 4 (R4.3): impede 2 agendamentos ATIVOS na mesma conversa (anti double-booking lógico).
CREATE UNIQUE INDEX IF NOT EXISTS agendamentos_one_active_per_conv
  ON public.agendamentos (conversation_id) WHERE status = 'agendado';
