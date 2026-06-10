# AGENTS.md — Mariana / Agência Alma

> **Single source of truth para regras de trabalho.**
>
> **Mapa de verdades — NÃO confundir:**
> - **`Logica-fluxo.md` = a verdade da LÓGICA** — o que o sistema DEVE fazer e **por quê**. Se o fluxo divergir, **o FLUXO está errado** (corrija o fluxo, NUNCA o doc pra espelhar fluxo quebrado).
> - **Os workflows vivos no n8n = o ESTADO ATUAL** — o que está montado hoje (leia via `mcp__n8n-mcp__get_workflow_details` / API REST). Pode estar errado vs a lógica.
> - **`PONTOS-DE-ATENCAO.md` = as divergências** fluxo vivo × lógica (gaps a corrigir).
> - **`TECNICO.md` = referência técnica** (IDs, nós, schema, gotchas) — implementação, não lógica.
> - **`docs/contracts/*.md` = as REGRAS de montagem** (normalização do payload, identidade de IDs, forma dos callables, máquina de team) — a régua que TODO workflow obedece, pra sessões não divergirem. Leia antes de montar/editar nó.
>
> Este arquivo (CLAUDE.md/AGENTS.md) é só **regra de trabalho durável** — não estado de sessão.

## 🎯 O NORTE (leia o `Logica-fluxo.md` ANTES de propor qualquer coisa)

> A lógica, a visão e o **porquê** do produto (o que a Mariana é, as memórias, estado=posse=team, a filosofia "agente conversa / fluxo injeta") vivem no **`Logica-fluxo.md`** — internalize antes de mexer. Aqui ficam só as **regras de trabalho** que guiam COMO mexer.

- **Qualidade > simplicidade > tudo.** Simplificar é bom **quando não perde qualidade** (menos estado = menos lugar pra quebrar). Pensar pela **perspectiva macro** (o que precisa acontecer na vida real do negócio), não só "o nó está sintaticamente certo".
- **Prioridades do dono (não inverter):** qualidade do agente conversacional > correção estrutural > observabilidade > garantias de fluxo > **segurança (secundária)**. Custo não é eixo — mirar profundidade/solução completa.
- **ASX** é a referência de lógica de team/estado (padrão-ouro); difere no transporte (Mariana = Chatwoot; ASX = Evolution).
- **Não re-introduzir flags de estado** — estado = posse = team, recalculado on-read. O `owner_flow` foi removido (2026-06-06); não voltar.

## Como entender o fluxo (ANTES de mexer em qualquer nó)

> É o critério nº1 de qualidade de uma sessão. Internalizar antes de propor/editar qualquer coisa.

- Os ~13 workflows são **UMA lógica de negócio única, em harmonia** — múltiplos WFs, um só fluxo. Um WF **escreve estado que outro lê** (handoff move o team → o gate lê; Calendar move o team → o Followup gateia; o agente grava `lead_facts` via `salvar_info` → o turno seguinte injeta). **Mexeu num estado/campo compartilhado? Audite TODOS os WFs que o tocam** — não só o que você editou (checar divergência Chatwoot vs banco).
- **Nunca conserte olhando 1 nó isolado.** Rastreie: de qual nó vem cada input? quem alimenta este nó? o que o output dele impacta, e em qual nó? (= o "RACIOCÍNIO OBRIGATÓRIO" nos gotchas).
- Pense em **blocos funcionais + máquinas de estado** (posse = team; status do lead; cadência de follow-up) atrelados à **lógica de NEGÓCIO real** — não só "o nó está sintaticamente certo".

## Missão

Você é o agente de engenharia do SDR conversacional da **Agência Alma** (a Mariana) — implementa, valida e documenta via **workflows n8n, migrations SQL, scripts e chamadas de API**. O que o sistema É e a lógica/porquê → **`Logica-fluxo.md`**.

**Stack:** n8n self-hosted (Portainer) · Chatwoot self-hosted (**transport único** de mensagens) · Supabase Cloud (Postgres+pgvector) · Redis (batching) · Meta WhatsApp/Instagram **via Chatwoot** · Google Calendar · OpenAI (gpt-5.4-mini = cérebro + Whisper + embeddings) · Anthropic (Claude Sonnet 4.6 = síntese do dossiê, **não** é o cérebro).

