# tests/

Smoke fixtures e asserts SQL para validar workflows isoladamente.

## Estrutura

```
tests/
├── README.md (este arquivo)
├── smoke-fixtures/
│   ├── chatwoot-message-created-whatsapp-text.json
│   ├── chatwoot-message-created-whatsapp-audio.json
│   ├── chatwoot-message-created-instagram-dm.json
│   ├── chatwoot-message-created-outgoing-marco.json
│   ├── chatwoot-message-created-outgoing-bot.json
│   ├── chatwoot-conversation-updated-label-agendado.json
│   ├── chatwoot-conversation-updated-label-aidisabled.json
│   ├── form-submission.json
│   └── meta-template-rejected.json
└── asserts-*.sql
```

## Como usar

### Smoke isolado por workflow

1. Pegar fixture JSON correspondente
2. Disparar workflow via `curl -X POST` para o webhook URL (capturado em `RUNBOOK.md` → IDs n8n canônicos)
3. Após execução, rodar `asserts-{workflow_name}.sql` no Supabase
4. Validar que rows esperadas existem e rows indesejadas não existem

### Asserts SQL

Cada workflow tem um ou mais asserts. Exemplo `asserts-MARIANA_Inbound_Chatwoot.sql`:

```sql
-- Assert: msg inbound criou row em messages
SELECT count(*) FROM messages
WHERE chatwoot_message_id = 'xxx' AND created_at > now() - interval '1 minute';
-- Esperado: 1

-- Assert: conversation owner_flow correto
SELECT owner_flow FROM conversations WHERE chatwoot_conversation_id = 'xxx';
-- Esperado dependendo do cenário do fixture
```

## Smoke matriz pré-prod

Antes de CHK-6 (autorização go-live), executar matriz completa:

| # | Fixture | Workflow alvo | Expected |
|---|---|---|---|
| 1 | whatsapp-text (lead novo) | MARIANA_Inbound_Chatwoot | Agent invocado, resposta postada via Chatwoot API |
| 2 | whatsapp-text (lead com owner_flow=human_daytime) | MARIANA_Inbound_Chatwoot | Bloqueado por gate owner_flow |
| 3 | whatsapp-text (conv com label ai_disabled) | MARIANA_Inbound_Chatwoot | Bloqueado por gate label override |
| 4 | whatsapp-text (lead com outgoing humana anterior) | MARIANA_Inbound_Chatwoot | Bloqueado por gate runtime |
| 5 | whatsapp-audio | MARIANA_Inbound_Chatwoot | Whisper transcreveu, Agent invocado, resposta texto+áudio TTS postada |
| 6 | instagram-dm | MARIANA_Inbound_Chatwoot | Mesmo fluxo, sem TTS |
| 7 | outgoing-marco | MARIANA_Inbound_Chatwoot | Check IA Match falha → flipa owner_flow human_daytime + label |
| 8 | outgoing-bot | MARIANA_Inbound_Chatwoot | Check IA Match bate → owner_flow inalterado |
| 9 | label-agendado | MARIANA_Inbound_Chatwoot | Side-effect (nenhuma resposta, mas registra evento) |
| 10 | form-submission | MARIANA_Inbound_Form | Contato + conv criados Chatwoot (idempotente), HSM boas_vindas enviado |
| 11 | (trigger manual) | MARIANA_Calendar_Booker | FreeBusy retorna 3 slots; create event funciona |
| 12 | (trigger manual) | MARIANA_TEST_Trampoline | Error capturado em events(infra_error) via Error_Logger |

## Helpers

- `MARIANA_TEST_Failing_Workflow` + `MARIANA_TEST_Trampoline` — fixtures pra validar Error_Logger
- Não ativar esses helpers em prod (deixar inactive)
