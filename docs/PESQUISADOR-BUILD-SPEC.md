# PESQUISADOR — Especificação de Build e Integração (self-contained)

> **Para qualquer sessão de IA:** este arquivo tem TODO o conhecimento pra construir o subworkflow de enriquecimento ("PESQUISADOR") e plugá-lo no fluxo da Mariana. Doc oficial pesquisada e verificada em 2026-06-05 (4 subagentes sobre docs.apify.com, ai.google.dev, docs.firecrawl.dev, jina.ai, docs.browserless.io, docs.n8n.io). Régua do dono: **qualidade/profundidade > tudo; custo não é critério** (dossiê completo custa <$0.18/lead). Ler junto: `TASKS-RODADA2-AGENTE-ENRIQUECIMENTO.md` (visão macro), `AGENTS.md` (norte), memórias do projeto.

---

## 1. O que é e por quê

A Mariana é SDR consultiva da Alma. Pra demonstrar entendimento REAL do negócio do lead (e conectar com os serviços da Alma), ela precisa de um **dossiê de contexto** do lead. O **PESQUISADOR** é o subworkflow que, dado o **@Instagram (e site, se houver)** + o objetivo do lead, monta esse dossiê:

- **`summary` = dossiê** (contexto de negócio: o que é, o que posta, identidade visual, posicionamento, gaps, oportunidades, ganchos de conversa). NÃO é recap de conversa.
- **`lead_facts` = dados** do lead (já existe, alimentado pelo extrator determinístico).
- **Memória de sessão** = chat buffer (já existe).

**Princípios travados:** async (não trava o chat) + **entrega proativa** (a latência do scraping É a "pausa consultiva" — Mariana avisa "vou analisar", pesquisa roda, ela volta com o insight); disparo **pelo fluxo** (ao detectar o fato `instagram`), não tool que o agente lembra; **anti-alucinação arquitetural** (dados crus literais → LLM sintetiza, marca confirmado/inferido, nunca inventa).

---

## 2. Stack travado (decisões do dono, 2026-06-05)

| Camada | Ferramenta | Decisão |
|---|---|---|
| IG dados+mídia | **Apify** (fonte única por ora) | ✅ travado (HikerAPI como 2ª fonte fica p/ depois) |
| Visão (reels + imagens + screenshot do site) | **Gemini 2.5 Flash** (`models/gemini-2.5-flash`) | ✅ vídeo+imagem nativo |
| Site conteúdo | **Jina Reader** (primário) + **Firecrawl** (fallback JS-heavy) | ✅ |
| Site identidade visual | **Browserless** (screenshot binário) → Gemini | ✅ entra |
| Síntese do dossiê | **Claude Sonnet 4.6** (`claude-sonnet-4-6`, temp 0, JSON estrito) | ✅ |
| Orquestração | **n8n** sub-workflows async + webhook callback | ✅ |
| Persistência | **Supabase** (`enriquecimento` jsonb + `conversation_summaries`) | ✅ |

**Custo estimado:** ~$0.08–0.18/lead (Apify ~$0.04 + Gemini visão ~$0.03–0.08 + site ~$0.01 + Claude síntese ~$0.03).

---

## 3. Credenciais n8n necessárias (criar via UI, referenciar por nome)

| Nome canônico | Tipo n8n | Uso | Status |
|---|---|---|---|
| `apify` | **httpHeaderAuth** (`Authorization: Bearer <API token>`) | Rodar actors IG + ler datasets | 🔴 criar — **token de API com escopo limitado** (Run nos 2 scrapers + Read nos datasets, restricted access, expiração). ⚠️ É o **API token**, NÃO o credential nativo "Apify MCP OAuth2" (esse é pra agente chamar actor dinâmico — não serve ao pipeline determinístico/async com webhook). |
| `google_gemini` | googlePalmApi ("Google Gemini(PaLM) API") | Análise visual (imagem/vídeo) | 🔴 criar (API key do Google AI Studio) |
| `jina` | httpHeaderAuth (`Authorization: Bearer <key>`) | Markdown do site | 🔴 criar (free key = 500 RPM) |
| `firecrawl` | node oficial `@mendable/n8n-nodes-firecrawl` OU httpHeaderAuth | Fallback markdown JS-heavy | 🔴 criar |
| `browserless` | httpHeaderAuth/query token | Screenshot binário do site | 🔴 criar |
| `anthropic` | anthropicApi | Síntese do dossiê | ✅ já existe |
| `supabase` | postgres | Persistência | ✅ já existe |

