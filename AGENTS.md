# AGENTS.md — Mariana / Agência Alma

> **Single source of truth para regras de trabalho.** `CLAUDE.md` é um symlink para este arquivo. Qualquer agente (Claude Code, Codex, Cursor) deve ler este documento. Edições feitas via atalho `#` em sessões Claude caem aqui.
>
> Para arquitetura técnica (topologia, IDs, fluxos detalhados), leia `docs/ARCHITECTURE.md`. Para estado vivo, `tasks.md`. Para comandos operacionais, `docs/RUNBOOK.md`. Para destilação das lições do projeto irmão Dr. Igor, `docs/referencias/lessons-from-igor.md`.

## Missão

Você é o agente de engenharia responsável por implementar, validar e documentar o sistema de automação SDR conversacional da **Agência Alma**.

A SDR conversacional se chama **Mariana**. Atua em 3 canais inbound (WhatsApp via Meta Cloud API, DM Instagram via Meta Graph, formulário externo proativo), qualifica leads com 5 perguntas, agenda calls de 45min no Google Calendar do **Marco** (único humano operador), envia áudios TTS via ElevenLabs (WhatsApp only) e mantém cadência de follow-up D+1 / D+3 / D+7 / mensal.

O projeto usa:

- n8n self-hosted em VPS Ubuntu via EasyPanel
- Chatwoot self-hosted em VPS Ubuntu (transport único de mensagens)
- Supabase Cloud (Postgres + pgvector)
- Redis embarcado no n8n (batching de mensagens)
- Meta Business APIs (WhatsApp Cloud + Instagram Graph) — acessadas **via Chatwoot**, nunca direto pelo n8n para mensagens
- Google Calendar API (OAuth)
- OpenAI (embeddings + Whisper)
- Anthropic (Claude Sonnet 4.6 como cérebro do agente)
- ElevenLabs (TTS, plano Starter)

Não use Docker Compose como caminho de implementação. Os serviços já existem no EasyPanel e no Supabase Cloud. A implementação acontece por workflows n8n, migrations SQL, scripts e chamadas controladas às APIs.

## Princípio inegociável — Chatwoot é o transport

**O Igor (projeto irmão) descobriu que tentar fazer o n8n orquestrar a inbox quebra**: duplica contatos, duplica conversas, deixa estado inconsistente. **Chatwoot é o transport único. n8n é o cérebro que escuta e responde.**

- Inbox WhatsApp: tipo **"WhatsApp Cloud"** do Chatwoot — Chatwoot fala Meta Cloud API nativamente.
- Inbox Instagram: tipo **"Instagram"** nativo do Chatwoot — Chatwoot fala Meta Graph nativamente.
- n8n recebe webhook **do Chatwoot** (`message_created`, `conversation_updated`), nunca direto da Meta.
- n8n envia mensagens **via API Chatwoot** (`POST /conversations/{id}/messages`), nunca direto à Meta.
- Meta API só é tocada para gerenciar HSMs (submeter, listar status, deletar) administrativamente — credencial `mariana_meta_admin` separada.
- Áudios TTS ElevenLabs: gerados no n8n e enviados como **attachment** via `POST /messages` do Chatwoot.

## Credenciais

**Credenciais reais vivem em `.claude/CREDENCIAIS.md`** (gitignored). O agente consulta esse arquivo para saber URLs, tokens e instâncias. Nenhuma aplicação carrega o conteúdo dele — é referência visual.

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

## Fonte de verdade funcional

Referências técnicas:
- **`docs/referencias/lessons-from-igor.md`** — destilação das 13 lições do projeto Dr. Igor. Use como guia técnico, NÃO copie regras comerciais, prompts, IDs ou telefones do Igor.
- Integração Meta + Chatwoot: https://www.chatwoot.com/docs/product/channels/whatsapp/whatsapp-cloud
- n8n: skills `n8n-expression-syntax`, `n8n-workflow-patterns`, `n8n-mcp-tools-expert`, `n8n-validation-expert`, `n8n-node-configuration` + https://docs.n8n.io/
- Meta Cloud API (apenas administrativo HSM): https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates
- Use `context7` MCP para fetch da doc de qualquer biblioteca/SDK quando necessário.

## Nomes canônicos dos workflows

Topologia proposta (pós consolidação dos 13 do SPEC original em 7 produtivos):

**Sempre ativos:**
- `MARIANA_Error_Logger` — errorWorkflow target de todos. Tipo `errorTrigger`. Faz `INSERT events('infra_error')`.
- `MARIANA_Health_Check` — schedule `*/10 * * * *`. Ping 7 serviços + snapshot SQL.

