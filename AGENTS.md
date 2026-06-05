# AGENTS.md — Mariana / Agência Alma

> **Single source of truth para regras de trabalho.** 
>
> Para o fluxo técnico ATUAL (topologia, nós, gates reais), leia `docs/ARQUITETURA-ATUAL.md`. Para o histórico de correções e pendências, `PLANO-CORRECAO-FLUXO.md`. Para comandos operacionais, `docs/RUNBOOK.md`.

## ⚡ Estado atual & handoff de sessão — COMECE POR AQUI

**Onde estamos (2026-06-03):** análise profunda + planejamento **concluídos**. Bugs de sintaxe/estrutura/idempotência **corrigidos e no ar** (ver `PLANO-CORRECAO-FLUXO.md`). A **refatoração** (Ondas 1–5 + auditoria do agente) está **registrada e NÃO iniciada**.

**Leia nesta ordem antes de agir:**
1. `docs/BACKLOG-IMPLEMENTACAO.md` — o que falta, pelas prioridades do dono.
2. `docs/TASKS-REFATORACAO.md` — tarefas executáveis (Ondas 1–5 → depois P0).
3. `docs/ANALISE-GAPS-JORNADA.md` — diagnóstico (jornadas A–F) + confronto com o ASX.
4. `docs/ARQUITETURA-ATUAL.md` — retrato do fluxo vivo.

**Prioridades do dono (NÃO inverter):** (1) qualidade do agente conversacional → (2) correção estrutural → (3) observabilidade → (4) garantias de fluxo → (5) **segurança é secundária**. O dono manda; segurança não é o centro.

**Direção arquitetural decidida:** gating da IA por **TEAM** do Chatwoot (Mariana = team `6`; transferiu de team → IA desliga). É a maior refatoração (Onda 1). Aposentar `Check IA Match` e enxugar `Route by Event`.

## 🎯 Propósito & visão macro do fluxo — O NORTE (leia e internalize antes de propor qualquer coisa)

> Esse entendimento é o critério de qualidade. Não é um robô de automação genérico — é um produto conversacional. Toda decisão técnica serve a isto:

- **O que o fluxo é:** a Mariana é uma **SDR conversacional HUMANIZADA** da **Agência Alma** (agência digital full-service: conteúdo/social, tráfego pago, tecnologia/IA/automação comercial, social commerce — atende **qualquer nicho**, não uma vertical fechada), não um robô de roteiro. Qualifica leads inbound **pelo fit** (quer crescer, tem orçamento/estrutura — não pelo segmento) e agenda a call de 45min com o **Marco** (o **closer** da Alma, que conduz a call e fecha); mantém follow-up. **A régua é qualidade:** ela se adapta às nuances e aos diferentes caminhos de uma conversa humana real, age com **confiança demonstrando conhecimento de marketing/estratégia**, e atende de forma **personalizada ao contexto do lead**. Um agente que segue roteiro fixo, inventa contexto do lead ou soa robótico está ERRADO, mesmo que o código "funcione".

- **`lead_facts` (perfil do lead) — propósito:** memória estruturada e persistente do lead, com **dois consumidores**: (1) **o agente**, pra personalizar/adaptar a conversa; (2) **o Marco**, via **custom attributes do Chatwoot** (ficha do lead). É o equivalente ao bloco `<context>` da ASX — mas a Mariana **constrói conversando** (extrator determinístico a cada turno), porque o lead do WhatsApp não chega com formulário/CNPJ pra enriquecer como na ASX.

- **Filosofia de arquitetura (decidida):** o **FLUXO constrói o contexto deterministicamente** (extrai cada turno → grava no banco → injeta no agente = *push*); o **CONHECIMENTO da Alma (RAG) é *pull*** (o agente busca via tool `buscar_conhecimento` só quando a conversa precisa); o **PROMPT é o diferencial** — é ele que ensina o agente a USAR a informação (adaptar, nunca recitar "vi que você tem…", distinguir confirmado de inferido). Princípio: **"o agente conversa, o fluxo registra"** (fonte única de escrita = o fluxo, não tools que o agente precisa lembrar de chamar). Memória curta = chat buffer (25 msgs, escopo por conversa: `mariana_{conversation_id}`); memória longa = `lead_facts` (escopo por contato).

- **Estado / gate da IA = POSSE da conversa = TEAM do Chatwoot**, lido **fresco a cada mensagem** do payload `body.conversation.meta.team.id`. Team **6** = Mariana atua; **7** (atendimento Marco) / **8** (acompanhamento) = IA desliga. NÃO é flag travada (`owner_flow`). É o jeito ASX: estado = posse, recalculado on-read. (O `owner_flow` é legado e hoje praticamente vestigial — não gateia mais nada.)

- **ASX é a referência** de lógica de team/banco/estado (padrão-ouro). MAS difere no transporte (Mariana = Chatwoot; ASX = Evolution) e a Mariana tem features que a ASX **não tem** (Google Calendar, cadência de follow-up, HSM/janela 24h, opt-out LGPD).

- **Qualidade > simplicidade > tudo.** Simplificar é bom **quando não perde qualidade** (menos estado = menos lugar pra quebrar). Pensar sempre pela **perspectiva macro** (o que precisa acontecer na vida real do negócio), não só "o nó está sintaticamente certo".

## Missão

Você é o agente de engenharia responsável por implementar, validar e documentar o sistema de automação SDR conversacional da **Agência Alma**.

