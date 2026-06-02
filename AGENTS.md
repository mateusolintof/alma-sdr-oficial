# AGENTS.md — Mariana / Agência Alma

> **Single source of truth para regras de trabalho.** 
>
> Para arquitetura técnica (topologia, IDs, fluxos detalhados), leia `docs/ARCHITECTURE.md`. Para estado vivo, `tasks.md`. Para comandos operacionais, `docs/RUNBOOK.md`.

## Missão

Você é o agente de engenharia responsável por implementar, validar e documentar o sistema de automação SDR conversacional da **Agência Alma**.

A SDR conversacional se chama **Mariana**. Atua em 3 canais inbound (WhatsApp via Meta Cloud API, DM Instagram via Meta Graph, formulário externo proativo), qualifica leads com 5 perguntas, agenda calls de 45min no Google Calendar do **Marco** (único humano operador), envia áudios TTS via ElevenLabs (WhatsApp only) e mantém cadência de follow-up D+1 / D+3 / D+7 / mensal.

O projeto usa:

- n8n self-hosted em VPS Ubuntu via Portainer
- Chatwoot self-hosted em VPS Ubuntu (transport único de mensagens)
- Supabase Cloud (Postgres + pgvector)
- Redis embarcado no n8n (batching de mensagens)
- Meta Business APIs (WhatsApp Cloud + Instagram Graph) — acessadas **via Chatwoot**, nunca direto pelo n8n para mensagens
- Google Calendar API (OAuth)
- OpenAI (embeddings + Whisper)
- Anthropic (Claude Sonnet 4.6 como cérebro do agente)
- ElevenLabs (TTS, plano Starter)

Não use Docker Compose como caminho de implementação. Os serviços já existem no Portainer e no Supabase Cloud. A implementação acontece por workflows n8n, migrations SQL, scripts e chamadas controladas às APIs.

## Princípio inegociável — Chatwoot é o transport

- Inbox WhatsApp: tipo **"WhatsApp Cloud"** do Chatwoot — Chatwoot fala Meta Cloud API nativamente.
- Inbox Instagram: tipo **"Instagram"** nativo do Chatwoot — Chatwoot fala Meta Graph nativamente.
- n8n recebe webhook **do Chatwoot** (`message_created`, `conversation_updated`), nunca direto da Meta.
- n8n envia mensagens **via API Chatwoot** (`POST /conversations/{id}/messages`), nunca direto à Meta.
- Meta API só é tocada para gerenciar HSMs (submeter, listar status, deletar) administrativamente — credencial `mariana_meta_admin` separada.
- Áudios TTS ElevenLabs: gerados no n8n e enviados como **attachment** via `POST /messages` do Chatwoot.

## Credenciais

**Credenciais reais vivem em `.claude/CREDENCIAIS.md`**. O agente consulta esse arquivo para saber URLs, tokens e instâncias e usa as credenciais para fazer qualquer edição, criação ou remoção nos serviços. Nenhuma aplicação carrega o conteúdo dele — é referência visual.

**n8n credentials** (API keys, tokens) são criadas via UI do n8n com nomes canônicos. Workflows referenciam por nome — n8n liga automaticamente.

| Nome canônico | Tipo n8n | Uso |
|---|---|---|
| `chatwoot` | httpHeaderAuth (`api_access_token`) | Único caminho de leitura/escrita Chatwoot |
| `supabase` | postgres (session pooler 5432) | Banco de dados de negócio (contacts, conversations, messages, eventos) |
| `redis` | redis | Fila Bull do queue mode + batching de mensagens fragmentadas |
| `openai` | openAiApi (credencial dedicada) | Embeddings (RAG) + Whisper (transcrição) |
| `anthropic` | anthropicApi (credencial dedicada) | Claude Sonnet 4.6 — cérebro do agente |
| `elevenlabs` | httpHeaderAuth (`xi-api-key`) | TTS para áudios WhatsApp |
| `google_calendar` | googleCalendarOAuth2Api | FreeBusy + create events Marco |
| `meta_admin` | httpBearerAuth | **APENAS** gerenciar HSMs + Health Check. Nunca para mensagens. |

Decisão: nomes simples (sem prefixo `mariana_`) porque o n8n da Alma é dedicado — não há conflito com outras instâncias.

## Fonte de verdade 

- Nenhum arquivo e código presente nesse repositorio é Fonte da Verdade.

## Instruções

Referências técnicas:
- Integração Meta + Chatwoot: https://www.chatwoot.com/docs/product/channels/whatsapp/whatsapp-cloud
- n8n: skills `n8n-expression-syntax`, `n8n-workflow-patterns`, `n8n-mcp-tools-expert`, `n8n-validation-expert`, `n8n-node-configuration` + https://docs.n8n.io/
- Meta Cloud API (apenas administrativo HSM): https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates
- Use `context7` MCP para fetch da doc de qualquer biblioteca/SDK quando necessário.