> **Decisão de instalação (verificado no n8n da Alma):** o único Apify nativo instalado hoje é o node **MCP** (`@n8n/mcp-registry.apify`) — que **não serve** ao pipeline (ver §4.1). Para o PESQUISADOR: instalar o node oficial **`@apify/n8n-nodes-apify`** (Settings → Community Nodes; dá "Run Actor" `Wait for finish=false` + trigger "Actor Run Finished") **OU** HTTP Request cru + webhook ad-hoc. **Recomendação:** HTTP cru (controle total do `conversation_id` no `payloadTemplate`). Node Firecrawl exige n8n ≥1.79 + `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true`.

---

## 4. Integração oficial verificada (referência técnica)

### 4.1 Apify (6 subagentes sobre docs.apify.com + store, verificado 2026-06-05)

**Como integrar — 3 caminhos, escolhido o certo:**
- ❌ **Apify MCP** (`mcp.apify.com` / credencial "Apify MCP OAuth2" / node MCP Client Tool): é **bloqueante + dirigido por LLM + SEM webhooks** (`call-actor` espera o run; o LLM escolhe o actor). É pra **agente chamar actor como ferramenta** — guardar pra esse uso futuro, NÃO pro pipeline determinístico.
- ✅ **Node oficial `@apify/n8n-nodes-apify`** (≠ o MCP; **não instalado no n8n da Alma ainda** — só o MCP está): tem **"Run Actor"** com **`Wait for finish = false`** (fire-and-forget) + trigger **"Actor Run Finished"** (webhook nativo no fim do run, escolhe Actor + status). Credencial = **`apifyApi`** (API token) ou `apifyOAuth2Api` (OAuth2 cloud) — **não** a MCP OAuth2.
- ✅ **HTTP Request cru** (alternativa sem instalar nada; controle total do `payloadTemplate`).
- **Decisão:** instalar o node oficial **OU** HTTP cru. Ambos = fire-and-forget + webhook callback. **SDK/`apify-client` NÃO instalar** (SDK = construir actor; client = wrapper REST).

**REST (verificado):**
- **Rodar async:** `POST https://api.apify.com/v2/actors/{actorId}/runs` (`/acts/` legado ainda funciona) · header `Authorization: Bearer <APIFY_TOKEN>` · body = **input JSON do actor** · `actorId` com til: `apify~instagram-scraper`. Retorna **201** `{data:{id, status:"READY", defaultDatasetId, defaultKeyValueStoreId,...}}`. Query úteis: `timeout`, `memory`, **`maxItems`** (teto de itens cobrados em PPR), `maxTotalChargeUsd` (teto PPE), `webhooks` (base64).
- **Ler resultados:** `GET https://api.apify.com/v2/datasets/{datasetId}/items?format=json&clean=true` (`fields=`,`limit`,`offset`).
- **Webhook (núcleo fire-and-forget):** `webhooks` = array JSON **base64** no query do run. Eventos: `ACTOR.RUN.SUCCEEDED|FAILED|ABORTED|TIMED_OUT`. `payloadTemplate` **aceita campos estáticos custom** (confirmado) → injetar nosso `conversation_id`:
  ```json5
  [{ "eventTypes":["ACTOR.RUN.SUCCEEDED","ACTOR.RUN.FAILED","ACTOR.RUN.ABORTED","ACTOR.RUN.TIMED_OUT"],
     "requestUrl":"https://<n8n>/webhook/apify-done?s=<SEGREDO>",
     "payloadTemplate":"{\"conversation_id\":\"<INJETAR>\",\"datasetId\":{{resource.defaultDatasetId}},\"status\":{{resource.status}},\"runId\":{{resource.id}}}" }]
  ```
  Callback: **timeout 30s** (n8n responde 200 na hora — já é nosso padrão). **Dedup pelo header `X-Apify-Webhook-Dispatch-Id`** (retries reusam o mesmo id; ~11 retries exp.). **Sem HMAC** → autenticar por **URL secreta** (`?s=`) ou `headersTemplate`.
