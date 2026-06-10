# Feature (proposta, NÃO implementada) — Pesquisador v2: descoberta robusta de site + nicho/produtos + paralelização

> **Status:** PROPOSTA / pesquisa de viabilidade feita (2026-06-10). Não bloqueia a auditoria atual; é v2 do `03_MARIANA_Pesquisador` (`SACdvgzHgmRx8bAD`).
> **Origem:** pedido do dono durante o Cluster G — ao alinhar o "(ou site)" do prompt, o dono descreveu uma lógica de descoberta de site bem mais rica. Registrado aqui pra "não travar o G". O prompt do Agent foi alinhado a **IG-primário** (o agente pede o @; o site é descoberto downstream por este fluxo).

---

## 1. Visão de negócio (do dono)

1. A Mariana pede o **@ do Instagram + objetivo** (não pede site ao lead).
2. Ao extrair o IG, **procurar nos links do bio** (incl. Linktree/agregador) um que seja **site/landing page de verdade** (não confundir o próprio linktree, nem links sociais/WhatsApp/cardápio, com "site").
3. Se achar o site → extrair a URL correta → mandar pra um **caminho de análise de site**.
4. Se **não** houver site no bio → (ideia) buscar no **Google**, inclusive o **Google Meu Negócio / Google Business Profile** do cliente (categoria, telefone, endereço, reviews, horário). *(Se trouxer complexidade, fica pra v2 — ver custo abaixo.)*
5. Se mesmo assim não houver site → **o fluxo NÃO dá erro**, segue sem o site.

**Arquitetura mental do dono:** rodar **caminhos em paralelo** — (a) scraping do IG, (b) site, (c) extração de nicho/produtos-serviços/comportamento-comunicação/público-alvo/entendimento de mercado atrelado aos serviços da Alma — convergindo num **agente que faz debug/eval e a síntese final**.

---

## 2. Estado atual (o que JÁ existe — não reinventar)

Fluxo **linear** hoje (`SACdvgzHgmRx8bAD`):
`On Enrich Call → Build Targets → Claim Running → Apify Profile → Apify Posts → Apify Reels → Site Jina → Curate Media → Gemini Vision → Assemble Raw → Score Input → Input Sufficient? → [Synthesize Dossier (Claude Sonnet 4.6 + Dossier Schema) → Validate Dossier → Save Dossier → Write Contact Dossier → Confidence Gate → Proactive Guard → Call Agent Proactive → Send Proactive] | [Save Partial]`

Já implementado da visão:
- **IG scrape:** `Apify Profile/Posts/Reels` (ator `apify/instagram-profile-scraper`).
- **Site scrape:** `Site Jina` = `https://r.jina.ai/{{ $('Apify Profile').first().json.externalUrl }}` — pega **1** link do bio e raspa.
- **Visual:** `Gemini Vision`.
- **Síntese de nicho/negócio:** `Synthesize Dossier` (agente Claude) com `Dossier Schema` (output estruturado).
- **Convergência:** `Assemble Raw` junta IG+Site+Visual antes da síntese (a "convergência" da visão já existe, só que linear).
- **Gate de input insuficiente** (`Score Input`/`Input Sufficient?`), **validação** (`Validate Dossier`), **confidence gate**, **abordagem proativa**.

### Gaps vs a visão
| Gap | Detalhe (verificado no nó vivo) |
|---|---|
| **Site = só `externalUrl` único** | `Site Jina` usa `$('Apify Profile').first().json.externalUrl` — ignora os **vários** links do bio. |
| **Sem resolução de Linktree/agregador** | Se `externalUrl` é `linktr.ee/...`, o Jina raspa a PÁGINA do linktree, não o site real de dentro. |
| **Sem fallback quando não há site no bio** | `externalUrl` vazio → raspa `https://r.jina.ai/` (lixo). Sem Google/GBP. |
| **`Build Targets` só trata IG** | nenhuma lógica de site/domínio. |
| **`Dossier Schema` sem nicho/produtos dedicados** | campos: `summary, business, content_strategy, positioning, gaps_detected[], conversation_hooks[], confidence, confidence_notes`. Nicho e produtos/serviços ficam **implícitos em `business`** (= Cluster I / I1). |
| **Linear, não paralelo** | Apify→Jina→Gemini em série (mais lento). |

---

## 3. Pesquisa de viabilidade (citada, 2026-06-10) — v1 vs v2