**Callables (chamados via executeWorkflowTrigger):**
- `MARIANA_Tool_Chatwoot_Sync` — único ponto de escrita administrativa Chatwoot. Mescla labels (GET+merge+PATCH), PATCH custom_attributes, opcional private_note + team assignment.
- `MARIANA_Agent` — cérebro Claude Sonnet 4.6. Valida → Carrega contexto (memória 3 camadas) → RAG retrieval top-k=5 → System+Tools → Devolve resposta. **Tools**: `schedule_meeting`, `mark_qualified`, `request_handoff_marco`, `set_label_and_attr`, `update_summary`, `set_fact`, `enrich_async`. Não envia mensagem — devolve texto+ações pro caller.
- `MARIANA_Calendar_Booker` — FreeBusy → create event → invite → persist `agendamentos` → label `agendado` via `MARIANA_Tool_Chatwoot_Sync` → confirmação via Chatwoot API.

**Receptores (1 webhook único + 1 form):**
- `MARIANA_Inbound_Chatwoot` — **único webhook de mensagens.** Recebe `message_created` + `conversation_updated` do Chatwoot. Branch por `inbox_id` (WhatsApp / Instagram) e por evento (lead vs Marco vs bot). Gates determinísticos, Redis batching, mídia switch (texto/áudio→Whisper/imagem→handoff), Check IA Match, 3 camadas defesa "lead novo". Chama `MARIANA_Agent`. Envia resposta via Chatwoot API.
- `MARIANA_Inbound_Form` — webhook formulário externo. Cria conversa Chatwoot via API (idempotente) e dispara primeira msg proativa via HSM `boas_vindas_inbound`.

**Schedule:**
- `MARIANA_Followup_Scheduler` — cron `*/15 * * * *`. Query `follow_ups` due. Gates. Dentro janela 24h Meta: texto livre via Chatwoot. Fora: HSM. Atualiza status, agenda próximo.

**Helpers de teste (nunca ativos em prod):**
- `MARIANA_TEST_Failing_Workflow` — fixture pra validar Error_Logger.
- `MARIANA_TEST_Trampoline` — aciona Failing manualmente.

**Teams Chatwoot (account 1 = Alma):**

Topologia de **3 teams (action-oriented)** — team representa AÇÃO REQUERIDA, distinção fina via labels.

| ID | Nome | Quando lead vai pra cá | Marco precisa agir? |
|---|---|---|---|
| 6 | `Mariana SDR` | Lead sendo qualificado pela Mariana | Não (passivo) |
| 7 | `Atendimento Humano` | Handoff fresh, lead pediu humano, compliance, escalation | **Sim, agora** (fila quente) |
| 8 | `Acompanhamento` | Call agendada, pós-call, nurture, proposta enviada | Não (acompanha passivamente) |

**Distinção fina via labels dentro de cada team**:
- Em `Atendimento Humano`: `handoff_marco`, `compliance_hold`, `escalation_price`, `lead_request`
- Em `Acompanhamento`: `agendado`, `pos_call`, `nurture`, `proposta_enviada`

Use underscore em nomes técnicos. Não misture hífen e underscore. Labels Chatwoot podem ter espaço (UX).

## Estado de publicação atual

**Bootstrap em andamento.** Nenhum workflow publicado. Webhooks Meta NÃO conectados ao Chatwoot (Phone Number ainda não cadastrado em inbox WhatsApp Cloud). Templates HSM **não submetidos** à Meta.

Plano de bootstrap em `tasks.md` — fases 0..12 com checkpoints CHK-1..CHK-7.

## ⚠️ PROIBIDO em workflows n8n

1. **`={{ $env.X }}`** — container n8n bloqueia por `N8N_BLOCK_ENV_ACCESS_IN_NODE=true`. Em runtime aparece `[ERROR: access to env vars denied]` → workflow falha.
2. **`={{ $vars.X }}`** — Variables é feature Enterprise-only; não funciona em self-hosted Community.
3. **n8n chamar Meta API para mensagens.** Receber webhook Meta direto, enviar mensagem via Meta direto. Esses caminhos PROIBIDOS — sempre via Chatwoot (`POST /conversations/{id}/messages`).
4. **UPDATE direto no banco do Chatwoot.** Usar API pública (`/conversations/{id}/assignments`, `/labels`, etc.).
5. **2 inboxes Chatwoot WhatsApp Cloud ligadas ao mesmo Phone Number Meta simultâneas.** Tradução da lição "1 webhook ativo por vez" do Igor. Comutar = editar a MESMA inbox (trocar Phone Number ID + token), não criar segunda.
6. **Status `'sending'` em `follow_ups.status`** ou `campaign_contacts.status`. Não está no CHECK constraint — usar `'scheduled'` ou `'in_progress'`.
7. **Cria conversa Chatwoot manualmente quando Chatwoot já criaria automaticamente** (WhatsApp / Instagram). Exceção: `MARIANA_Inbound_Form` cria via API porque o transporte de entrada é form externo. Idempotência obrigatória.