- **Token:** **scoped token** (Console → "Limit token permissions", modo **Restricted access**): permissão **Run** nos 2 actors + **Read** nos datasets; com **expiração** (rotação tem 24h de graça). Scoped token **não cria/edita actor** (ok, não precisamos).

**Regras de uso / custo (verificado — o que importa):**
- Os 3 actors de IG são **pay-per-result (PPR)**. **Driver de custo real = proxy residencial (~$8/GB)**, não compute. Use `maxItems` como teto. Run que **falha ainda queima compute+proxy** → limitar retry.
- `rental` está sendo **aposentado** (out/2026) — não nos afeta (nossos actors são PPR). **Standby mode** (actor como servidor HTTP sempre-ligado, baixa latência) = opção **futura** se virar enricher quente.
- Concorrência/memória **não são gargalo** no nosso volume.

**Actors (input/output verificados; ⚠️ = confirmar rodando 1x):**
- **`apify/instagram-scraper`** ($1.50/1k results, PPR): input `directUrls[]` ou `usernames[]`, `resultsType` (`details`|`posts`|`reels`|`comments`|`mentions`|`stories` — ⚠️ enum exato a conferir no Input tab), `resultsLimit`, `onlyPostsNewerThan` (`YYYY-MM-DD`/relativo), `addParentData`.
  - **perfil** (`resultsType:"details"`): output `username, fullName, biography, followersCount, followsCount, postsCount, externalUrl, businessCategoryName, verified, profilePicUrl, latestPosts`.
  - **posts** (`resultsType:"posts"`, `resultsLimit:12-30` + `onlyPostsNewerThan`): output `caption, url, displayUrl, images[], videoUrl, type, shortCode, timestamp, likesCount, commentsCount, ownerUsername, hashtags, mentions`.
- **`apify/instagram-reel-scraper`** ($2.30–2.60/1k, PPR): input **`username[]`** (array; aceita @, URL de perfil/reel), `resultsLimit`, `onlyPostsNewerThan`, `skipPinnedPosts`, **`includeTranscript:true`** (⚠️ **cobrado por minuto de áudio**), `includeDownloadedVideo` (cobrado por MB). Output: `caption, url, videoUrl, displayUrl, type, timestamp, likesCount, videoViewCount, videoPlayCount, videoDuration, ownerUsername, musicInfo, transcript`. ⚠️ **`transcript` string vs objeto (`full_text`/`segments`) — confirmar rodando 1x (prioridade).**
- Alternativa de perfil: `apify/instagram-profile-scraper` (input `usernames[]`, `includeAboutSection`). Downloader de mídia: **não precisa** (scrapers já retornam `videoUrl`/`images[]`).

### 4.2 Gemini 2.5 Flash (n8n node + ai.google.dev, verificado)
- **Node:** `@n8n/n8n-nodes-langchain.googleGemini` (v1.2) · credencial **`googlePalmApi`** ("Google Gemini(PaLM) API"). Ops: `image/analyze`, `video/analyze`, `audio/analyze|transcribe`, `file/upload`, `text/message`.
- **Model id:** `models/gemini-2.5-flash` (estável — o node às vezes default pra `gemini-3-flash-preview`; **pinar 2.5-flash**). Aceita texto+imagem+vídeo+áudio nativo, contexto 1M.
- **image/analyze:** `modelId`, `text` (prompt), `inputType:url|binary`, `imageUrls` (CSV), `binaryPropertyName` (default `data`), `options.maxOutputTokens`.
- **video/analyze:** igual com `videoUrls`. URL direta funciona pra reel <~20MB; >20MB ou longo → `file/upload` (Files API) primeiro. ⚠️ **URLs de CDN do IG expiram** — buscar no mesmo run.
- ⚠️ **O node NÃO expõe `responseSchema` nem `media_resolution` nem `temperature`** nas ops analyze. → Para JSON estrito + temp 0 + `mediaResolution:MEDIA_RESOLUTION_LOW` (alavanca de custo), **usar HTTP Request cru** pra `POST https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent` (header `x-goog-api-key`) com `generationConfig.{temperature:0, responseMimeType:"application/json", responseSchema:{...}, mediaResolution}`. **Rota recomendada (anti-alucinação).** Alternativa leve: node analyze + Structured Output Parser (JSON best-effort, sem temp 0).
- **Preço:** $0.30/1M in (texto/img/vídeo), $1/1M áudio, $2.50/1M out. `flash-lite` mais barato se precisar.