| Capacidade | Veredito | Como (com fonte) |
|---|---|---|
| **Web search nativo OpenAI no n8n** | **FÁCIL — CONFIRMADO disponível** (print 2026-06-10) | ✅ **Disponível na instância de vocês.** No `OpenAI Chat Model`: toggle **`Use Responses API`** (ON) → seção **Built-in Tools → `Web Search`** (com **`Search Context Size`** = low/medium/high e **`Web Search Allowed Domains`** = restringir fontes, ex.: domínios BR) → botão **`Add Built-in Tool`**. Funciona com **`gpt-5.4-mini`** (modelo do projeto). Só funciona combinado com **AI Agent + OpenAI Chat Model**, não com Basic LLM Chain. Para "achar o site pelo nome do negócio", é o caminho mais barato/limpo (sem Google Places). |
| **Múltiplos links do bio IG** | FÁCIL | `apify/instagram-profile-scraper` já retorna **`externalUrls[]`** (array de `{title,url,link_type}`), além de `externalUrl`/`externalUrlShimmed`. **Ler o array**, não só o singular. |
| **Resolver Linktree → site real** | MÉDIO | **Firecrawl `formats:["links"]`** (render JS, 1 crédito) extrai todos os links de dentro → filtrar **denylist de agregadores** → **gpt-5.4-mini** desempata "qual é o site oficial" com o nome do negócio no contexto. (Alternativa cara: Firecrawl `formats:["json"]` com schema = 5 créditos, classifica pronto.) |
| **Google Business Profile (site+categoria+telefone+reviews+horário)** | **COMPLEXO-v2** | **Google Places API (New)** `places:searchText` + `places/{id}` com `X-Goog-FieldMask`. Pedir **`websiteUri`/telefone/rating força tier Enterprise** → Text Search + Place Details Enterprise ≈ **$52–55/1.000 leads**. Free tier Enterprise só 1.000/mês. **v1: não usar como fonte do site.** Alternativa: SerpApi (`google_maps`). |
| **Paralelizar + convergir** | FÁCIL (com ressalva) | **Merge node** (modos: Append / Combine[Matching·Position·AllCombos] / SQL / Choose Branch). **Append, N inputs, espera TODOS.** ⚠️ **GOTCHA:** ramo que retorna 0 itens/erro **pendura o Merge**. Blindar: cada ramo **sempre** emite 1 item (`alwaysOutputData` + `Code` run-once + `onError:continueRegularOutput` nos nós de rede) — mesmo princípio do "0 linhas para o fluxo" já documentado no projeto. |

**Denylist de agregadores (tratar como NÃO-site):** `linktr.ee, lnk.bio, beacons.ai, beacons.page, campsite.bio, bio.link, bio.fm, taplink.cc, linkin.bio, solo.to, znap.link, koji.to, msha.ke, shor.by, hoo.be, allmylinks.com, direct.me, tap.bio` (+ `carrd.co` é fronteira — às vezes É o site). **Sociais/utilitários a não confundir:** `instagram.com, wa.me, api.whatsapp.com, m.me, t.me, facebook.com, youtube.com, tiktok.com, ifood.com.br, maps.app.goo.gl`.

---

## 4. Arquitetura proposta

### v1 (escopo mínimo, sem Google) — alvo "excepcional sem explodir custo"
1. **`Apify Profile`** já roda → expor **`externalUrls[]`** (além de `externalUrl`).
2. Novo nó **`Resolve Site`** (Code + Firecrawl):
   - Classifica `externalUrls[]`: se algum domínio **não** está na denylist e parece site → candidato direto.
   - Se o único link é **agregador** (linktr.ee etc.) → **Firecrawl `formats:["links"]`** na URL do agregador → filtra denylist → **gpt-5.4-mini** escolhe o site oficial (recebe lista + nome do negócio + handle).
   - Se nada → `site_url = null` (sem erro).
3. **`Site Jina`** passa a raspar **`Resolve Site`.site_url** (com guard: se null, ramo emite `{site:false}` e segue).
4. (Opcional v1) **paralelizar**: dividir em ramos **IG** / **Site** / **Visual** a partir do `Claim Running`, cada um forçado a 1 item, **Merge (Append)** → `Assemble Raw`. Reduz latência (hoje série Apify→Jina→Gemini).
5. **`Dossier Schema`**: adicionar **`nicho`** (string) e **`produtos_servicos`** (array) — fecha I1; espelhar em `lead_facts` (`nicho`, `produtos`).

### v2 (depois)
- **Google fallback:** quando `site_url=null` e houver nome+cidade → **OpenAI Responses API web_search** (barato) pra achar o domínio; e/ou **Google Places (New)** pro pacote GBP rico (categoria/telefone/reviews/horário) — aí o Enterprise SKU se justifica.
- Firecrawl `json`-extract com schema (classificação de links 100% pronta) se a heurística+LLM do v1 não bastar.
- Caminho dedicado de **análise de site** (agente próprio) separado do dossiê de IG, convergindo na síntese.

---

## 5. Pré-requisitos / decisões abertas
- [x] ~~Confirmar versão do n8n~~ → **RESOLVIDO (print 2026-06-10):** web search nativo (Responses API) **disponível** no `OpenAI Chat Model` com gpt-5.4-mini. Gate liberado.
- [ ] Orçamento Firecrawl (1 crédito/link-scrape; 5 se json-extract) e teto de uso.
- [ ] Política Google Places: confirmar que fica **só no v2** (custo Enterprise por field-mask).
- [ ] Validar `externalUrls[]` no ator Apify em uso (campo/forma reais no dataset de saída).
- [ ] Denylist final + casos de fronteira (`carrd.co`, lojas iFood/Shopee).

## 6. Riscos
- **Merge pendura** se um ramo paralelo vier vazio/erro → blindar cada ramo (sempre 1 item).
- **Heurística de site nunca é 100%** (cardápio/loja/carrd) → manter denylist + LLM desempatando com o nome do negócio.
- **Custo Google** escala rápido (free tier Enterprise = 1.000/mês).
- **Firecrawl json-extract** multiplica créditos em volume.

> **Não implementar agora.** Quando for, começar pelo v1 (sem Google), medindo latência da paralelização e qualidade da resolução de Linktree antes de investir no GBP.
