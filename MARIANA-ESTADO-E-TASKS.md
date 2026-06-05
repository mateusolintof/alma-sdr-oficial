# MARIANA — Estado & Tasks (fonte ÚNICA de progresso)

> Este é o **único** doc de estado + tarefas. Aposenta os docs de task/estado antigos (arquivados em `archives/docs-tasks-consolidados-2026-06/`; o `ESTADO-IMPLEMENTACAO.md` foi deletado por estar errado).
> Regras de trabalho e o NORTE → `CLAUDE.md` (= `AGENTS.md`). IDs de workflow/credencial → `.claude/CREDENCIAIS.md`. Fonte de verdade do fluxo = **workflows vivos no n8n** (não os `.sdk.ts`).
> Atualizado: 2026-06-05.

---

## 0. Contexto (resumo — detalhe no CLAUDE.md)

Mariana = **SDR conversacional da Agência Alma** (agência full-service, atende **qualquer nicho**), no WhatsApp via **Chatwoot** (transport único). Qualifica leads inbound **pelo fit** e agenda call de 45min com o **Marco** (closer).

- **Gate da IA = TEAM do Chatwoot**, lido fresco a cada mensagem (`body.conversation.meta.team.id`). **6**=Mariana atua · **7**=atendimento Marco · **8**=acompanhamento · **9**=Desqualificados. Fora do 6 → IA desliga.
- **`lead_facts` = dados** do lead (extrator determinístico a cada turno). **`summary` = dossiê de contexto** do negócio (não recap). **Chat buffer (25 msgs) = memória de sessão.**
- **"O agente conversa, o fluxo registra"** — fonte única de escrita = o fluxo, não tool que o agente lembra. **Prompt é o diferencial.** Qualidade > tudo; **custo não é critério**.

---

## 1. Estado atual

> Tudo abaixo foi **aplicado via REST/SQL e verificado por re-GET / transação**. Mudanças no fluxo principal ainda **não foram exercidas por tráfego real**.

### ✅ Feito (Rodada 1 + auditoria + correções)
- **Gate por team** no Inbound (`Final Gate Decision` lê `meta.team.id`, fallback `current_team_id`).
- **T1** eco outgoing removido (`Parse Webhook` dropa `message_created`+`outgoing`).
- **T2** máquina `owner_flow` **aposentada dos 6 workflows** (não é mais lida/escrita; gate = team; opt-out = `do_not_contact`). Coluna ainda existe no banco, **morta** (ver Decisão Aberta 2).
- **T3** `Tool_Request_Handoff` reescrito: outcome → team + label + nota privada (Marco) + log; `unqualified`→**team 9 (Desqualificados)** + `leads.status`; `set_label_and_attr` sem `team_id:0`. Fallback do desqualificado = **prompt** (agente fecha) + flow move o team.
- **T4** `Load Conv State` enxugado (só leituras vivas).
- **T5** `conversation_created` → `Claim Team 6 on Create` (handler n8n). ⚠️ só dispara se o evento estiver assinado no webhook (ver Task H2).
- **T6** extrator de perfil agora recebe a **última fala do agente** + a do lead.
- **C1–C7** coerência cross-workflow: Calendar grava `current_team_id` no banco ao agendar (→8) e devolve a 6 no cancel; `Tool_DB` sem o `set_fact` morto; Followup deixa `pre_call_reminder`/`nps_followup` furarem o gate de team; texto d3 do Followup niche-agnostic; Inbound_Form semeia `lead_facts` + atribui team 6.
- **ICP corrigido** (qualquer nicho; Marco = closer) no prompt vivo do `MARIANA_Agent` + CLAUDE.md.
- **TTS ElevenLabs removido** dos workflows. *(Definitivo? — confirmar; ver nota no CLAUDE.md.)*
- **Credenciais de enriquecimento** criadas (Apify/Gemini/Jina/Firecrawl/Browserless).
- **Migration `enriquecimento`**: + `status`, `dossier` jsonb, `dossier_text`, `raw` jsonb, `claimed_at`, `done_at`.

### 🟡 Em construção / bloqueado
- **`MARIANA_Pesquisador` v1** (id `AWIOpghz2rEgg1Y9`, **inativo**) — subworkflow de enriquecimento, linear (Apify run-sync → Gemini visão → Claude síntese → persiste). **Arquitetura sob revisão** (Decisão Aberta 1). Teste #1 achou: credencial Apify rejeitada (bloqueio) + bug de síntese (já corrigido). **Não roda end-to-end ainda.**