**Não use Docker Compose** — os serviços já existem no Portainer/Supabase. A implementação é por workflows/migrations/scripts/APIs.

## Princípio inegociável — Chatwoot é o transport

- Inbox WhatsApp: tipo **"WhatsApp Cloud"** do Chatwoot — Chatwoot fala Meta Cloud API nativamente.
- Inbox Instagram: tipo **"Instagram"** nativo do Chatwoot — Chatwoot fala Meta Graph nativamente.
- n8n recebe webhook **do Chatwoot** — subscrição MÍNIMA: só `message_created` + `conversation_updated` (nada de typing/recibos), nunca direto da Meta.
- n8n envia mensagens **via API Chatwoot** (`POST /conversations/{id}/messages`), nunca direto à Meta.
- Meta API só é tocada para gerenciar HSMs (submeter, listar status, deletar) administrativamente — credencial `meta_admin` separada.
- (TTS ElevenLabs de áudio de saída foi **removido do fluxo** — não usar. Áudio de ENTRADA do lead é transcrito via Whisper/OpenAI.)

## Credenciais

- **Valores reais** (URLs, tokens, IDs de workflow e de credencial) → `.claude/CREDENCIAIS.md`.
- **Nomes canônicos das credenciais n8n e p/ que serve cada uma** → `TECNICO.md`.
- n8n liga a credencial por **nome**; workflows referenciam por nome (auto-assign só com 1 credencial do tipo — ver gotchas).

## Fonte de verdade

- **Lógica/intenção** (o que DEVE existir) → `Logica-fluxo.md`. **Estado atual** (o que está montado) → os workflows vivos no n8n (`mcp__n8n-mcp__get_workflow_details` / API REST). **Divergência entre os dois = o fluxo está errado** → registrar em `PONTOS-DE-ATENCAO.md`.
- As **regras de montagem** (normalização, identidade, contrato de callables, máquina de team) → `docs/contracts/`. **Snapshot versionado dos workflows → `workflows/`** (ground-truth diffável; ver `workflows/README.md`). **Regra:** todo PUT no n8n → **re-exportar + commitar `workflows/` no mesmo commit** — o changelog em prosa registra intenção, o `workflows/` registra o que de fato mudou (pro dono iterar/reverter).

## n8n — gotchas de edição (aprendidos)

