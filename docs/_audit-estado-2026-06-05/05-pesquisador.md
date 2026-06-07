# Auditoria de Estado — MARIANA_Pesquisador (enriquecimento / dossiê)

> Data: 2026-06-05 · Fonte: workflow VIVO no n8n (`GET /api/v1/workflows/AWIOpghz2rEgg1Y9`), execuções REST, e schema real do Supabase (psql). Docs de referência lidos: `PESQUISADOR-BUILD-SPEC.md`, `TASKS-RODADA2-AGENTE-ENRIQUECIMENTO.md` (são o "deveria ser", NÃO fonte de verdade).
> Alvo: `MARIANA_Pesquisador` (id `AWIOpghz2rEgg1Y9`).
> **Veredito do dono ("muito ruim e longe do que deveria ser") confirmado tecnicamente.** O workflow nunca rodou na sua forma atual, diverge da própria spec em ~todos os pilares (async, paralelismo, idempotência two-phase, contrato anti-alucinação, visão por-item, site, entrega proativa) e **não está plugado em lugar nenhum** — não há gatilho.

---

## 0. TL;DR (os 5 fatos)

1. **Topologia = cadeia LINEAR síncrona de 17 nós** (não há paralelismo, não há webhook callback, não há sub-workflows). Apify é chamado via `run-sync-get-dataset-items` (BLOQUEANTE, até 290s por chamada × 3 = até ~14,5 min de bloqueio).
2. **Ninguém dispara este workflow.** Grep em TODOS os 16 workflows da instância: a única referência a `AWIOpghz2rEgg1Y9` está dentro do próprio Pesquisador (self-refs). O Inbound (`LscWE6oIDXmHEByT`) tem os nós `Extract Profile → Upsert Profile → Load Profile` mas **nenhum `Execute Sub-workflow`** apontando pro Pesquisador. R2.6/I-1 (gatilho determinístico) **não existe**.
3. **Nunca rodou em produção.** Histórico de execuções: **1 execução total** (id 1826), `mode=manual`, `status=error`. E essa execução é de uma **versão ANTERIOR** (tinha nó `TEST Manual Trigger`, hoje removido; `Synthesize` ligado direto em `Persist Raw` com expressão inline que deu "invalid syntax"). **A versão atual de 17 nós — com `Build Synthesis Body` + `Collected OK?` + `Mark Failed` — JAMAIS foi executada (0 execuções).**
4. **Status real: `active:true` no n8n, MAS `triggerCount:0`.** "Ativo" aqui é inócuo — o único trigger é um `executeWorkflowTrigger` (sub-workflow), que só roda quando alguém o chama via `Execute Sub-workflow`. Como ninguém chama, "ativo" não significa "rodando". O doc raiz que diz "inativo" está se referindo ao **estado funcional** (não processa tráfego), e está **correto na prática**; o flag `active` no n8n está `true` mas é irrelevante para um sub-workflow sem caller. → **Não há contradição real: ele está ligado mas órfão.**
5. **A tabela `enriquecimento` está VAZIA (0 linhas) e `conversation_summaries` também não recebe nada deste fluxo** — coerente com "nunca persistiu um dossiê".

---

## 1. Metadados do workflow (verbatim)

| Campo | Valor |
|---|---|
| `name` | `MARIANA_Pesquisador` |
| `id` | `AWIOpghz2rEgg1Y9` |
| `active` | `true` |
| `triggerCount` | `0` |
| `createdAt` | `2026-06-05T17:44:39.993Z` |
| `updatedAt` | `2026-06-05T17:57:07.649Z` |
| `nodes` | 17 |
| `tags` | `[]` |

`settings`: `executionOrder:v1`, `timezone:America/Sao_Paulo`, `saveDataErrorExecution:all`, `saveDataSuccessExecution:all`, `saveManualExecutions:true`, `binaryMode:separate`, `callerPolicy:workflowsFromSameOwner`, `availableInMCP:true`.

> ⚠️ `availableInMCP:true` no settings → ao fazer PUT pela REST, lembrar do gotcha de filtrar `settings` (extras dão HTTP 400).

---

## 2. Topologia (arquitetura atual = LINEAR, single-thread)

```
On Pesquisador Call (executeWorkflowTrigger)
  → Prep (Code: normaliza handle)
  → Claim Running (Postgres: UPSERT enriquecimento status=running)
  → Apify Profile (HTTP run-sync, resultsType=details)
  → Apify Posts   (HTTP run-sync, resultsType=posts, limit 12)
  → Apify Reels   (HTTP run-sync, reel-scraper, includeTranscript)
  → Build Media Lists (Code: extrai URLs de img/vídeo → CSV)
  → Gemini Images (googleGemini image/analyze, inputType=url)
  → Gemini Reels  (googleGemini video/analyze, inputType=url)
  → Assemble (Code: junta perfil+posts+reels+visão → raw + collected_ok)
  → Persist Raw (Postgres: UPDATE enriquecimento.raw)
  → Collected OK? (IF: collected_ok === true)
        ├─ TRUE  → Build Synthesis Body (Code: monta body Claude)
        │            → Synthesize (HTTP api.anthropic.com/v1/messages)
        │            → Persist Dossier (Code: parseia JSON do Claude → dossier_text)
        │            → Save Dossier (Postgres: UPDATE enriquecimento.dossier + UPSERT conversation_summaries)
        └─ FALSE → Mark Failed (Postgres: UPDATE enriquecimento status=failed)
```

