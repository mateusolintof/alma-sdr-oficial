# AGENTS.md — Mariana / Agência Alma

> **Single source of truth para regras de trabalho.**
>
> O **fluxo técnico real (topologia, nós, gates) = os workflows VIVOS no n8n** (fonte da verdade do fluxo) — leia via `mcp__n8n-mcp__get_workflow_details` / API REST n8n. O **`LOGICA-FLUXO.md` explica a arquitetura e a lógica de negócio** (auditado contra o estado real; se divergir do n8n, o n8n vence). Este arquivo (CLAUDE.md/AGENTS.md) é só **regra de trabalho durável** — não estado de sessão.

## 🎯 Propósito & visão macro do fluxo — O NORTE (leia e internalize antes de propor qualquer coisa)

> Esse entendimento é o critério de qualidade. Não é um robô de automação genérico — é um produto conversacional. Toda decisão técnica serve a isto:

- **O que o fluxo é:** a Mariana é uma **SDR conversacional HUMANIZADA** da **Agência Alma** (agência digital full-service: conteúdo/social, tráfego pago, tecnologia/IA/automação comercial, social commerce — atende **qualquer nicho**, não uma vertical fechada), não um robô de roteiro. Qualifica leads inbound **pelo fit** (quer crescer, tem orçamento/estrutura — não pelo segmento) e agenda a call de 45min com o **Marco** (o **closer** da Alma, que conduz a call e fecha); mantém follow-up. **A régua é qualidade:** ela se adapta às nuances e aos diferentes caminhos de uma conversa humana real, age com **confiança demonstrando conhecimento de marketing/estratégia**, e atende de forma **personalizada ao contexto do lead**. Um agente que segue roteiro fixo, inventa contexto do lead ou soa robótico está ERRADO, mesmo que o código "funcione".

- **Duas memórias longas DISTINTAS (não confundir):**
  - **`lead_facts` = DADOS do lead** (key-value: negócio, objetivo, dor, faturamento, decisor, instagram, cidade…), construídos pelo **extrator determinístico a cada turno**. Dois consumidores: (1) o agente (personalizar) e (2) o Marco (via **custom attributes do Chatwoot**). Responde *"quais são os dados do lead"*.
  - **`summary` = contexto do negócio que a MARIANA (agente) lê** (posicionamento, gaps, ganchos), produzido pelo **enriquecimento** (Pesquisador: Instagram + site + visão), **disparado pelo fluxo** quando o lead informa o @Instagram. Responde *"quem é esse negócio e como a Alma ajuda"*. **Não** é recap de conversa. → **distinto de `enriquecimento.dossier`**: o `dossier` é o briefing mais rico voltado ao **Marco** (card do contato); o `summary` é o recorte enxuto que o agente usa na conversa. (Os dois saem do mesmo enriquecimento, moldados pra leitores diferentes.)

- **Filosofia de arquitetura:** o **FLUXO constrói o contexto deterministicamente** (extrai cada turno → grava no banco → injeta no agente = *push*); o **CONHECIMENTO da Alma (RAG) é *pull*** (o agente busca via tool `buscar_conhecimento` só quando a conversa precisa); o **PROMPT é o diferencial** — é ele que ensina o agente a USAR a informação (adaptar, nunca recitar "vi que você tem…", distinguir confirmado de inferido). **"O agente conversa, o fluxo registra" é HEURÍSTICA, NÃO regra rígida** — decidir caso a caso pelo que serve ao produto: gatilho determinístico → fluxo (`enrich` ao captar o @, `summary` do Pesquisador, qualificação por estado); julgamento de conversa → agente (`schedule_followup`). Memória de sessão = chat buffer (25 msgs, escopo por conversa: `mariana_{conversation_id}`); memória longa = `lead_facts` (dados) + `summary` (contexto do negócio), escopo por contato.

- **Estado / gate da IA = POSSE da conversa = TEAM do Chatwoot**, lido **fresco a cada mensagem** do payload `body.conversation.meta.team.id`. Team **6** = Mariana atua; **7** (atendimento Marco) / **8** (acompanhamento) / **9** (Desqualificados) = IA desliga. NÃO é flag travada (`owner_flow`). É o jeito ASX: estado = posse, recalculado on-read. (O `owner_flow` foi **totalmente removido em 2026-06-06** — dos workflows E do banco: coluna `conversations.owner_flow` + enum + função `is_lead_novo` dropados, `health_snapshot()` ajustada. Não existe mais.)

