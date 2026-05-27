# n8n/workflows/

Workflows do n8n no formato `.sdk.ts` (TypeScript via n8n Workflow SDK) + export `.json` gerado pós-deploy.

Fonte de verdade: `.sdk.ts`. `.json` é regenerado quando o workflow é publicado/atualizado via MCP `n8n-mcp`.

## Workflows planejados (Fase 6-8)

(Nenhum implementado no dia 0 — aguardando CHK-1 até CHK-4 antes de criar)

### Always-on (Fase 6)
- `MARIANA_Error_Logger.sdk.ts` — errorTrigger, INSERT events('infra_error')
- `MARIANA_Health_Check.sdk.ts` — schedule */10, ping 7 serviços + snapshot SQL
- `MARIANA_TEST_Failing_Workflow.sdk.ts` — fixture
- `MARIANA_TEST_Trampoline.sdk.ts` — fixture

### Callables (Fase 7)
- `MARIANA_Tool_Chatwoot_Sync.sdk.ts` — labels/attrs/note/assignment
- `MARIANA_Agent.sdk.ts` — Claude Sonnet 4.6 + RAG + 7 tools
- `MARIANA_Calendar_Booker.sdk.ts` — FreeBusy + create event

### Receptores (Fase 8)
- `MARIANA_Inbound_Form.sdk.ts` — webhook form
- `MARIANA_Inbound_Chatwoot.sdk.ts` — webhook único de mensagens

### Schedule (Fase 8)
- `MARIANA_Followup_Scheduler.sdk.ts` — cron */15

## Convenções

- Underscore em nomes técnicos (não hífen)
- Prefixo `MARIANA_` para todos
- Sufixo `_TEST_` para helpers (sempre desativados em prod)
- Toda workflow tem `errorWorkflow: '<MARIANA_Error_Logger_ID>'` no settings do PUT
- Credenciais referenciadas por nome (ver `AGENTS.md` → Credenciais)
- Sem `$env.X` e sem `$vars.X` — PROIBIDO

## Padrões aplicados (lições Igor)

Ver `docs/referencias/lessons-from-igor.md`. Resumo:
- Pattern callable: `Validate → Logic → Success Response`
- Redis batching: Push → Wait 3s → Get → Parse → Last → Delete
- SQL sempre parametrizado via `queryReplacement`
- `respondToWebhook` ack rápido em receivers
- INSERT events em todo ponto crítico (handoff, qualified, opt_out, scheduled, infra_error)