A SDR conversacional se chama **Mariana**. Atua em 3 canais inbound (WhatsApp via Meta Cloud API, DM Instagram via Meta Graph, formulário externo proativo), qualifica leads de forma consultiva (sem roteiro fixo de "5 perguntas"), agenda calls de 45min no Google Calendar do **Marco** (o **closer** que conduz/fecha a call; a Mariana trabalha para a **Agência Alma**, Marco não é "dono" dela), envia áudios TTS via ElevenLabs (WhatsApp only) e mantém cadência de follow-up D+1 / D+3 / D+7 / mensal.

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
- Os **workflows ao vivo no n8n** são a fonte de verdade do fluxo, **não** os `n8n/workflows/*.sdk.ts` (stale/divergentes). Ler estado real via `mcp__n8n-mcp__get_workflow_details` ou API REST n8n.

## n8n — gotchas de edição (aprendidos)

- **🧠 RACIOCÍNIO OBRIGATÓRIO — de qual nó vem cada variável de input?** Antes de aceitar um nó como correto, rastreie a ORIGEM de cada variável que ele consome e confira se faz sentido na lógica/objetivo. IA (incl. você) tende a NÃO raciocinar isso e deixa data-flow incoerente. Exemplo real: o `Mariana SDR Agent` lia `{{ $('On Agent Call')...message_text }}`, mas quem o alimentava (conexão main) era o `Prep Agent Input` — ou seja, o agente **pulava o próprio nó alimentador**, que ficava morto. Regra: **um nó deve consumir, em geral, a saída do nó que o alimenta** (`$json`) — se ele "pula pra trás" via `$('OutroNó')`, questione se o nó do meio existe à toa ou se a fiação está errada. Verifique `$json` vs `$('Nó')` em TODA expressão de input.
- **n8n-mcp rejeita credencial `httpHeaderAuth`** ("does not accept credential"). Workaround: adicionar o nó sem credencial via MCP, depois anexar via API REST (`PUT /api/v1/workflows/{id}`, header `X-N8N-API-KEY`, body só `{name,nodes,connections,settings}`).
- **PUT da API n8n: filtrar `settings`** para `{executionOrder, errorWorkflow, timezone, save*, executionTimeout}` — extras (ex: `availableInMCP`) dão HTTP 400.
- **Auto-assign de credencial só funciona com 1 credencial do tipo** (postgres/openai/anthropic/redis/google ok). `httpHeaderAuth` tem 2 (chatwoot+elevenlabs) → anexar manual via API REST.
- **`setNodeParameter` no path `/calendar` de nó googleCalendar APAGA `resource`/`operation`** — editar googleCalendar via API REST e re-verificar.
- **Escrita em prod (Supabase INSERT, criar label Chatwoot, ATIVAR workflow) é bloqueada pelo classificador mesmo com bypassPermissions**; leitura é liberada. Ativar workflow = aprovação humana.
- **`conversations.id` é uuid (interno); `chatwoot_conversation_id` é text.** Tools/Supabase usam o uuid; API Chatwoot usa o chatwoot id — não confundir.
- **HMAC foi REMOVIDO (Chatwoot não assina webhooks). NÃO re-adicionar.** O nó é "Parse Webhook" (só sanity de `account_id`).
- **Postgres `queryReplacement` SEMPRE em forma array** `={{ [a, b, c] }}` → vira `$1,$2,$3`. A forma `={{a}},{{b}}` resolve pra string e o n8n faz `split(',')` — **qualquer valor com vírgula** (texto livre, `response_text`, `JSON.stringify(...)`, vetor de embedding) **desalinha/estoura o bind**. (Confirmado na doc oficial n8n; foi a causa-raiz do RAG e dos INSERTs nunca rodarem.)
- **Nó com saída condicional (Postgres 0 linhas, IF) ANTES de um LangChain Agent multiplica/zera o agente** (roda 1×/item). Garanta exatamente 1 item: `alwaysOutputData` + nó Code run-once que retorna `[{json:...}]`. Contexto lateral (RAG, facts) deve ser lido por expressão `$('Nó').all()`, NÃO ficar na linha principal do agente.
- **Postgres que retorna 0 linhas PARA o fluxo** (os nós seguintes não rodam). É bug quando você quer continuar (ex: lead novo no Inbound → `alwaysOutputData`) e feature quando quer parar (ex: dedup). Mesmo mecanismo, contexto oposto — sempre decida qual dos dois é o caso.
- **Webhook = `responseMode: onReceived`** (200 instantâneo, igual ASX), NÃO `responseNode`/`lastNode`. Chatwoot é at-least-once: resposta lenta → timeout → reenvio → webhook duplicado. Não precisa de node "Ack 200" a menos que vá responder condicionalmente (ex: 401).
- **Idempotência de webhook = two-phase claim na `messages.metadata` (jsonb), sem DDL:** `claimed_at` no INSERT; `ON CONFLICT` re-claima só se `processed_at IS NULL` e `claimed_at > 90s`; `Mark Processed` grava `processed_at` no fim. Distingue duplicado (skip) de retry-após-falha (reprocessa). Valide SQL novo com transação `BEGIN; ... ROLLBACK;`.
- IDs de workflows e credenciais n8n vivem em `.claude/CREDENCIAIS.md`.

## Instruções

Referências técnicas:
- Integração Meta + Chatwoot: https://www.chatwoot.com/docs/product/channels/whatsapp/whatsapp-cloud
- n8n: skills `n8n-expression-syntax`, `n8n-workflow-patterns`, `n8n-mcp-tools-expert`, `n8n-validation-expert`, `n8n-node-configuration` + https://docs.n8n.io/
- Meta Cloud API (apenas administrativo HSM): https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates
- Use `context7` MCP para fetch da doc de qualquer biblioteca/SDK quando necessário.