### 4.3 Site: Jina + Firecrawl + Browserless (verificado)
- **Jina (primário markdown):** `GET https://r.jina.ai/{url}` · headers: `Authorization: Bearer <key>`, `X-Return-Format: markdown` (alias `X-Respond-With`), `X-Engine: browser` (sites Wix/JS), `X-Retain-Images: none`. 1 GET por página (home/sobre/serviços/preços). Free key = 500 RPM.
- **Firecrawl (fallback):** node `@mendable/n8n-nodes-firecrawl` (n8n ≥1.79) OU `POST https://api.firecrawl.dev/v2/scrape` `{url, formats:["markdown"], onlyMainContent:true}`. Crawl multi-página async: `POST /v2/crawl` → `{id}` → poll `GET /v2/crawl/{id}` ou `webhook:{url,metadata,events:["completed"]}`. 1 crédito/página (screenshot **sem** multiplicador; `json`/proxy = +4).
- **Browserless (screenshot binário p/ visão):** `POST https://production-sfo.browserless.io/screenshot?token=<token>` body `{url, options:{fullPage:true, type:"png"}}` → retorna **binário `image/png`** direto (n8n HTTP Request → Response Format **File** → binary → node de visão). ⚠️ É o ÚNICO que retorna binário direto; Firecrawl/Jina retornam **URL** de screenshot (precisaria 2º request). ⚠️ host por região/plano.

### 4.4 Orquestração n8n (docs.n8n.io, verificado)
- **Sub-workflow fire-and-forget:** node `Execute Sub-workflow` (`n8n-nodes-base.executeWorkflow` v1.3) com opção **`Wait for Sub-Workflow Completion` = OFF** (`options.waitForSubWorkflow:false`, default true). Dispara e segue sem esperar; o main NÃO recebe output (ok — o subworkflow grava e entrega sozinho).
- **Webhook responde já:** `responseMode: Immediately` (= `onReceived`) → 200 na hora, resto roda destacado (já é o padrão do projeto).
- ⚠️ **n8n roda branches em SEQUÊNCIA, não paralelo** (topo→baixo). Pra rodar **IG ∥ site** de verdade → **sub-workflows separados**, cada um via `Execute Sub-workflow` com `waitForSubWorkflow:false` (execuções independentes).
- **Receber callback async:** **Padrão B (recomendado)** = um **Webhook trigger dedicado** que a Apify/Firecrawl chamam ao terminar → workflow novo lê resultado, grava dossiê, entrega. (Mais robusto a restart que segurar um `Wait` aberto por minutos.) Padrão A = `Wait` node "On Webhook Call" com `{{$execution.resumeUrl}}` (mesma execução tem que mandar a url; tem `Limit Wait Time`).
- **Entrega proativa = nada de especial:** é só um `HTTP Request POST` pro Chatwoot `/conversations/{id}/messages` (credencial `chatwoot`). Chatwoot é o transport (n8n nunca fala com a Meta direto).
- **Claude JSON estrito:** AI Agent (`@n8n/n8n-nodes-langchain.agent` v3.1, `hasOutputParser:true`) + Anthropic Chat Model (`lmChatAnthropic` v1.5, model `claude-sonnet-4-6`, `options.temperature:0`) + Structured Output Parser (`outputParserStructured` v1.3, `schemaType:manual`, opção `autoFix`). Ler `$json.output.<campo>`. (Ou "Basic LLM Chain" + parser pra extração pura.)
- **Supabase:** dossiê em coluna `jsonb` via Postgres node; `queryReplacement` **em array** (gotcha das vírgulas).

