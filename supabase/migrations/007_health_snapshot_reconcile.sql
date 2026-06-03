-- Onda 2 (R2.4): health_snapshot com RECONCILIAÇÃO real (jeito ASX), não só contagens.
-- Detecta erros SILENCIOSOS e seta overall_status='degraded' quando algo está errado.
CREATE OR REPLACE FUNCTION public.health_snapshot()
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE
  silent_no_reply int; silent_list jsonb;
  stuck_qualifying int; followups_failing int;
  infra_errors_24h int; last_infra_error timestamptz;
  wf_heartbeat jsonb; degraded text[] := ARRAY[]::text[]; vstatus text; result jsonb;
BEGIN
  -- 1. SILÊNCIO: última msg é do lead, >10min sem resposta da IA, em team 6, sem opt-out
  WITH last_msg AS (
    SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.role, m.created_at
    FROM public.messages m ORDER BY m.conversation_id, m.created_at DESC
  ), stuck AS (
    SELECT c.id, c.chatwoot_conversation_id, lm.created_at AS last_user_at
    FROM last_msg lm
    JOIN public.conversations c ON c.id = lm.conversation_id
    JOIN public.contacts co ON co.id = c.contact_id
    WHERE lm.role = 'user' AND lm.created_at <= now() - interval '10 minutes'
      AND c.current_team_id = 6 AND COALESCE(co.do_not_contact,false) = false
  )
  SELECT count(*), COALESCE(jsonb_agg(jsonb_build_object('conversation_id', id,
           'chatwoot_conversation_id', chatwoot_conversation_id, 'last_user_at', last_user_at)
         ORDER BY last_user_at) FILTER (WHERE id IS NOT NULL), '[]'::jsonb)
    INTO silent_no_reply, silent_list FROM stuck;

  -- 2. TRAVADO qualificando: team 6, journey >2h, turn_count>=12, sem lead qualificado
  SELECT count(*) INTO stuck_qualifying
  FROM public.conversations c
  LEFT JOIN public.leads l ON l.conversation_id = c.id AND l.status = 'qualified'
  WHERE c.current_team_id = 6 AND c.journey_started_at <= now() - interval '2 hours'
    AND COALESCE(c.turn_count,0) >= 12 AND l.id IS NULL;

  -- 3. FOLLOW-UPS falhando
  SELECT count(*) INTO followups_failing FROM public.follow_ups
  WHERE (last_error IS NOT NULL OR COALESCE(attempt_count,0) >= 3)
    AND updated_at >= now() - interval '24 hours';

  -- 4. INFRA errors
  SELECT count(*), max(created_at) INTO infra_errors_24h, last_infra_error
  FROM public.events WHERE event_type='infra_error' AND created_at >= now() - interval '24 hours';

  -- 5. HEARTBEAT de workflows (último sucesso por workflow)
  SELECT COALESCE(jsonb_object_agg(wf, last_at), '{}'::jsonb) INTO wf_heartbeat FROM (
    SELECT payload->>'workflow' AS wf, max(created_at) AS last_at
    FROM public.events WHERE event_type='workflow_success' AND payload ? 'workflow'
    GROUP BY payload->>'workflow'
  ) h;

  IF silent_no_reply > 0 THEN degraded := degraded || ('silent_no_reply:'||silent_no_reply); END IF;
  IF stuck_qualifying > 0 THEN degraded := degraded || ('stuck_qualifying:'||stuck_qualifying); END IF;
  IF followups_failing > 0 THEN degraded := degraded || ('followups_failing:'||followups_failing); END IF;
  vstatus := CASE WHEN array_length(degraded,1) > 0 THEN 'degraded' ELSE 'ok' END;

  result := jsonb_build_object(
    'overall_status', vstatus,
    'degraded_reasons', to_jsonb(degraded),
    'silent_no_reply_count', silent_no_reply,
    'silent_no_reply', silent_list,
    'stuck_qualifying_count', stuck_qualifying,
    'followups_failing_count', followups_failing,
    'infra_errors_24h', infra_errors_24h,
    'last_infra_error_at', last_infra_error,
    'workflow_heartbeat', wf_heartbeat,
    'conversations_by_team', (SELECT jsonb_object_agg(COALESCE(current_team_id::text,'null'), c) FROM (SELECT current_team_id, count(*) c FROM public.conversations GROUP BY current_team_id) s),
    'conversations_by_owner_flow', (SELECT jsonb_object_agg(owner_flow::text, c) FROM (SELECT owner_flow, count(*) c FROM public.conversations GROUP BY owner_flow) s),
    'follow_ups_by_status', (SELECT jsonb_object_agg(status, c) FROM (SELECT status, count(*) c FROM public.follow_ups GROUP BY status) s),
    'upcoming_agendamentos', (SELECT count(*) FROM public.agendamentos WHERE scheduled_at > now() AND scheduled_at < now()+interval '7 days' AND status IN ('agendado','realizado')),
    'messages_last_hour', (SELECT count(*) FROM public.messages WHERE created_at > now()-interval '1 hour'),
    'rag_chunks_count', (SELECT count(*) FROM public.rag_knowledge_base),
    'snapshot_at', now()
  );
  RETURN result;
END;
$function$;