- **ASX é a referência** de lógica de team/banco/estado (padrão-ouro). MAS difere no transporte (Mariana = Chatwoot; ASX = Evolution) e a Mariana tem features que a ASX **não tem** (Google Calendar, cadência de follow-up, HSM/janela 24h, opt-out LGPD).

- **Qualidade > simplicidade > tudo.** Simplificar é bom **quando não perde qualidade** (menos estado = menos lugar pra quebrar). Pensar sempre pela **perspectiva macro** (o que precisa acontecer na vida real do negócio), não só "o nó está sintaticamente certo".

- **Prioridades do dono (não inverter):** qualidade do agente conversacional > correção estrutural > observabilidade > garantias de fluxo > **segurança (secundária)**. Custo não é eixo de decisão — mirar profundidade/solução completa.

## Como entender o fluxo (ANTES de mexer em qualquer nó)

> É o critério nº1 de qualidade de uma sessão. Internalizar antes de propor/editar qualquer coisa.

- Os ~10 workflows são **UMA lógica de negócio única, em harmonia** — múltiplos WFs, um só fluxo. Um WF **escreve estado que outro lê** (handoff grava `current_team_id` → gate lê; Calendar move o team → Followup gateia; extrator grava `lead_facts` → agente injeta). **Mexeu num estado/campo compartilhado? Audite TODOS os WFs que o tocam** — não só o que você editou (checar divergência Chatwoot vs banco).
- **Nunca conserte olhando 1 nó isolado.** Rastreie: de qual nó vem cada input? quem alimenta este nó? o que o output dele impacta, e em qual nó? (= o "RACIOCÍNIO OBRIGATÓRIO" nos gotchas).
- Pense em **blocos funcionais + máquinas de estado** (posse = team; status do lead; cadência de follow-up) atrelados à **lógica de NEGÓCIO real** — não só "o nó está sintaticamente certo".

## Missão

Você é o agente de engenharia responsável por implementar, validar e documentar o sistema de automação SDR conversacional da **Agência Alma**.

A SDR conversacional se chama **Mariana**. Atua em 3 canais inbound (WhatsApp via Meta Cloud API, DM Instagram via Meta Graph, formulário externo proativo), qualifica leads de forma consultiva (sem roteiro fixo de "5 perguntas"), agenda calls de 45min no Google Calendar do **Marco** (o **closer** que conduz/fecha a call; a Mariana trabalha para a **Agência Alma**, Marco não é "dono" dela) e mantém cadência de follow-up D+1 / D+3 / D+7 / mensal.

O projeto usa:

- n8n self-hosted em VPS Ubuntu via Portainer
- Chatwoot self-hosted em VPS Ubuntu (transport único de mensagens)
- Supabase Cloud (Postgres + pgvector)
- Redis embarcado no n8n (batching de mensagens)
- Meta Business APIs (WhatsApp Cloud + Instagram Graph) — acessadas **via Chatwoot**, nunca direto pelo n8n para mensagens
- Google Calendar API (OAuth)
- OpenAI (**gpt-5.4-mini = cérebro do agente** + embeddings RAG + Whisper de transcrição)
- Anthropic (Claude Sonnet 4.6 — **síntese do dossiê no Pesquisador**, NÃO é o cérebro)

Não use Docker Compose como caminho de implementação. Os serviços já existem no Portainer e no Supabase Cloud. A implementação acontece por workflows n8n, migrations SQL, scripts e chamadas controladas às APIs.

## Princípio inegociável — Chatwoot é o transport

- Inbox WhatsApp: tipo **"WhatsApp Cloud"** do Chatwoot — Chatwoot fala Meta Cloud API nativamente.
- Inbox Instagram: tipo **"Instagram"** nativo do Chatwoot — Chatwoot fala Meta Graph nativamente.
- n8n recebe webhook **do Chatwoot** (`message_created`, `conversation_updated`, `conversation_created`), nunca direto da Meta.
- n8n envia mensagens **via API Chatwoot** (`POST /conversations/{id}/messages`), nunca direto à Meta.
- Meta API só é tocada para gerenciar HSMs (submeter, listar status, deletar) administrativamente — credencial `meta_admin` separada.
- (TTS ElevenLabs de áudio de saída foi **removido do fluxo** — não usar. Áudio de ENTRADA do lead é transcrito via Whisper/OpenAI.)

## Credenciais

**Credenciais reais vivem em `.claude/CREDENCIAIS.md`**. O agente consulta esse arquivo para saber URLs, tokens e instâncias e usa as credenciais para fazer qualquer edição, criação ou remoção nos serviços. Nenhuma aplicação carrega o conteúdo dele — é referência visual.

**n8n credentials** (API keys, tokens) são criadas via UI do n8n com nomes canônicos. Workflows referenciam por nome — n8n liga automaticamente.