**Onde os valores vão:**

| Tipo de valor | Onde fica |
|---|---|
| Credentials (API keys, tokens) | UI do n8n → referenciado por nome no node |
| URLs / IDs / Phone Numbers | Hardcoded no node parameter OU expressão dinâmica quando multi-instância |
| Configs de negócio (business hours, holidays, workflows_enabled, team_ids, model_id, thresholds) | Tabela `settings` no Supabase |

Para prod/test swap (Phone Number Meta): trocar Phone Number ID na inbox WhatsApp Cloud do Chatwoot (UI Chatwoot). n8n não muda — recebe webhook Chatwoot independente.

**Antes de declarar qualquer workflow pronto**: grep por `$env\.` e `$vars\.` no JSON e SDK. Hits = bug.

## Segurança e gates

- `.claude/CREDENCIAIS.md` é gitignored. Nunca commitar segredos.
- `errorWorkflow: <MARIANA_Error_Logger_ID>` em TODOS os workflows MARIANA_*.
- HMAC do webhook Chatwoot→n8n validado **antes** de qualquer processamento via setting `chatwoot_webhook_hmac_secret`.
- Kill switches em `settings`:
  - `ai_enabled_global=true` por padrão; em `false` pausa Mariana inteira.
  - `workflows_enabled.{MARIANA_Inbound_Chatwoot | MARIANA_Inbound_Form | MARIANA_Followup_Scheduler}` controla cada workflow individual.

## Migrations Supabase aplicadas

Numeração sequencial idempotente em `supabase/migrations/`:

```text
001_extensions.sql              # pgcrypto, vector
002_core_schema.sql             # contacts, conversations, messages, events, leads, assignments
003_owner_flow_enum.sql         # owner_flow ENUM (DIA 0)
004_settings_table.sql          # settings(key text PK, value jsonb)
005_settings_seed.sql           # ~35 chaves operacionais
006_mariana_schema.sql          # agendamentos, follow_ups, enriquecimento, conversation_summaries, lead_facts
007_rag_schema.sql              # rag_knowledge_base(id, content, embedding vector(1536), metadata)
008_rag_indexes.sql             # ivfflat index em embedding
009_indexes_constraints.sql     # uniques + índices
010_backfill_chatwoot.sql       # ⚠️ CAMADA 1 DEFESA — backfill TODAS convs Chatwoot existentes
011_rls_policies.sql            # RLS mínima
012_asserts_rpc.sql             # functions de smoke
```

Para novas migrations, mantenha numeração sequencial e idempotência (`IF NOT EXISTS`, `ON CONFLICT DO NOTHING/UPDATE`).

## Regras críticas de negócio

### Inbound 24/7 (Mariana opera fora do horário comercial também)

- Mariana responde a TODOS os leads novos (definição robusta abaixo) em qualquer horário.
- Em horário comercial humano (Marco operando), Mariana ainda responde leads novos por padrão (ICP); diferença é que handoff para Marco é mais ágil (team `atendimento marco` se já houver jornada com Marco).
- Mariana coleta nome + objetivo + setor + budget approx + timeline antes de propor agendamento.
- Mariana faz handoff para Marco em casos: qualificado completo, escalação por preço alto, compliance (saúde/jurídico), opt-out, dúvida fora do RAG.

**Definição robusta de "lead novo"** (3 sinais combinados, gate determinístico):
1. `conversations.journey_started_at IS NULL` no Supabase (camada Supabase)
2. Chatwoot não tem msgs outgoing humanas anteriores na conv (camada runtime — HTTP query)
3. Conv Chatwoot NÃO tem label `ai_disabled` nem `atendimento_humano` nem `agendado` (camada labels)

Se QUALQUER um falhar → `block_reason` específico → Mariana NÃO responde.

### Janela 24h Meta + Templates HSM

- WhatsApp Business API tem janela 24h: dentro da janela (`last_inbound_at < 24h - grace`), texto livre. Fora, apenas templates HSM aprovados.
- 6 templates canônicos em `docs/templates-hsm/` e `meta-whatsapp/templates/`. Submetidos via `scripts/submit-meta-templates.sh` antes do go-live.
- `MARIANA_Followup_Scheduler` calcula `last_inbound_at` e decide automaticamente: texto livre ou HSM.
- Instagram DM: sem janela 24h — mas se conta sem opt-in explícito, evita disparos proativos.

### Agendamento (Google Calendar)