---

## 5. Arquitetura do PESQUISADOR

```
[FLUXO PRINCIPAL — MARIANA_Inbound_Chatwoot]
  Extrai fato `instagram` (Extract Profile → Upsert Profile)
      │
      ▼  (R2.6) novo? e sem dossiê ainda? (idempotente, two-phase claim na tabela enriquecimento)
  [Dispara PESQUISADOR]  Execute Sub-workflow (waitForSubWorkflow:false)
      input: { contact_id, conversation_id, chatwoot_conversation_id, instagram, site? , objetivo }
      │   (a Mariana segue a conversa normalmente — não bloqueia)
      ▼
┌─────────────── MARIANA_Pesquisador (NOVO subworkflow async) ───────────────┐
│ 1. Marca enriquecimento.status='running' (claim)                           │
│ 2. Dispara em PARALELO (sub-workflows separados ou HTTP+webhook):          │
│    A) IG:  Apify instagram-scraper (details + posts) + reel-scraper        │
│            (includeTranscript) — async, webhook callback c/ conversation_id │
│    B) Site (se houver): Jina markdown (home/sobre/serviços) +             │
│            Browserless screenshot binário                                  │
│ 3. (callbacks chegam) Para cada imagem de post → Gemini Analyze Image     │
│    Para cada reel → Gemini Analyze Video (transcript+visual)              │
│    Para screenshot do site → Gemini Analyze Image (identidade visual)     │
│ 4. Persiste análises cruas (enriquecimento.raw jsonb)                      │
│ 5. SÍNTESE: Claude Sonnet 4.6 (temp 0, JSON estrito) ← dados CRUS literais│
│    → dossiê estruturado (schema §6) + versão texto p/ o prompt            │
│ 6. (R2.5) Eval/debug pass: valida confirmado/inferido, remove sem-âncora  │
│ 7. Grava: enriquecimento.dossier (jsonb) + conversation_summaries.summary │
│           + (opcional) espelha campos no Chatwoot p/ o Marco              │
│ 8. enriquecimento.status='done'                                           │
│ 9. (R2.7) ENTREGA PROATIVA: chama MARIANA_Agent com input sintético       │
│    "[SISTEMA: dossiê pronto — entregue abertura consultiva conectando o   │
│     que descobriu ao objetivo do lead]" → fragmenta → envia bolhas        │
│    (dentro da janela 24h = free-form; fora = HSM)                         │
└────────────────────────────────────────────────────────────────────────────┘
```

**Idempotência (R2.6):** tabela `enriquecimento` (já existe do stub antigo — repurpose) com `contact_id UNIQUE`, `status` (pending/running/done/failed), `dossier jsonb`, `raw jsonb`, `claimed_at`, `done_at`. Two-phase claim igual aos webhooks: só dispara se não houver row `done`/`running` recente.

---

## 6. Contrato do dossiê (anti-alucinação — o rigor das skills do dono)

Saída JSON da síntese (Claude, temp 0, schema estrito). Toda afirmação **ancorada em dado coletado**; campo sem dado = `"não identificado"`; visual incerto = sufixo ` [INFERIDO]`; texto ilegível = `[ILEGÍVEL]`. Proibidas frases vagas ("grande potencial", "provavelmente").

```json
{
  "coleta": { "instagram": "@handle", "site": "url|null", "coletado_em": "ISO", "posts_analisados": 0, "reels_analisados": 0 },
  "business_summary": "o que faz, pra quem, como se posiciona (máx 3 frases, só do que foi coletado)",
  "content_strategy": "tipo de conteúdo, frequência percebida, tom, formatos",
  "visual_identity": "paleta, estética, coerência feed↔site, qualidade criativa",
  "positioning": "como tenta se diferenciar — ou onde falha",
  "gaps_detected": ["lacuna 1 (com evidência)", "..."],
  "agency_opportunities": ["serviço Alma 1 que ataca o objetivo do lead", "..."],
  "conversation_hooks": ["frase 1 que mostra que 'fez o dever de casa' (sem recitar dado cru)", "..."],
  "fontes": { "<cada afirmação-chave>": "confirmado|inferido|visual_inference" }
}
```