**Arquitetura comparada à spec (§5 do BUILD-SPEC):**
| Pilar da spec | Spec pretendido | Estado atual |
|---|---|---|
| Coleta IG | Apify **async** (`POST /runs`, `Wait=false`) + **webhook callback** carregando `conversation_id` no `payloadTemplate` | ❌ `run-sync-get-dataset-items` **BLOQUEANTE** (sem webhook, sem `conversation_id` no callback) |
| Paralelismo | IG ∥ site em **sub-workflows separados** | ❌ tudo **sequencial** num único workflow (n8n roda topo→baixo) |
| Site (conteúdo) | Jina Reader (home/sobre/serviços) + Firecrawl fallback | ❌ **ausente** (nenhum nó de site) |
| Site (visual) | Browserless screenshot → Gemini | ❌ **ausente** |
| Visão | Gemini **por-item** (1 chamada/post, 1/reel), rota HTTP crua com `responseSchema`+`temperature:0`+`mediaResolution:LOW` | ⚠️ Gemini **batch** (todas imgs numa chamada via CSV; todos reels numa chamada) via **node** (sem `responseSchema`, sem `temperature:0`, sem `mediaResolution`) |
| Idempotência | two-phase claim (só dispara se não houver `done`/`running` recente) | ⚠️ `Claim Running` faz UPSERT `running` **incondicional** — sem checar estado anterior (a decisão de "não disparar de novo" teria de morar no caller, que não existe) |
| Contrato anti-alucinação | schema estrito §6 (`coleta`, `fontes` por afirmação, `[INFERIDO]`/`[ILEGÍVEL]`), Structured Output Parser + `autoFix` | ⚠️ prompt pede JSON, mas **sem schema forçado**, sem parser, sem `responseSchema`; campo `fontes` é só uma key textual livre |
| Eval/debug pass (R2.5) | passo de verificação confirmado/inferido antes de entregar | ❌ **ausente** |
| Entrega proativa (R2.7/B-9) | chamar MARIANA_Agent com input sintético → fragmentar → enviar (janela 24h) | ❌ **ausente** (grava no banco e morre; ninguém avisa o lead nem injeta no agente proativamente) |
| Disparo (R2.6/I-1) | Inbound, após Upsert Profile, dispara `Execute Sub-workflow waitForSubWorkflow:false` | ❌ **ausente** (workflow órfão) |

**Resumo:** o que existe é **um esqueleto IG-only, síncrono, single-thread, não-plugado**. A spec descreve um sistema async/paralelo/com-callback/com-entrega-proativa. O atual implementa ~30% da espinha (coleta IG + visão batch + síntese) e **0% da orquestração** (async, paralelo, idempotência real, gatilho, entrega).

---

## 3. Cada nó VERBATIM (origem de cada input rastreada)

### 3.1 `On Pesquisador Call` — `executeWorkflowTrigger` v1
Inputs declarados (workflowInputs.values): `contact_id`, `conversation_id`, `chatwoot_conversation_id`, `instagram`, `site`, `objetivo`.
→ **Bate com a assinatura da spec (B-1).** Mas como ninguém chama, esses campos nunca chegam preenchidos em prod.

### 3.2 `Prep` — Code v2
```js
const t=$('On Pesquisador Call').first().json;
let h=(t.instagram||'').trim();
h=h.replace(/^https?:\/\/(www\.)?instagram\.com\//i,'').replace(/^@/,'').replace(/\/.*$/,'').trim();
return [{ json: { contact_id:t.contact_id, conversation_id:t.conversation_id, chatwoot_conversation_id:t.chatwoot_conversation_id, objetivo:t.objetivo||'', site:t.site||'', handle:h, profileUrl:'https://www.instagram.com/'+h+'/' } }];
```
- **Origem:** lê do trigger. OK. Normaliza handle (tira `@`, URL, querystring). `site` é carregado mas **nunca usado** depois (não há etapa de site).

### 3.3 `Claim Running` — Postgres v2.6 (cred `supabase`)
```sql
INSERT INTO public.enriquecimento (contact_id, status, claimed_at, last_run_at)
VALUES ($1::uuid,'running',now(),now())
ON CONFLICT (contact_id) DO UPDATE SET status='running', claimed_at=now(), last_run_at=now();
```
`queryReplacement`: `={{ [ $json.contact_id ] }}` (array — correto, sem gotcha de vírgula).
- **Schema confirmado:** `enriquecimento` tem PK em `contact_id` → `ON CONFLICT (contact_id)` é **válido** (testado: constraint `enriquecimento_pkey PRIMARY KEY (contact_id)` existe). ✅
- **Mas:** é claim **incondicional** (`status='running'` sempre). Não é o two-phase da spec (não verifica se já há `done`/`running` recente). Idempotência depende inteiramente do caller — que não existe.

### 3.4 `Apify Profile` — HTTP v4.4 (cred `apify` httpHeaderAuth, id `KaHVkNBYRL9Zyhtg`)
- URL: `=https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items?maxItems=30`
- Method POST · `genericCredentialType` / `httpHeaderAuth`
- `jsonBody`: `={{ JSON.stringify({ directUrls:[ $('Prep').first().json.profileUrl ], resultsType:'details' }) }}`
- `options`: `response.neverError:true`, `timeout:290000`
- **⚠️ run-sync-get-dataset-items = BLOQUEANTE.** Não é o `POST /runs` async da spec. Espera o run terminar dentro do timeout de 290s.