### 🔒 Decisões fechadas (contexto pra não reabrir à toa)
- Gate = team (6/7/8/9). Qualificação = **estados comportamentais, sem score** (fit = metadado passivo pro Marco/dashboard).
- Agendou → conversa move pra team 8 (IA silenciada, Marco assume; notificação ao Marco fica pra depois).
- `summary` = dossiê do enriquecimento; **enrich disparado pelo fluxo** (ao detectar o fato `instagram`), não por tool do agente.
- Stack do enriquecimento travado (ver §4).

---

## 2. Decisões ABERTAS (resolver ANTES de seguir o build dependente)

1. **Arquitetura do PESQUISADOR (enriquecimento).** O v1 é um **subworkflow linear determinístico** (Apify run-sync, detached do chat). O dono questionou: por que não um **AI Agent node** com as ferramentas (Apify/site/visão) como tools invocadas pelo agente? E há a variante **async com webhook callback** (vs run-sync detached). **Decidir a forma antes de continuar a construir.** Trade-offs a pesar: determinismo/custo vs flexibilidade; paralelismo real (n8n roda branches em sequência — paralelo só via sub-workflows separados).
2. **`owner_flow` — dropar ou deixar?** Removido dos workflows (morto). (a) deixar a coluna parada (inofensivo) ou (b) **DROP** coluna+enum (limpa o legado; **antes** verificar que nenhuma função/view do banco — ex: `health_snapshot()` — referencia). DDL destrutivo → só com OK do dono.

---

## 3. Tasks pendentes (foco no que importa)

**P0 — Qualidade do agente**
- **Reescrever o prompt da Mariana**: abre pedindo @Instagram/site + objetivo; **conecta o nicho/objetivo do lead aos serviços da Alma** usando conhecimento amplo + RAG; usa o dossiê (`summary`) quando houver, gracioso quando não; nunca recita "vi que você tem…". Persona consultiva, sempre um próximo passo rumo à call, mínimo de atrito.

**Enriquecimento (depende da Decisão Aberta 1)**
- Definir arquitetura → construir o `MARIANA_Pesquisador` completo: coleta (Apify perfil+posts+reels) + visão (Gemini imagens/reels) + site (Jina/Firecrawl + Browserless) + síntese (Claude → dossiê com **confirmado/inferido**, anti-alucinação) → grava `enriquecimento.dossier` + `conversation_summaries.summary`.
- **Desbloquear credencial Apify** (token rejeitado — ver §4).
- **Gatilho**: fluxo dispara o enriquecimento ao captar o fato `instagram` (idempotente).
- **Entrega proativa**: quando o dossiê fica pronto, dispara um turno proativo da Mariana com o insight (depende do prompt).

**Qualificação e memória**
- **Qualificação por estados** (desqualificado / agendou / follow-up) — aposentar `mark_qualified` agent-driven; derivar do comportamento+perfil.
- **`summary` = dossiê** → aposentar `update_summary` agent-driven (fonte única = enriquecimento).

**Humanização**
- Revisar delays/pausas naturais. (Typing indicator **não** entra — Chatwoot v4.13 não propaga pro WhatsApp.)

**Limpeza / config**
- **H1** `owner_flow` DROP (se Decisão Aberta 2 = dropar; verificar usos no banco antes).
- **H2** garantir `conversation_created` assinado no webhook do Chatwoot (config do dono — destrava o T5).

---

## 4. Stack & integração do enriquecimento (verificado 2026-06-05 — não re-pesquisar)

**Credenciais n8n** (nome → id → tipo): `apify`→`KaHVkNBYRL9Zyhtg` httpHeaderAuth · `google_gemini`→`J2LCeeVo0mVNlP4M` googlePalmApi · `jina`→`odlNzlPoQpQ7VK97` httpHeaderAuth · `firecrawl`→`ZCDsGopSimcehIiK` httpHeaderAuth · `browserless`→`j8Rc3ZZ3sn0j8wM8` httpQueryAuth · (existentes) `anthropic` BEJJve3Q6xPSO3hI · `supabase` OlL4VlfoQCVs4XZa · `chatwoot` HKjQnZUMFIs77tK7.