- **🧠 RACIOCÍNIO OBRIGATÓRIO — de qual nó vem cada variável de input?** Antes de aceitar um nó como correto, rastreie a ORIGEM de cada variável que ele consome e confira se faz sentido na lógica/objetivo. IA (incl. você) tende a NÃO raciocinar isso e deixa data-flow incoerente. Exemplo real: o `Mariana SDR Agent` lia `{{ $('On Agent Call')...message_text }}`, mas quem o alimentava (conexão main) era o `Prep Agent Input` — ou seja, o agente **pulava o próprio nó alimentador**, que ficava morto. Regra: **um nó deve consumir, em geral, a saída do nó que o alimenta** (`$json`) — se ele "pula pra trás" via `$('OutroNó')`, questione se o nó do meio existe à toa ou se a fiação está errada. Verifique `$json` vs `$('Nó')` em TODA expressão de input.
- **n8n-mcp rejeita credencial `httpHeaderAuth`** ("does not accept credential"). Workaround: adicionar o nó sem credencial via MCP, depois anexar via API REST (`PUT /api/v1/workflows/{id}`, header `X-N8N-API-KEY`, body só `{name,nodes,connections,settings}`).
- **PUT da API n8n: filtrar `settings`** para `{executionOrder, errorWorkflow, timezone, save*, executionTimeout}` — extras (ex: `availableInMCP`) dão HTTP 400.
- **Auto-assign de credencial só funciona com 1 credencial do tipo** (postgres/openai/anthropic/redis/google ok). `httpHeaderAuth` tem VÁRIOS (chatwoot, apify, jina, firecrawl…) → anexar manual via API REST (PUT). Mesma coisa pra `googlePalmApi` se houver mais de um.
- **`setNodeParameter` no path `/calendar` de nó googleCalendar APAGA `resource`/`operation`** — editar googleCalendar via API REST e re-verificar.
- **Escreva/execute tudo que for possível com as credenciais disponíveis** (Supabase, n8n REST, Chatwoot, etc.) — **não há proibição de escrita em prod**. **Mas RELATE ao dono o que vai fazer ANTES, pra ele aprovar.** Ações destrutivas/irreversíveis (DDL `DROP`, deletar dados, ativar workflow) só com OK explícito.
- **`conversations.id` é uuid (interno); `chatwoot_conversation_id` é text.** Tools/Supabase usam o uuid; API Chatwoot usa o chatwoot id — não confundir.
- **HMAC foi REMOVIDO. NÃO re-adicionar verificação.** (O webhook do Chatwoot até tem um `secret`, mas o fluxo NÃO valida assinatura — at-least-once + idempotência cuidam de duplicado.) O nó é "Normalize Event" (parseia o payload cru 1×, sanity de `account_id`, echo-drop de saída; ver `docs/contracts/normalizacao.md`).
- **Postgres `queryReplacement` SEMPRE em forma array** `={{ [a, b, c] }}` → vira `$1,$2,$3`. A forma `={{a}},{{b}}` resolve pra string e o n8n faz `split(',')` — **qualquer valor com vírgula** (texto livre, `response_text`, `JSON.stringify(...)`, vetor de embedding) **desalinha/estoura o bind**. (Confirmado na doc oficial n8n; foi a causa-raiz do RAG e dos INSERTs nunca rodarem.)
- **Nó com saída condicional (Postgres 0 linhas, IF) ANTES de um LangChain Agent multiplica/zera o agente** (roda 1×/item). Garanta exatamente 1 item: `alwaysOutputData` + nó Code run-once que retorna `[{json:...}]`. Contexto lateral (RAG, facts) deve ser lido por expressão `$('Nó').all()`, NÃO ficar na linha principal do agente.
- **Postgres que retorna 0 linhas PARA o fluxo** (os nós seguintes não rodam). É bug quando você quer continuar (ex: lead novo no Inbound → `alwaysOutputData`) e feature quando quer parar (ex: dedup). Mesmo mecanismo, contexto oposto — sempre decida qual dos dois é o caso.
- **Webhook = `responseMode: onReceived`** (200 instantâneo, igual ASX), NÃO `responseNode`/`lastNode`. Chatwoot é at-least-once: resposta lenta → timeout → reenvio → webhook duplicado. Não precisa de node "Ack 200" a menos que vá responder condicionalmente (ex: 401).
- **Idempotência de webhook = two-phase claim na `messages.metadata` (jsonb), sem DDL:** `claimed_at` no INSERT; `ON CONFLICT` re-claima só se `processed_at IS NULL` e `claimed_at > 90s`; `Mark Processed` grava `processed_at` no fim. Distingue duplicado (skip) de retry-após-falha (reprocessa). Valide SQL novo com transação `BEGIN; ... ROLLBACK;`.
- IDs de workflows e credenciais n8n vivem em `.claude/CREDENCIAIS.md`.
- **`CLAUDE.md` é symlink → `AGENTS.md`** — edite o `AGENTS.md`; Edit direto no `CLAUDE.md` falha ("Refusing to write through symlink").
- **Inspecionar workflow**: `GET /api/v1/workflows/{id}` (API REST n8n) + filtrar com `python3`/`jq`. Buscar SEMPRE fresco com nome de arquivo ÚNICO — snapshots stale em `/tmp` enganam verificadores (laudo falso). Ver [[n8n-verificacao-fetch-fresh]].
- **`get_workflow_details` (MCP) estoura o limite de tokens em workflow grande** (Inbound, Followup) → puxar via `GET /api/v1/workflows/{id}` + `jq`/python.

## Instruções

Referências técnicas:
- Integração Meta + Chatwoot: https://www.chatwoot.com/docs/product/channels/whatsapp/whatsapp-cloud
- n8n: skills `n8n-expression-syntax`, `n8n-workflow-patterns`, `n8n-mcp-tools-expert`, `n8n-validation-expert`, `n8n-node-configuration` + https://docs.n8n.io/
- Meta Cloud API (apenas administrativo HSM): https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates
- Use `context7` MCP para fetch da doc de qualquer biblioteca/SDK quando necessário.