### 3.5 `Apify Posts` — HTTP v4.4 (cred `apify`)
- URL idêntica (`apify~instagram-scraper/run-sync-get-dataset-items?maxItems=30`)
- `jsonBody`: `={{ JSON.stringify({ directUrls:[ $('Prep').first().json.profileUrl ], resultsType:'posts', resultsLimit:12, addParentData:false }) }}`
- mesmas options (neverError, timeout 290000).

### 3.6 `Apify Reels` — HTTP v4.4 (cred `apify`)
- URL: `=https://api.apify.com/v2/acts/apify~instagram-reel-scraper/run-sync-get-dataset-items?maxItems=30`
- `jsonBody`: `={{ JSON.stringify({ username:[ $('Prep').first().json.handle ], resultsLimit:5, includeTranscript:true, includeDownloadedVideo:false }) }}`
- mesmas options.
- ⚠️ `maxItems=30` no query mas `resultsLimit:5` no body — desalinhados (não quebra, mas o teto efetivo é 5).
- ⚠️ `includeTranscript:true` é **cobrado por minuto de áudio** (alerta da spec). A chave de retorno do transcript (string vs `{full_text,segments}`) **continua não confirmada** (ver §6).

> **Os 3 Apify em SÉRIE, bloqueantes:** no pior caso 3×290s = ~14,5 min preso. Cada um cobra proxy residencial mesmo se o handle for inválido. Run que falha **ainda queima compute+proxy**.

### 3.7 `Build Media Lists` — Code v2
```js
function arr(ref){ try{ const a=$(ref).all().map(i=>i.json); if(a.length===1 && Array.isArray(a[0])) return a[0]; return a; }catch(e){ return []; } }
const posts=arr('Apify Posts');
const reels=arr('Apify Reels');
const imgs=posts.map(p=>p.displayUrl||(p.images&&p.images[0])).filter(Boolean).slice(0,8);
const vids=reels.map(r=>r.videoUrl).filter(Boolean).slice(0,3);
return [{ json: { postImageUrls: imgs.join(','), reelVideoUrls: vids.join(','), n_imgs:imgs.length, n_vids:vids.length } }];
```
- **Origem:** lê `$('Apify Posts')` e `$('Apify Reels')` (pula o `$json` do nó alimentador `Apify Reels`, mas aqui é legítimo — precisa de ambos). Junta URLs em **CSV** (`imgs.join(',')`). Teto: 8 imgs, 3 reels.
- **⚠️ Produz CSV de URLs** para alimentar o node Gemini em **batch** — design que a spec rejeita (spec quer por-item com schema).