- **Apify** (Instagram): actors `apify/instagram-scraper` (`resultsType:"details"` perfil / `"posts"` feed) + `apify/instagram-reel-scraper` (`includeTranscript:true` — cobrado por min de áudio). **PPR** (~$1.50/$2.30-2.60 por 1k); driver de custo = proxy residencial ~$8/GB. Rodar via REST `POST https://api.apify.com/v2/acts/apify~{actor}/runs` (async; `webhooks` base64 com `payloadTemplate` carregando `conversation_id`; dedup `X-Apify-Webhook-Dispatch-Id`; ack 30s; **sem HMAC** → URL secreta) **ou** `run-sync-get-dataset-items` (dentro de subworkflow detached). **NÃO** usar o "Apify MCP" (é bloqueante/sem webhook, feito pra agent-tool). Credencial = **API token** (Name `Authorization`, Value `Bearer apify_api_…`) — ⚠️ **o token atual foi rejeitado** (`user-or-token-not-found`); dono reverificar. ⚠️ **chave do `transcript`** do reel-scraper: confirmar (string vs objeto) rodando 1x.
- **Gemini 2.5 Flash** (visão): node `@n8n/n8n-nodes-langchain.googleGemini`, model `models/gemini-2.5-flash`, ops `image/analyze` e `video/analyze` (aceita URL). Pra **JSON estrito + temp 0 + `mediaResolution:low`** → HTTP `POST …/v1beta/models/gemini-2.5-flash:generateContent` (`generationConfig`). ⚠️ **confirmar se o Gemini busca as URLs de mídia do IG** (CDN assinado/efêmero) — se falhar, baixar mídia + upload via Files API.
- **Site**: `Jina` (`GET https://r.jina.ai/{url}`, header Bearer, `X-Return-Format: markdown`, `X-Engine: browser`) primário; `Firecrawl` (`POST /v2/scrape`) fallback JS-heavy; **`Browserless`** (`POST …/screenshot?token=`, body `{url,options:{fullPage:true,type:"png"}}`, resposta **binária**) pra identidade visual → Gemini.
- **Síntese**: `Claude Sonnet 4.6` (`claude-sonnet-4-6`, temp 0, JSON), via HTTP `POST https://api.anthropic.com/v1/messages` (cred `anthropicApi`, header `anthropic-version:2023-06-01`) ou AI Agent + Structured Output Parser. **Dados crus literais** (captions/transcrições/markdown), o LLM sintetiza — não imagina.
- **n8n async**: `Execute Sub-workflow` com `Wait for finish = false` (não bloqueia o chat); **branches rodam em SEQUÊNCIA** (paralelo real = sub-workflows separados); entrega proativa = `HTTP POST` Chatwoot `/messages`.
- **Tabela `enriquecimento`**: `contact_id` (PK, FK contacts), `status` (pending/running/done/failed), `dossier` jsonb, `dossier_text`, `raw` jsonb, `claimed_at`, `done_at`.

**Contrato do dossiê (anti-alucinação):** toda afirmação ancorada em dado coletado; faltou dado = `"nao identificado"`; visual incerto = sufixo ` [INFERIDO]`; texto ilegível = `[ILEGIVEL]`; sem frases vagas. Chaves sugeridas: `business_summary, content_strategy, visual_identity, positioning, gaps_detected[], agency_opportunities[], conversation_hooks[], fontes{}`.

---

## 5. Changelog de execução
> Formato: `YYYY-MM-DD — o que foi feito · onde · como verificou`.

- **2026-06-05** — Rodada 1 (T1–T6 + cluster T2/T3/T4) aplicada nos workflows vivos · re-GET + SQL em transação.
- **2026-06-05** — Auditoria C1–C7 (Calendar/Followup/Form/Tool_DB) aplicada · re-GET + SQL.
- **2026-06-05** — ICP corrigido (qualquer nicho; Marco=closer) no prompt vivo + CLAUDE.md.
- **2026-06-05** — Migration `enriquecimento` (+status/dossier/dossier_text/raw/claimed_at/done_at) aplicada em prod · BEGIN/ROLLBACK + re-SELECT.
- **2026-06-05** — `MARIANA_Pesquisador` v1 criado (id `AWIOpghz2rEgg1Y9`, inativo); teste #1 achou credencial Apify rejeitada + bug de síntese (corrigido). Arquitetura sob revisão.
- _(próximas execuções entram aqui)_