| Nome canônico | Tipo n8n | Uso |
|---|---|---|
| `chatwoot` | httpHeaderAuth (`api_access_token`) | Único caminho de leitura/escrita Chatwoot |
| `supabase` | postgres (session pooler 5432) | Banco de dados de negócio (contacts, conversations, messages, eventos) |
| `redis` | redis | Fila Bull do queue mode + batching de mensagens fragmentadas |
| `openai` | openAiApi (credencial dedicada) | **Cérebro do agente (gpt-5.4-mini)** + Embeddings (RAG) + Whisper (transcrição) |
| `anthropic` | anthropicApi (credencial dedicada) | Claude Sonnet 4.6 — **síntese do dossiê no Pesquisador** (não é o cérebro) |
| `google_calendar` | googleCalendarOAuth2Api | FreeBusy + create events Marco |
| `meta_admin` | httpBearerAuth | **APENAS** gerenciar HSMs + Health Check. Nunca para mensagens. |

Decisão: nomes simples (sem prefixo `mariana_`) porque o n8n da Alma é dedicado — não há conflito com outras instâncias.

**Enriquecimento (Pesquisador):** creds adicionais `apify` (httpHeaderAuth), `google_gemini` (googlePalmApi), `jina` / `firecrawl` (httpHeaderAuth), `browserless` (httpQueryAuth) — ids em `.claude/CREDENCIAIS.md`.

## Fonte de verdade 

- Nenhum arquivo e código presente nesse repositorio é Fonte da Verdade.
- Os **workflows ao vivo no n8n** são a fonte de verdade do fluxo, **não** os `n8n/workflows/*.sdk.ts` (stale/divergentes). Ler estado real via `mcp__n8n-mcp__get_workflow_details` ou API REST n8n.

## n8n — gotchas de edição (aprendidos)

- **🧠 RACIOCÍNIO OBRIGATÓRIO — de qual nó vem cada variável de input?** Antes de aceitar um nó como correto, rastreie a ORIGEM de cada variável que ele consome e confira se faz sentido na lógica/objetivo. IA (incl. você) tende a NÃO raciocinar isso e deixa data-flow incoerente. Exemplo real: o `Mariana SDR Agent` lia `{{ $('On Agent Call')...message_text }}`, mas quem o alimentava (conexão main) era o `Prep Agent Input` — ou seja, o agente **pulava o próprio nó alimentador**, que ficava morto. Regra: **um nó deve consumir, em geral, a saída do nó que o alimenta** (`$json`) — se ele "pula pra trás" via `$('OutroNó')`, questione se o nó do meio existe à toa ou se a fiação está errada. Verifique `$json` vs `$('Nó')` em TODA expressão de input.
- **n8n-mcp rejeita credencial `httpHeaderAuth`** ("does not accept credential"). Workaround: adicionar o nó sem credencial via MCP, depois anexar via API REST (`PUT /api/v1/workflows/{id}`, header `X-N8N-API-KEY`, body só `{name,nodes,connections,settings}`).
- **PUT da API n8n: filtrar `settings`** para `{executionOrder, errorWorkflow, timezone, save*, executionTimeout}` — extras (ex: `availableInMCP`) dão HTTP 400.
- **Auto-assign de credencial só funciona com 1 credencial do tipo** (postgres/openai/anthropic/redis/google ok). `httpHeaderAuth` tem VÁRIOS (chatwoot, apify, jina, firecrawl…) → anexar manual via API REST (PUT). Mesma coisa pra `googlePalmApi` se houver mais de um.
- **`setNodeParameter` no path `/calendar` de nó googleCalendar APAGA `resource`/`operation`** — editar googleCalendar via API REST e re-verificar.
- **Escreva/execute tudo que for possível com as credenciais disponíveis** (Supabase, n8n REST, Chatwoot, etc.) — **não há proibição de escrita em prod**. **Mas RELATE ao dono o que vai fazer ANTES, pra ele aprovar.** Ações destrutivas/irreversíveis (DDL `DROP`, deletar dados, ativar workflow) só com OK explícito.
- **`conversations.id` é uuid (interno); `chatwoot_conversation_id` é text.** Tools/Supabase usam o uuid; API Chatwoot usa o chatwoot id — não confundir.
- **HMAC foi REMOVIDO. NÃO re-adicionar verificação.** (O webhook do Chatwoot até tem um `secret`, mas o fluxo NÃO valida assinatura — at-least-once + idempotência cuidam de duplicado.) O nó é "Parse Webhook" (só sanity de `account_id`).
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