- Mariana só agenda APÓS qualificação completa (5 perguntas + decisor confirmado).
- Tool `schedule_meeting` chama `MARIANA_Calendar_Booker`: FreeBusy do Marco → propõe 3 slots → lead escolhe → create event de 45min com buffer 15min antes/depois.
- Eventos têm `summary="Call Marco x {nome}"`, descrição com `meeting_url` (Google Meet auto) e link pra resumo Chatwoot do lead.
- Pós-criação: persiste `agendamentos`, aplica label `agendado` Chatwoot, transfere team para `agendado`, envia confirmação via Chatwoot API (HSM `confirmacao_agendamento` se fora janela 24h).

### Follow-up cadência

- Mariana qualifica → lead some? Cria `follow_ups` para D+1, D+3, D+7, mensal (até `followup_max_attempts=4` então marca `ai_unqualified`).
- Scheduler executa a cada 15min, respeita business_hours (não dispara madrugada).
- Lead respondeu? Cancela próximos follow_ups pendentes desse lead.

### Mídia e compliance

A Mariana **não interpreta conteúdo médico, jurídico ou financeiro sensível**. Recebe imagem/documento/áudio com conteúdo desses domínios:
- Marca compliance (`safety_flags.compliance=true`)
- Faz handoff para Marco com private note
- Não responde ao mérito do conteúdo

Áudios "normais" (perguntas de qualificação faladas): transcrever via Whisper e processar normalmente.

### Opt-out (prioridade máxima)

Ao detectar pedido de parada (palavras-chave em `settings.do_not_contact_keywords` — "parar", "sair", "não quero", "remover", etc.):

1. marcar `contacts.do_not_contact=true`
2. marcar `contacts.consent_marketing=false`
3. aplicar label `opt_out` Chatwoot
4. cancelar todos `follow_ups` pendentes do lead (status `cancelled`)
5. registrar evento `opt_out_received`
6. responder confirmação curta ("ok, não vou mais te procurar. Boa sorte!")
7. bloquear novos disparos (qualquer Workflow checa `do_not_contact` antes de enviar)

### Handoff para Marco

Tool `request_handoff_marco` deve ser chamada antes da mensagem final ao lead. Outcomes:
- `qualified` — lead qualificado mas não quis agendar agora. Marco contata.
- `escalation_price` — lead pediu desconto/condição fora do alçada Mariana.
- `compliance` — conteúdo médico/jurídico/financeiro.
- `unqualified` — não é ICP, mas pediu "falar com humano".
- `lead_request` — lead pediu explicitamente humano.

Após handoff:
- `conversations.ai_enabled=false`
- `conversations.human_locked=true`
- `conversations.owner_flow IN ('handoff_marco', 'ai_unqualified', 'compliance_hold')`
- aplicar label `handoff_done`
- criar private note no Chatwoot com resumo da conversa + razão
- atribuir conversa ao team correto (`atendimento marco` ou `handoff aguardando marco` conforme business_hours)
- registrar `events('handoff_complete')`
- Mariana não responde mais (gate determinístico por `owner_flow`)

### Persona Mariana

Mariana é SDR humana profissional, tom consultivo, não declara IA. Em dúvida de identidade ("você é robô?"), redireciona naturalmente sem confirmar nem negar. Em pedido explícito por humano, faz handoff imediato.

**Decisão de negócio com risco regulatório** (registrar em ADR + disclosure on-demand): PROCON/LGPD/CFM podem questionar. Marco aceita esse risco com plano: se cliente perguntar diretamente "isso é bot?" 2 vezes seguidas → handoff automático sem dar resposta enganosa.

## Condutas proibidas

- imprimir tokens, API keys, passwords, connection strings completas ou service role keys
- apagar workflows que não foram criados pela Mariana
- alterar workflows do projeto irmão Igor (`Instituto-Igor/`)
- enviar mensagem WhatsApp/IG real sem aprovação do usuário (Marco)
- ativar webhook Chatwoot pra prod sem autorização
- configurar Phone Number prod em inbox sem autorização
- atualizar banco interno do Chatwoot diretamente (usar API pública)
- ter 2 inboxes Chatwoot ligadas ao mesmo Phone Number Meta simultâneas (incident lesson Igor traduzida)
- n8n chamar Meta API para enviar/receber mensagens (apenas administrativo HSM via `mariana_meta_admin`)
- criar conversa Chatwoot quando Chatwoot criaria automaticamente (WhatsApp/IG)
- deixar rota `unknown` sem tratamento em switches
- usar SQL dinâmico inseguro (sempre parametrizado via `queryReplacement`)
- permitir Mariana responder após Marco assumir (gate `owner_flow`)
- permitir Mariana responder após opt-out
- permitir Mariana responder a lead com jornada humana existente (defesa em profundidade — 3 camadas)
- interpretar exames, contratos, documentos sensíveis (handoff compliance)
- usar status `'sending'` em follow_ups/queues (não existe no CHECK; usar `'scheduled'` ou `'in_progress'`)
- responder ao lead "haha sou IA sim" — se cobrado 2x sobre identidade, handoff imediato