E uma **versão texto** (derivada) que vai pro `conversation_summaries.summary` → injetada no prompt da Mariana. O prompt (R2.1) ensina a USAR: adaptar, nunca recitar "vi que você tem X", distinguir confirmado de inferido.

---

## 7. Tasks de execução

> Legenda: 🔲 TODO · 🟡 EM ANDAMENTO · ✅ FEITO · ⏳ BLOQUEADA. Atualizar + registrar no Changelog ao concluir.

### Pré-requisitos (config)
- **P-1** 🔲 Criar credenciais n8n: `apify` (scoped token), `google_gemini`, `jina`, `firecrawl`, `browserless` (ver §3).
- **P-2** 🔲 Decidir/instalar nodes: HTTP cru (recomendado p/ Apify+Gemini-rota-B) vs node oficial Apify/Firecrawl.
- **P-3** 🔲 Migration: ajustar tabela `enriquecimento` → colunas `status`, `dossier jsonb`, `raw jsonb`, `claimed_at`, `done_at`, `UNIQUE(contact_id)`. (Validar em `BEGIN; … ROLLBACK;`.)

### Build do subworkflow MARIANA_Pesquisador
- **B-1** 🔲 Criar workflow `MARIANA_Pesquisador` (executeWorkflowTrigger: contact_id, conversation_id, chatwoot_conversation_id, instagram, site, objetivo) + claim `running`.
- **B-2** 🔲 Coleta IG: Apify `instagram-scraper` (`details`+`posts`, resultsLimit 12-15) + `instagram-reel-scraper` (`includeTranscript:true`), async + webhook callback c/ `conversation_id` no payloadTemplate. **Confirmar chave do transcript rodando 1x.**
- **B-3** 🔲 Coleta site (se houver): Jina markdown (home/sobre/serviços) + Browserless screenshot binário.
- **B-4** 🔲 Visão Gemini (rota B / HTTP, temp 0, JSON estrito, mediaResolution low): Analyze Image por post, Analyze Video por reel, Analyze Image no screenshot do site. Prompt anti-alucinação ([ILEGÍVEL]/[INFERIDO]).
- **B-5** 🔲 Persistir cru (`enriquecimento.raw`).
- **B-6** 🔲 Síntese Claude Sonnet 4.6 (temp 0, Structured Output Parser, schema §6) ← dados CRUS literais.
- **B-7** 🔲 (R2.5) Eval/debug pass do dossiê.
- **B-8** 🔲 Gravar `enriquecimento.dossier` + `conversation_summaries.summary` + status `done`.
- **B-9** 🔲 (R2.7) Entrega proativa: chamar MARIANA_Agent c/ input sintético → fragmentar → enviar (janela 24h).

### Integração no fluxo principal
- **I-1** 🔲 (R2.6) Gatilho no Inbound: após Upsert Profile, se `instagram` novo e sem dossiê → Execute Sub-workflow (`waitForSubWorkflow:false`) → MARIANA_Pesquisador. Idempotente.
- **I-2** 🔲 Webhook trigger dedicado (Padrão B) p/ callbacks Apify/Firecrawl.
- **I-3** 🔲 (R2.1) Reescrita do prompt da Mariana: abre pedindo @IG/site+objetivo; usa o dossiê (summary) p/ adaptar/conectar nicho→serviços; nunca recita; gracioso quando dossiê ainda não chegou.

### Acoplado (Rodada 2 — fora do PESQUISADOR mas dependente)
- **A-1** 🔲 (R2.8) Qualificação por estados (desqualificado / agenda / follow-up); aposentar `mark_qualified` agent-driven.
- **A-2** 🔲 (R2.9) Aposentar/realinhar `update_summary` (fonte do summary agora é o PESQUISADOR).
- **A-3** 🔲 (R2.10) Humanização (delays/pausas; typing fora — Chatwoot v4.13 não propaga).