### 3.8 `Gemini Images` — `@n8n/n8n-nodes-langchain.googleGemini` v1.2 (cred `google_gemini` googlePalmApi, id `J2LCeeVo0mVNlP4M`)
- `resource:image`, `operation:analyze`
- `modelId`: `models/gemini-2.5-flash` (pinado — bom)
- `inputType:url`, `imageUrls`: `={{ $json.postImageUrls }}` (a CSV)
- `simplify:true`, `options.maxOutputTokens:1500`
- **prompt (`text`) verbatim** (note o triple-escape `\\\"` no JSON da API — no n8n vira `\"`):
```
Analise estas imagens de posts de Instagram de um negocio. Responda SOMENTE JSON valido: {"identidade_visual":"paleta, estetica, estilo","tipos_de_conteudo":[],"texto_on_screen":"OCR literal; [ILEGIVEL] se nao der","posicionamento":"sinais (premium/popular/tecnico/pessoal)"}. Regras: descreva so o que e factualmente visivel; nunca invente marca/texto; incerto = sufixo ' [INFERIDO]'.
```
- **⚠️ Sem `responseSchema`, sem `temperature:0`, sem `mediaResolution`** (o node analyze não expõe — a spec §4.2 manda usar HTTP cru pra ter isso). Confia em "Responda SOMENTE JSON" no prompt → frágil (retorna com ```json fences, tratado a jusante).
- **⚠️ Batch:** todas as imagens numa só chamada e UM JSON agregado → perde rastreabilidade por-post (não dá pra dizer "post X tem tal coisa"). Spec quer 1 análise/imagem.
- **Comportamento observado (run 1826, input vazio):** retornou JSON **fabricado** `{"identidade_visual":"","tipos_de_conteudo":[],"texto_on_screen":"[ILEGIVEL]","posicionamento":""}` — ou seja, **com 0 imagens ele ainda inventa a estrutura** em vez de ser pulado. Sem guard de "lista vazia → skip".

### 3.9 `Gemini Reels` — googleGemini v1.2 (cred `google_gemini`)
- `resource:video`, `operation:analyze`, `modelId:models/gemini-2.5-flash`
- `inputType:url`, `videoUrls`: `={{ $('Build Media Lists').first().json.reelVideoUrls }}` (CSV; **pula pra trás** pro Build Media Lists em vez de `$json` — aqui defensável porque o nó anterior é `Gemini Images` que não carrega a lista de vídeos)
- `simplify:true`, `options.maxOutputTokens:2000`
- **prompt verbatim:**
```
Analise estes reels. Responda SOMENTE JSON valido: {"reels":[{"transcricao":"fala literal pt-BR; '' se nao houver fala; [INAUDIVEL] se nao der","tem_fala":true,"descricao_visual":"o que aparece, sem inventar","tema":""}]}. Regras: so o factualmente presente; nunca invente; incerto = ' [INFERIDO]'.
```
- **⚠️ Crítico não testado:** análise de vídeo via `inputType:url` aponta direto pra **CDN do Instagram**, cujas URLs **expiram** e podem bloquear hotlink do Google. A spec alerta: >20MB ou CDN expirado → precisa `file/upload` (Files API) primeiro. **Isto nunca foi exercido** (Apify nunca trouxe `videoUrl` real). Alto risco de falhar no primeiro lead de verdade.
- Batch (todos reels numa chamada). Mesmo problema de rastreabilidade/sem-schema do Images.

### 3.10 `Assemble` — Code v2
```js
function arr(ref){ try{ const a=$(ref).all().map(i=>i.json); if(a.length===1 && Array.isArray(a[0])) return a[0]; return a; }catch(e){ return []; } }
function gem(node){ try{ const o=$(node).first().json; let t=(o.content&&o.content.parts&&o.content.parts[0]&&o.content.parts[0].text)||o.text||o.output||''; if(typeof t!=='string') return t; t=t.replace(/```json/gi,'').replace(/```/g,'').trim(); try{ return JSON.parse(t); }catch(e){ return t; } }catch(e){ return null; } }
const prof=arr('Apify Profile')[0]||{};
const posts=arr('Apify Posts').filter(p=>!p.error).map(p=>({caption:p.caption,type:p.type,likes:p.likesCount,ts:p.timestamp,hashtags:p.hashtags}));
const reels=arr('Apify Reels').filter(r=>!r.error).map(r=>({caption:r.caption,views:r.videoViewCount,ts:r.timestamp,transcript:r.transcript||null}));
const collected_ok = !!(prof && prof.username);
const raw={ perfil:{username:prof.username,fullName:prof.fullName,biography:prof.biography,followers:prof.followersCount,posts:prof.postsCount,externalUrl:prof.externalUrl,categoria:prof.businessCategoryName,verified:prof.verified}, posts, reels, visao_imagens:gem('Gemini Images'), visao_reels:gem('Gemini Reels') };
return [{ json: { contact_id:$('Prep').first().json.contact_id, chatwoot_conversation_id:$('Prep').first().json.chatwoot_conversation_id, objetivo:$('Prep').first().json.objetivo, collected_ok, raw } }];
```
- **Origem:** lê Apify Profile/Posts/Reels (laterais) + parseia saídas Gemini (`gem()` tira fences e faz `JSON.parse`) + `$('Prep')` pra ids/objetivo. Bem feito o parse defensivo.
- `collected_ok` = só verdadeiro se `prof.username` existe → **gate honesto** (se Apify falhou, marca false). ✅ É o que salvou o run 1826 de persistir lixo de dossiê (mas ainda gastou Gemini à toa).
- ⚠️ `conversation_id` (interno) **não** é propagado adiante — só `chatwoot_conversation_id` e `contact_id`. Para entrega proativa futura precisaria do `conversation_id` também.
- Lê `r.transcript` **assumindo a chave `transcript`** — não confirmado contra retorno real do reel-scraper.

### 3.11 `Persist Raw` — Postgres v2.6 (cred `supabase`)
```sql
UPDATE public.enriquecimento SET raw=$2::jsonb, last_run_at=now() WHERE contact_id=$1::uuid;
```
`queryReplacement`: `={{ [ $json.contact_id, JSON.stringify($json.raw) ] }}` (array — correto; `JSON.stringify` com vírgulas está protegido pela forma array). ✅

### 3.12 `Collected OK?` — IF v2
- Condição única: `={{ $('Assemble').first().json.collected_ok }}` `boolean` `is true`. (typeValidation `loose`.)
- TRUE → `Build Synthesis Body`; FALSE → `Mark Failed`.
- ✅ Decisão correta: não sintetiza sobre coleta vazia. (Adicionado na correção pós-1826.)

### 3.13 `Build Synthesis Body` — Code v2
```js
const a=$('Assemble').first().json;
const sys="Voce e um estrategista senior de marketing digital da Agencia Alma. Com base EXCLUSIVAMENTE nos dados coletados, produza um dossie que permita a uma SDR demonstrar entendimento genuino do negocio do lead e conectar com os servicos da Alma (conteudo/social, trafego pago, tecnologia/IA, automacao). Retorne SOMENTE JSON valido com as chaves: business_summary (max 3 frases), content_strategy, visual_identity, positioning, gaps_detected (array), agency_opportunities (array), conversation_hooks (array), fontes (objeto). REGRA ABSOLUTA: baseie-se APENAS nos dados fornecidos. Faltou dado = nao identificado. NUNCA invente caracteristicas do negocio.";
const body={ model:'claude-sonnet-4-6', max_tokens:1500, temperature:0, system:sys, messages:[{ role:'user', content:'Objetivo do lead: '+(a.objetivo||'(nao informado)')+'\n\nDADOS COLETADOS (JSON):\n'+JSON.stringify(a.raw) }] };
return [{ json: { bodyStr: JSON.stringify(body), contact_id: a.contact_id } }];
```
- **Este é o "prompt de síntese" (system prompt do Claude) — íntegro acima.** Monta o body como string (`bodyStr`) pra driblar o escape de expressão que estourou no run 1826.
- ✅ `temperature:0`, `model:'claude-sonnet-4-6'`. Passa o objetivo do lead + raw JSON.
- **⚠️ Fraquezas do prompt de síntese (centro do "muito ruim"):**
  - **Sem schema forçado / sem `tool_use`/`response_format`** → confia em "Retorne SOMENTE JSON". `Persist Dossier` tem de regex-extrair `{...}` como fallback. Frágil.
  - **`fontes` pedido como "objeto" genérico** — não exige `confirmado|inferido|visual_inference` **por afirmação** (o coração do contrato anti-alucinação da spec §6 e das skills do dono). Não há `coleta` (instagram/site/coletado_em/posts_analisados). Não há instrução de `[INFERIDO]`/`[ILEGÍVEL]` na síntese (só nos prompts Gemini).
  - **`max_tokens:1500`** é apertado pra 8 chaves + arrays + fontes por-afirmação — risco de truncar JSON (→ parse falha → `Persist Dossier` cai no `{raw_text}`).
  - Não recebe `instagram`/`site`/contagens → o dossiê não consegue preencher `coleta` nem datar a evidência.
  - É **um único passe** — não há o **Eval/debug pass (R2.5)** que a spec exige antes de entregar.

### 3.14 `Synthesize` — HTTP v4.4 (cred `anthropic` anthropicApi, id `BEJJve3Q6xPSO3hI`)
- URL `https://api.anthropic.com/v1/messages` · `predefinedCredentialType` `anthropicApi`
- header `anthropic-version: 2023-06-01`
- `jsonBody`: `={{ $json.bodyStr }}` (a string montada pelo nó anterior — driblou o bug de escape)
- `options.response.neverError:true`, `timeout:120000`.
- ⚠️ `neverError:true` → se a API Anthropic devolver erro (4xx/5xx/overload), o fluxo **segue** com corpo de erro; `Persist Dossier` então grava `{raw_text: <html/erro>}` como "dossiê". Não há checagem de `resp.type==='error'`.

### 3.15 `Persist Dossier` — Code v2
```js
const resp=$('Synthesize').first().json;
let txt=''; try{ txt=resp.content[0].text; }catch(e){ txt=''; }
let dossier=null; try{ dossier=JSON.parse(txt); }catch(e){ const m=txt.match(/\{[\s\S]*\}/); if(m){ try{dossier=JSON.parse(m[0]);}catch(_){}} }
const dt = dossier ? [dossier.business_summary, dossier.content_strategy, dossier.positioning, (dossier.conversation_hooks||[]).join(' | ')].filter(Boolean).join('\n') : (txt||'');
return [{ json: { contact_id:$('Assemble').first().json.contact_id, dossier: dossier||{raw_text:txt}, dossier_text: dt } }];
```
- Extrai `content[0].text`, tenta `JSON.parse`, fallback regex `{...}`. `dossier_text` = concatenação de business_summary + content_strategy + positioning + hooks (este é o texto que vai pro `summary` injetado na Mariana).
- ⚠️ Se a síntese falhou/erro → `dossier={raw_text: txt}` e `dossier_text = txt` (cru). **Persiste assim mesmo** (sem gate de qualidade aqui). `visual_identity`, `gaps_detected`, `agency_opportunities`, `fontes` **não entram** no `dossier_text` — então o "summary" que a Mariana recebe perde justamente gaps/oportunidades/evidência.

### 3.16 `Save Dossier` — Postgres v2.6 (cred `supabase`)
```sql
UPDATE public.enriquecimento SET dossier=$2::jsonb, dossier_text=$3, status='done', done_at=now() WHERE contact_id=$1::uuid;
INSERT INTO public.conversation_summaries (contact_id, summary, updated_at)
VALUES ($1::uuid, $3, now())
ON CONFLICT (contact_id) DO UPDATE SET summary=EXCLUDED.summary, updated_at=now();
```
`queryReplacement`: `={{ [ $json.contact_id, JSON.stringify($json.dossier), $json.dossier_text ] }}` (array — correto).
- **Schema confirmado (testado via BEGIN…ROLLBACK):** `conversation_summaries` tem PK em `contact_id` (ON CONFLICT válido) e `turn_range_start`/`turn_range_end` são NOT NULL **mas têm DEFAULT 0** → o INSERT que omite essas colunas **NÃO crasha**. ✅ (Testei o INSERT exato; rodou `INSERT 0 1`.)
- Grava `dossier_text` em `conversation_summaries.summary` → é o que o Inbound injeta no prompt da Mariana. Coerente com a filosofia (summary = dossiê de contexto).
- ⚠️ Os dois statements num só `executeQuery`: como `status='done'` está no 1º, mesmo que o 2º falhasse a marca de done já teria sido enviada na mesma transação implícita (n8n manda como uma query multi-statement; se o 2º falha o 1º faz rollback — então ou grava os dois ou nenhum, OK).

### 3.17 `Mark Failed` — Postgres v2.6 (cred `supabase`)
```sql
UPDATE public.enriquecimento SET status='failed', done_at=now() WHERE contact_id=$1::uuid;
```
`queryReplacement`: `={{ [ $('Assemble').first().json.contact_id ] }}`.
- ✅ Tira o lead do estado `running` quando a coleta veio vazia. Bom (evita "preso em running").
- ⚠️ Só cobre o ramo `collected_ok=false`. **Falhas DEPOIS** (Synthesize/Persist) **não** têm `Mark Failed` → se `Synthesize` desse erro real (sem neverError) ou `Persist Dossier`/`Save Dossier` quebrasse, o lead ficaria **preso em `running` pra sempre** (sem TTL, sem error workflow neste WF). Não há `errorWorkflow` setado nos settings.

---

## 4. Quem dispara / roda em prod? (R2.6 / I-1)

- **Grep exaustivo:** varri os 16 workflows da instância via REST procurando `AWIOpghz2rEgg1Y9`. **Única ocorrência = dentro do próprio Pesquisador** (5 self-refs: id do WF + nós). **Nenhum outro workflow o referencia.**
- **Inbound (`LscWE6oIDXmHEByT`):** tem `Extract Profile → Upsert Profile → Load Profile → Mirror Profile to Chatwoot`. Os 3 nós `executeWorkflow` do Inbound apontam para: `MARIANA_Agent` (`0DrLHqMpX4m9dsbH`), `MARIANA_Tool_Chatwoot_Sync` (`IEwWtUlgZb98zZnQ`) ×2 — **nenhum** pro Pesquisador. → o gatilho R2.6/I-1 **não existe**.
- **Tool_DB (`OXuKcweyFmoKLN6v`):** só tem `On DB Tool Call` (trigger). Nada chama o Pesquisador.
- **Execuções:** `GET /executions?workflowId=AWIOpghz2rEgg1Y9` → **1 execução total**, id **1826**, `mode=manual`, `status=error`, em `2026-06-05T17:52`. Essa execução é de **versão anterior** (runData inclui nó `TEST Manual Trigger`, e `Synthesize` veio de `Persist Raw` com `JSON.stringify` inline → erro "invalid syntax"). A **versão atual (17 nós)** tem `updatedAt 17:57` > execução `17:52` → **a topologia atual nunca foi executada (0 vezes).**
- **Run 1826, o que aconteceu de fato:**
  - `Apify Profile/Posts/Reels` retornaram **erro de credencial**: `{"error":{"type":"user-or-token-not-found","message":"User was not found or authentication token is not valid"}}` → Apify trouxe **zero dados**.
  - `Build Media Lists` → `postImageUrls:"" reelVideoUrls:"" n_imgs:0 n_vids:0`.
  - `Gemini Images` (input vazio) → **fabricou** `{"identidade_visual":"","texto_on_screen":"[ILEGIVEL]",...}` (gastou chamada à toa).
  - `Gemini Reels` (input vazio) → `{"reels":[]}`.
  - `Assemble` → `collected_ok:null`, `perfil:{}`.
  - `Synthesize` → **error "invalid syntax"** (bug de escape da expressão inline — desde então substituído por `Build Synthesis Body`).
- **Conclusão:** **NÃO roda em tráfego real. Nunca foi disparado pelo fato `instagram`. A versão corrigida jamais executou nem uma vez.** Tabela `enriquecimento` = **0 linhas**; `conversation_summaries` não recebeu nada deste fluxo.

### Sobre a contradição "active:true vs doc diz inativo"
- O flag `active:true` no n8n é **funcionalmente inerte** para este WF: o único trigger é `executeWorkflowTrigger` (sub-workflow), que **só roda quando um `Execute Sub-workflow` o invoca**. `triggerCount:0` confirma que não há trigger "ativo" (webhook/cron) próprio. Como **nenhum** workflow o invoca, estar `active` não o faz processar nada.
- O doc raiz que o chama "inativo" descreve o **estado real de operação** (não processa) e está **correto na prática**. Não há divergência material — só um flag ligado num WF órfão. (Recomendação menor: pode deixar `active:false` até estar plugado, pra não confundir; é cosmético.)

---

## 5. Onde persiste (schema real confirmado)

**Tabela `enriquecimento`** (13 colunas, confirmado via `information_schema`):
`contact_id uuid PK` (FK→contacts ON DELETE CASCADE), `meta_ads jsonb`, `google_maps jsonb`, `instagram_graph jsonb`, `sources_attempted jsonb`, `last_run_at timestamptz`, `created_at timestamptz`, `status text default 'pending'`, `dossier jsonb`, `dossier_text text`, `raw jsonb`, `claimed_at timestamptz`, `done_at timestamptz`.
- O Pesquisador escreve: `status`, `claimed_at`, `last_run_at` (Claim) → `raw` (Persist Raw) → `dossier`, `dossier_text`, `done_at` (Save Dossier) / `status=failed` (Mark Failed).
- Colunas `meta_ads`/`google_maps`/`instagram_graph`/`sources_attempted` = **resíduos do stub antigo**, nunca tocadas por este WF.
- **Estado atual: 0 linhas** (GROUP BY status retornou vazio) → nunca persistiu.

**Tabela `conversation_summaries`** (5 colunas): `contact_id uuid PK` (FK→contacts), `summary text NOT NULL`, `turn_range_start int NOT NULL default 0`, `turn_range_end int NOT NULL default 0`, `updated_at timestamptz NOT NULL`.
- Save Dossier faz UPSERT `(contact_id, summary, updated_at)` → `summary = dossier_text`. **Funciona** (defaults cobrem turn_range). ✅
- ⚠️ Conflito de fonte (R2.9): a tool agent-driven `update_summary` (no Tool_DB) também escreve em `conversation_summaries.summary`. Se ambas viverem, **duas fontes brigam** pelo mesmo campo. A spec já prevê aposentar `update_summary` — ainda não feito.

---

## 6. Por que está "muito ruim" — problemas concretos (priorizado)

### P0 — Quebra o propósito / não funciona de ponta a ponta
1. **Não está plugado (R2.6/I-1 ausente).** Workflow órfão: nada o dispara. Hoje é código morto. **Sem isto, todo o resto é teórico.**
2. **Nunca rodou na forma atual (0 execuções da v17).** A única execução foi de versão anterior e falhou por credencial + bug de escape. → **comportamento real desconhecido** (transcript-key, fetch de vídeo Gemini, parse da síntese: tudo não validado em dado real).
3. **Credencial `apify` retornou `user-or-token-not-found`** no único teste. Se ainda não corrigida, a coleta inteira retorna vazio → `collected_ok=false` → `Mark Failed` → dossiê nunca nasce. (Changelog diz "dono precisa verificar token/Bearer" — pendente.)
4. **Arquitetura SÍNCRONA bloqueante** (`run-sync-get-dataset-items` ×3 em série, timeout 290s cada). A spec é categórica: **async + webhook callback** com `conversation_id` no `payloadTemplate`. O modelo atual: (a) pode prender a execução por ~14min; (b) não tem como entregar proativamente depois (não há callback); (c) acoplado num WF só, impossível paralelizar IG∥site.

### P1 — Qualidade do dossiê (o "longe do que deveria ser")
5. **Contrato anti-alucinação fraco na SÍNTESE.** O prompt de `Build Synthesis Body` pede JSON com 8 chaves mas: **sem schema forçado** (sem `tool_use`/`response_format` da Anthropic), **`fontes` não exige confirmado/inferido/visual_inference por afirmação**, **sem `coleta`** (instagram/site/coletado_em/posts_analisados), **sem instrução `[INFERIDO]`/`[ILEGÍVEL]`** na síntese. É exatamente o rigor das skills do dono que falta. (Spec §6 define o schema correto — não implementado.)
6. **Visão Gemini em BATCH e sem rigor.** Todas as imagens numa chamada (CSV) → 1 JSON agregado → **perde rastreabilidade por-post**. Node `analyze` **não tem `temperature:0`, `responseSchema`, nem `mediaResolution`** → JSON best-effort com fences (a spec manda rota HTTP crua pra forçar isso). Com lista vazia, **fabrica estrutura** em vez de pular.
7. **`max_tokens:1500` na síntese** — apertado pra 8 chaves + arrays + fontes por-afirmação → risco de **truncar o JSON** → parse falha → grava `{raw_text}` cru como "dossiê".
8. **`dossier_text` perde metade do dossiê.** Só concatena business_summary+content_strategy+positioning+hooks. **`visual_identity`, `gaps_detected`, `agency_opportunities`, `fontes` NÃO vão pro `summary`** que a Mariana lê → o agente não recebe gaps/oportunidades/evidência (o mais acionável).
9. **Sem Eval/debug pass (R2.5).** Síntese de um passe só; nada valida "cada afirmação tem âncora / remove inferência sem base" antes de gravar.
10. **Site totalmente ausente** (Jina + Firecrawl + Browserless). `Prep` carrega `site` e ninguém usa. Dossiê é IG-only → cego a posicionamento/serviços declarados no site e à coerência feed↔site.

### P2 — Robustez / fluxo / observabilidade
11. **Fetch de vídeo do Gemini via URL de CDN do IG** = risco alto não testado (URLs expiram / hotlink bloqueado). Spec prevê `file/upload` (Files API) — não implementado.
12. **`includeTranscript:true`** cobra por minuto de áudio e a **chave de retorno do transcript nunca foi confirmada** (`Assemble` assume `r.transcript`). Pode vir vazio/objeto e o "transcript" no raw fica `null` silenciosamente.
13. **`neverError:true` em todos os HTTP** (3 Apify + Synthesize) mascara falhas: corpo de erro entra como "dado", e Synthesize pode gravar HTML/erro como dossiê (sem checar `resp.type==='error'`).
14. **`Mark Failed` só cobre coleta-vazia.** Falha em Synthesize/Persist deixa o lead **preso em `running`** (sem TTL/recovery, sem `errorWorkflow` no WF). Não há two-phase que "re-claime" após N segundos.
15. **Idempotência não é two-phase.** `Claim Running` faz `running` incondicional; a decisão de "não re-disparar" teria de morar no caller inexistente → quando plugarem ingênuo, **dispara a cada msg** (a spec exige idempotente 1×/lead).
16. **`conversation_id` interno não propaga** até o fim (só `chatwoot_conversation_id`/`contact_id`) → entrega proativa futura (que chama MARIANA_Agent / posta no Chatwoot) fica sem um id que pode precisar.
17. **`maxItems=30` (query) vs `resultsLimit:5/12` (body)** desalinhados nos Apify — efetivo é o menor; confunde e o teto de cobrança não é o que parece.
18. **Sem entrega proativa (R2.7/B-9).** Grava no banco e morre. A peça central do produto ("voltei, dei uma olhada…") não existe — nem chamada ao MARIANA_Agent, nem POST no Chatwoot, nem trato de janela 24h/HSM.

---

## 7. Gap vs PESQUISADOR-BUILD-SPEC.md (o "deveria ser")

| # | Spec (deveria ser) | Atual | Status |
|---|---|---|---|
| B-1 | Trigger com 6 campos + claim running | ✅ trigger ok; claim **não** two-phase | 🟡 parcial |
| B-2 | Apify **async** + **webhook callback** c/ `conversation_id`; confirmar chave transcript | ❌ `run-sync` bloqueante, sem webhook; transcript não confirmado | 🔴 diverge |
| B-3 | Site: Jina markdown + Browserless screenshot | ❌ ausente | 🔴 falta |
| B-4 | Visão Gemini **rota HTTP** temp0 + `responseSchema` + `mediaResolution:LOW`, **por-item** | ⚠️ node batch, sem schema/temp/mediaResolution | 🔴 diverge |
| B-5 | Persistir cru (`enriquecimento.raw`) | ✅ `Persist Raw` | 🟢 ok |
| B-6 | Síntese Claude temp0 + **Structured Output Parser** (schema §6) | ⚠️ Claude temp0 ok; **sem schema forçado**, contrato fraco | 🟡 parcial |
| B-7 | Eval/debug pass (R2.5) | ❌ ausente | 🔴 falta |
| B-8 | Gravar dossier + summary + status done | ✅ `Save Dossier` (mas `dossier_text` incompleto) | 🟡 parcial |
| B-9 | **Entrega proativa** (chama Agent → fragmenta → envia, janela 24h) | ❌ ausente | 🔴 falta |
| I-1 | **Gatilho no Inbound** (após Upsert Profile, sub-WF `waitForSubWorkflow:false`) | ❌ ausente | 🔴 falta |
| I-2 | Webhook trigger dedicado (Padrão B) p/ callbacks | ❌ ausente | 🔴 falta |
| I-3 | Reescrita do prompt da Mariana (usa o summary) | fora deste WF (R2.1) | ⏳ |
| §6 | Contrato dossiê: `coleta`, `fontes` por-afirmação, `[INFERIDO]`/`[ILEGÍVEL]` | ❌ não implementado | 🔴 falta |
| Idemp. | two-phase claim (não dispara se done/running recente) | ❌ claim incondicional | 🔴 diverge |

**Síntese do gap:** o atual cobre **B-5 + parte de B-1/B-6/B-8** (a "espinha de processamento IG-only síncrona"). **Falta toda a orquestração assíncrona** (B-2 webhook, I-1 gatilho, I-2 callback, B-9 entrega proativa), **todo o site** (B-3), **o rigor de visão e síntese** (B-4 rota HTTP + schema; B-6 schema forçado; §6 contrato), e **o eval pass** (B-7). É um protótipo de ~30% da espinha, com 0% da orquestração que torna o produto real.

---

## 8. Recomendações para o refactor (resumo acionável)

1. **Plugar primeiro o gatilho (I-1)** ou aceitar que tudo é teórico. Após `Upsert Profile` no Inbound, quando `instagram` for novo e sem dossiê → `Execute Sub-workflow waitForSubWorkflow:false`, idempotente (checar `enriquecimento.status`/`done_at`).
2. **Migrar Apify para async + webhook** (`POST /v2/acts/.../runs?webhooks=<base64>`), `payloadTemplate` carregando `contact_id`+`conversation_id`; **WF de callback dedicado** (Padrão B) que continua o pipeline. Mata o bloqueio de 14min e habilita entrega proativa.
3. **Two-phase claim de verdade** (igual aos webhooks: `claimed_at` + re-claim só se `done_at IS NULL` e `claimed_at` > TTL) + `Mark Failed`/recovery cobrindo TODAS as falhas (não só coleta-vazia). Setar `errorWorkflow`.
4. **Reescrever a SÍNTESE** com o contrato §6: schema forçado (Anthropic `tool_use`/`response_format` ou Structured Output Parser+autoFix), `coleta`, `fontes` por-afirmação (confirmado/inferido/visual_inference), `[INFERIDO]`/`[ILEGÍVEL]`, `max_tokens` folgado. Incluir `visual_identity`/`gaps`/`oportunidades` no `dossier_text`.
5. **Visão por-item via HTTP cru** (`generateContent`) com `temperature:0` + `responseSchema` + `mediaResolution:LOW`; guard de lista vazia (não chamar Gemini sem mídia); resolver fetch de vídeo (Files API se CDN expira); confirmar chave do transcript rodando 1×.
6. **Adicionar site** (Jina primário, Firecrawl fallback, Browserless screenshot→Gemini) em sub-WF paralelo.
7. **Eval/debug pass (R2.5)** antes de `Save Dossier`.
8. **Entrega proativa (B-9)** + resolver conflito `update_summary` vs fonte determinística (R2.9).

---

## Apêndice — credenciais ligadas (verbatim do WF)
- `apify` → httpHeaderAuth id `KaHVkNBYRL9Zyhtg` (Apify Profile/Posts/Reels) — **retornou user-or-token-not-found no teste**.
- `google_gemini` → googlePalmApi id `J2LCeeVo0mVNlP4M` (Gemini Images/Reels).
- `anthropic` → anthropicApi id `BEJJve3Q6xPSO3hI` (Synthesize).
- `supabase` → postgres id `OlL4VlfoQCVs4XZa` (Claim Running, Persist Raw, Save Dossier, Mark Failed).
- **Não usados (spec previa):** `jina` (`odlNzlPoQpQ7VK97`), `firecrawl` (`ZCDsGopSimcehIiK`), `browserless` (`j8Rc3ZZ3sn0j8wM8`) — criados mas **nenhum nó os referencia** (site ausente).

## Apêndice — verificações feitas (proveniência)
- Workflow: `GET /api/v1/workflows/AWIOpghz2rEgg1Y9` (17 nós, conexões, settings).
- Trigger search: grep `AWIOpghz2rEgg1Y9` em todos os 16 WFs da instância → só self-refs. Inbound/Tool_DB inspecionados nó-a-nó.
- Execuções: `GET /executions?workflowId=AWIOpghz2rEgg1Y9` → 1 (id 1826, manual, error) + `GET /executions/1826?includeData=true` (runData de 11 nós + erro). Confirmado que é versão anterior (nó `TEST Manual Trigger`, `Synthesize`←`Persist Raw`).
- Schema/estado: psql no Supabase pooler — `information_schema.columns` + `pg_constraint` de `enriquecimento` e `conversation_summaries`; `GROUP BY status` (0 linhas); `BEGIN…ROLLBACK` testando o INSERT exato de `Save Dossier` em `conversation_summaries` (sucesso, defaults cobrem turn_range).
