-- asserts-MARIANA_Inbound_Chatwoot.sql
-- Validações SQL para rodar depois de cada smoke fixture.
-- Substituir os placeholders <...> pelos IDs reais do fixture usado.

-- ============ Cenário 1: lead novo WhatsApp (golden path) ============
-- Fixture: chatwoot-message-created-whatsapp-text.json
-- Pós-disparo, esperado:
--   1 row em contacts (phone +5562999998888)
--   1 row em conversations (chatwoot_conversation_id=5001, owner_flow='ai_active')
--   >=1 row em messages (role='user')
--   >=1 row em messages (role='assistant') após Agent rodar
--   1 row em events (event_type='agent_invoked' OU similar)

SELECT 'contacts criado' AS check, count(*) FROM contacts WHERE phone = '+5562999998888';
SELECT 'conversation criada com owner_flow correto' AS check, owner_flow::text, count(*)
  FROM conversations
  WHERE chatwoot_conversation_id = '5001'
  GROUP BY owner_flow;
SELECT 'messages user' AS check, count(*) FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE c.chatwoot_conversation_id = '5001' AND m.role = 'user';
SELECT 'messages assistant (Agent respondeu)' AS check, count(*) FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE c.chatwoot_conversation_id = '5001' AND m.role = 'assistant';


-- ============ Cenário 2: paciente existente ============
-- Fixture: chatwoot-message-created-existing-patient.json
-- Pré-setup: INSERT conversation com owner_flow='human_daytime'
-- Pós-disparo, esperado:
--   0 messages 'assistant' (Mariana não respondeu)
--   1 event 'inbound_blocked' com payload contendo block_reason
SELECT 'mariana NÃO respondeu' AS check, count(*) FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE c.chatwoot_conversation_id = '5003' AND m.role = 'assistant';
SELECT 'event de block existe' AS check, event_type, payload->>'block_reason'
  FROM events
  WHERE event_type = 'inbound_blocked'
    AND conversation_id IN (SELECT id FROM conversations WHERE chatwoot_conversation_id = '5003');


-- ============ Cenário 3: label ai_disabled (camada 3) ============
-- Fixture: chatwoot-message-created-label-aidisabled.json
SELECT 'mariana NÃO respondeu (label override)' AS check, count(*) FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE c.chatwoot_conversation_id = '5004' AND m.role = 'assistant';


-- ============ Cenário 4: Marco assumiu manualmente ============
-- Fixture: chatwoot-message-created-outgoing-marco.json
-- Pré-setup: nenhuma row 'assistant' em messages nos últimos 120s
-- Pós-disparo, esperado:
--   conversations.owner_flow = 'human_daytime'
--   label 'atendimento_humano' aplicada (verificar via Chatwoot API depois)
--   1 event 'human_takeover_detected'
SELECT 'owner_flow flipou' AS check, owner_flow::text
  FROM conversations
  WHERE chatwoot_conversation_id = '5001';
SELECT 'event human_takeover existe' AS check, count(*)
  FROM events
  WHERE event_type = 'human_takeover_detected';


-- ============ Cenário 5: Check IA Match bate (bot responde) ============
-- Fixture: chatwoot-message-created-outgoing-bot.json
-- Pré-setup: INSERT messages role='assistant' created_at=now()-5sec
-- Pós-disparo, esperado:
--   conversations.owner_flow inalterado
--   ZERO events de human_takeover
SELECT 'owner_flow inalterado' AS check, owner_flow::text
  FROM conversations
  WHERE chatwoot_conversation_id = '5001';


-- ============ Cenário 6: áudio com Whisper ============
-- Fixture: chatwoot-message-created-whatsapp-audio.json
-- Pós-disparo, esperado:
--   messages.role='user' com metadata->>'transcription' não vazio
--   resposta postada via Chatwoot inclui attachment de áudio (verificar UI Chatwoot)
SELECT 'audio transcrito' AS check, metadata->>'transcription'
  FROM messages m
  JOIN conversations c ON c.id = m.conversation_id
  WHERE c.chatwoot_conversation_id = '5001' AND metadata ? 'transcription'
  LIMIT 1;