---

## Changelog
> Formato: `YYYY-MM-DD — <task id> — o que foi feito · nós/arquivos/migrations · como verificou`.
- **2026-06-05 — pesquisa Apify aprofundada (6 subagentes)** — §4.1 reescrita com doc viva verificada: MCP é bloqueante/sem-webhook (não serve); usar node oficial `@apify/n8n-nodes-apify` (Run Actor `Wait=false` + trigger "Actor Run Finished") ou HTTP cru; credencial = API token (não MCP OAuth2); webhook `payloadTemplate` carrega `conversation_id` + dedup por `X-Apify-Webhook-Dispatch-Id` + ack 30s + sem HMAC; actors IG são PPR ($1.50/$2.30–2.60/1k), `includeTranscript` cobra por minuto, driver de custo = proxy residencial ~$8/GB, tetos via `maxItems`/`maxTotalChargeUsd`; ⚠️ confirmar chave do `transcript` do reel-scraper rodando 1x. · Verif: 6 subagentes em docs.apify.com/api/sdk/platform/permissions/mcp + store + `mcp__n8n-mcp__search_nodes` (confirmou que só o node MCP está instalado).
- **2026-06-05 — P-1 — credenciais criadas pelo dono** (verificado via `list_credentials`): `apify` KaHVkNBYRL9Zyhtg (httpHeaderAuth), `google_gemini` J2LCeeVo0mVNlP4M (googlePalmApi), `jina` odlNzlPoQpQ7VK97, `firecrawl` ZCDsGopSimcehIiK (httpHeaderAuth), `browserless` j8Rc3ZZ3sn0j8wM8 (httpQueryAuth).
- **2026-06-05 — P-3 — migration `enriquecimento` aplicada** em prod: + colunas `status` (default 'pending'), `dossier` jsonb, `dossier_text` text, `raw` jsonb, `claimed_at`, `done_at`. · Verif: `BEGIN;…ROLLBACK;` + re-SELECT das 13 colunas finais.
- **2026-06-05 — B (live-test #1, exec 1826) — 2 bugs achados** (subagente background, handle `narte___`): **(A)** credencial `apify` rejeitada (`user-or-token-not-found`) → dono precisa verificar token/`Bearer`; **(B)** `Synthesize` "invalid syntax" (escape de JSON na expressão — bug meu). Transcript-key e fetch-de-vídeo-Gemini **não testáveis** (Apify não trouxe dado). **Corrigido (B + hardening):** `Synthesize` agora usa `Build Synthesis Body` (Code, JS limpo) → `jsonBody={{ $json.bodyStr }}`; novo `Collected OK?` (IF) → `Mark Failed` se coleta vazia (não persiste lixo, não fica preso em `running`); `Assemble` extrai/parseia o JSON do Gemini (`parts[0].text` sem fences). Workflow agora 17 nós. **Pendente:** dono corrigir credencial `apify` → re-test (que valida transcript + fetch Gemini).
- **2026-06-05 — B (v1 esqueleto) — `MARIANA_Pesquisador` criado** (id `AWIOpghz2rEgg1Y9`, **inativo**, 14 nós, IG-only): `On Pesquisador Call → Prep → Claim Running → Apify Profile/Posts/Reels (run-sync, detached) → Build Media Lists → Gemini Images → Gemini Reels → Assemble → Persist Raw → Synthesize (Claude HTTP, temp 0, JSON) → Persist Dossier → Save Dossier (enriquecimento.dossier + conversation_summaries.summary)`. Credenciais reais ligadas. · Verif: re-GET (cadeia 14/14 + credenciais). **NÃO live-run ainda.** Pendente: ativar + 1 @handle de teste; confirmar chave `transcript` do reel; confirmar fetch de vídeo do IG pelo Gemini (CDN pode bloquear → talvez baixar+upload); site (Jina/Browserless) + entrega proativa (B-9) entram após R2.1 (prompt).
