# Rodada 2 — Qualidade do Agente + Enriquecimento (dossiê real)

> Consolidação de tudo discutido na sessão de 2026-06-05 (pós-Rodada 1: T1–T6 + C1–C7).
> **Régua:** qualidade > simplicidade > tudo. Profundidade e completude — **custo não é eixo de decisão**. Nada de "stack mínimo" ou "deixar pra depois" a parte profunda.
> **O norte:** a Mariana é SDR consultiva da Alma; demonstra entendimento REAL do negócio do lead e conecta com os serviços da Alma pra conduzir à call. O diferencial é **o prompt + o contexto real** (não o volume de dado). Anti-alucinação é inegociável.

## Decisões travadas (do dono, nesta sessão)
- **Qualificação NÃO é score.** Estados de comportamento: **desqualificado** (fora do ICP / sem interesse / sem condição) vs **qualificado = todo o resto**, que se resolve em **(a) agenda** ou **(b) não agendou → follow-up/acompanhamento**. Objetivo = conduzir à call com o **mínimo de atrito** (sem ser grosso). Fit, se existir, é **passivo** — contexto pro Marco + dashboard, nunca driver de ação do agente.
- **Pesquisa async + entrega proativa** (decidido e aprovado): Mariana abre pedindo @IG/site + objetivo → fluxo dispara a pesquisa em background → ela mantém a conversa → quando o dossiê fica pronto, **turno proativo** ("voltei, dei uma olhada…"). A latência do scraping É a pausa consultiva autêntica.
- **`summary` = dossiê de contexto do negócio** (NÃO recap de conversa). `lead_facts` = dados. Postgres chat = memória de sessão. (Confusão resolvida.)
- **Enriquecimento é o coração da personalização** — construir completo e profundo (inclui **análise visual real** de reels/criativos). Não é "peso morto pra remover".
- **Disparo pelo fluxo**, não tool que o agente lembra de chamar ("o fluxo registra, o agente conversa").
- **Conexão nicho→serviços** vem do **conhecimento amplo do agente + prompt** (médico ≠ petshop a IA já sabe). Pesquisa de nicho/mercado por si só (SERP) **descartada**.
- **Rigor anti-fake** das skills do dono (gemini analyzer) é o **método** do dossiê: estrutura forçada, evidência por afirmação, transcrição/citação literal, **confirmado vs inferido**, "não informado" quando faltar.
- **Ferramenta de coleta/scraping = a definir pelo dono** (ele vai complementar). As tasks abaixo deixam esse ponto como slot.

## 📋 Status (a IA atualiza + Changelog ao final)
> 🔲 TODO · 🟡 EM ANDAMENTO · ✅ FEITO · ⏳ BLOQUEADA (aguarda ferramenta/decisão do dono)

| Task | Descrição curta | Status |
|---|---|---|
| R2.1 | Reescrita profunda do prompt da Mariana (consultiva, research-first, conecta nicho→serviços, sempre próximo passo, anti-alucinação) | 🔲 TODO |
| R2.2 | Contrato do dossiê (`summary`): estrutura forçada + confirmado/inferido + ausência declarada | 🔲 TODO |
| R2.3 | PESQUISADOR — subworkflow async (Apify + Gemini 2.5 Flash vídeo/imagem + Firecrawl/Jina + Browserless) | 🔲 TODO (stack travado) |
| R2.4 | Estágio de cruzamento/análise (LLM) → gera o dossiê com rigor anti-fake + conecta objetivo↔serviços Alma | 🔲 TODO (depende R2.2/R2.3) |
| R2.5 | Eval/debug pass do dossiê antes de entregar (não repassar info errada pra Mariana) | 🔲 TODO (depende R2.4) |
| R2.6 | Gatilho determinístico: fluxo detecta fato `instagram` → dispara PESQUISADOR (idempotente, 1x/lead) | 🔲 TODO |
| R2.7 | Entrega proativa: dossiê pronto (callback) → dispara turno proativo da Mariana com o insight | 🔲 TODO |
| R2.8 | Qualificação por estados comportamentais (desqualif. / qualif.→agenda / →follow-up); aposentar `mark_qualified` agent-driven; fit como metadado passivo | 🔲 TODO |
| R2.9 | Reavaliar `update_summary` (agent-driven) — fonte do summary passa a ser o PESQUISADOR | 🔲 TODO (depende R2.3/R2.4) |
| R2.10 | Humanização: revisar delays/pausas naturais + variação (typing NÃO entra — Chatwoot v4.13 não propaga) | 🔲 TODO |

## Pendências herdadas da Rodada 1 (fechar junto)
| Task | Descrição | Status |
|---|---|---|
| H1 | **DDL:** DROP coluna `owner_flow` + enum (após confirmar nada referencia) | ⏳ aprovação do dono |
| H2 | Garantir `conversation_created` assinado no webhook Chatwoot (T5 depende disso) | ⏳ dono/admin |
| H3 | **Teste end-to-end ao vivo** (fluxo nunca processou conversa real pós-mudanças) | 🔲 TODO |
| H4 | Docs legados (`logica-fluxo-mariana-inbound.md` etc.) — marcar DEPRECATED/limpar | ⏳ "legados no final" (dono) |

---

> 🛠️ **Spec de build completa (doc oficial verificada + arquitetura + tasks + changelog):** `PESQUISADOR-BUILD-SPEC.md` — qualquer sessão executa a partir dela. R2.3–R2.7 detalhados lá como P-/B-/I-/A-.

## Stack de enriquecimento — síntese dos 2 estudos do dono (deep research, 2026-06-05)
> Fontes: `Stack ATUAL…[Revisado].md` (E1) + `Stack para Dossiê…Mapeamento de Mercado 2026.md` (E2). Ambos lidos por inteiro. Custo de ambos: **<$0.10–0.18/lead** → custo NÃO é critério.

### Onde os dois CONCORDAM (alta confiança — pode tratar como base)
- **API oficial do IG está fora** (Basic Display morreu 12/2024; Graph só lê conta própria). Qualquer leitura de perfil de terceiro = scraper, fora dos ToS — decisão do operador.
- **Site:** Jina Reader (`r.jina.ai/{url}`) como camada simples + **Firecrawl** para multi-página/JS-heavy. (E1 usa Firecrawl como principal; E2 usa Jina principal + Firecrawl fallback — convergem no par.)
- **Análise visual é parte central** (não opcional). Reels + criativos + (E1 acrescenta) identidade visual do site.
- **Síntese do dossiê = Claude Sonnet 4.6** (raciocínio estratégico + texto), Structured Output JSON, **temperatura 0**, dados crus literais (captions/transcrições/markdown reais) — o LLM sintetiza, não imagina.
- **Anti-alucinação é arquitetural:** marcar `confirmado` vs `inferido` vs `visual_inference`, `[TEXTO ILEGÍVEL]`, "não identificado" quando faltar, + data de coleta. (= o rigor das skills gemini do dono → alimenta R2.2.)
- **Resiliência:** usar ≥2 fontes de IG (primário + fallback), retry/backoff.

### Onde DIVERGEM (= decisões reais a tomar)
1. **Scraper de Instagram:**
   - **E1 → Apify** (instagram-scraper + reel-scraper + media-downloader): node nativo no n8n, melhor latência, reel-scraper traz transcript Whisper embutido. (Dono já tem Apify PRO.)
   - **E2 → HikerAPI** (🥇, API dedicada só-IG, **sync**, ~$0.0006/req, 100+ endpoints, sem mensalidade) > Apify (🥈) > Bright Data (🥉, mas tem MCP server oficial novo).
   - **Minha leitura:** Apify como **default pragmático** (PRO já pago + node nativo + transcript embutido), **HikerAPI como 2ª fonte/fallback** (barata, dedicada, sync) — satisfaz o "≥2 fontes" que os dois pedem. Decisão do dono.
2. **Visão de vídeo (Reels):**
   - **E1 → Gemini 2.5 Flash com VÍDEO NATIVO:** 1 chamada faz transcrição + descrição visual + análise de conteúdo. Elimina Whisper/ReelScribe.
   - **E2 → transcrição (Supadata) separada + VLM (GPT-4o/Sonnet/Opus 4.7) nos frames.**
   - **Síntese minha (cruzando os dois):** o **maior insight do E2** é que a MAIORIA dos Reels de negócio **não tem fala** (música + texto sobreposto) → transcrição de áudio é inútil; o que importa é o **visual**. Isso **reforça o E1**: Gemini nativo de vídeo cobre visual + qualquer áudio numa só chamada e degrada gracioso quando não há fala. → **Gemini 2.5 Flash (vídeo+imagem nativo) como camada de visão.** Transcript que vier de brinde do scraper = input bônus.
3. **VLM de imagem estática:** E2 lista Opus 4.7 (98.5% acc, overkill), GPT-4o, **Gemini 2.5 Flash** ($0.0002/img, mais barato e já é o modelo de visão). → usar o **mesmo Gemini** da camada de vídeo (consistência).
4. **Screenshot/identidade visual do site:** E1 acrescenta **Browserless** (screenshot binário) → Gemini analisa paleta/tipografia/coerência feed↔site. E2 não cobre. → **incluir** (é profundidade real, alinhado à régua).

### Stack proposto (default — a confirmar com o dono)
| Camada | Ferramenta | Papel |
|---|---|---|
| IG dados+mídia | **Apify** ✅ (fonte única por ora; HikerAPI como 2ª fonte fica pra depois) | bio, seguidores, posts, captions, URLs de imagem/vídeo de reels |
| Site conteúdo | **Firecrawl** (multi-página) + **Jina** (fallback) | markdown LLM-ready de home/sobre/serviços |
| Site visual | **Browserless** (screenshot) → Gemini | identidade visual (paleta/tipografia/coerência) |
| Visão reels+imagens | **Gemini 2.5 Flash** (vídeo+imagem nativo) | transcrição+visual+conteúdo numa chamada; degrada se não há fala |
| Síntese do dossiê | **Claude Sonnet 4.6** | JSON estruturado, temp 0, dados crus literais, confirmado/inferido |
| Orquestração | **n8n** sub-workflows async + webhook callback | paralelo (IG ∥ site), não bloqueia chat |
| Persistência | **Supabase** | dossiê + análises por post |

> Esse stack **detalha o R2.3/R2.4** (era o slot "aguarda ferramenta"). **Decisões TRAVADAS pelo dono (2026-06-05):** (a) **Apify** como fonte única de IG (sem fallback HikerAPI por ora); (b) **Gemini 2.5 Flash** vídeo+imagem nativo confirmado (não usar Supadata+VLM separados); (c) **análise visual do site (Browserless) ENTRA**.

---

## Detalhe das tasks

### R2.1 — Reescrita profunda do prompt da Mariana `[P0 — maior lever de qualidade]`
Persona consultiva real da Alma (não robô-qualificador). Abertura pede **@Instagram/site + objetivo em 1 frase**. Núcleo: **cruzar** nicho+objetivo do lead com os serviços da Alma (conteúdo/social, tráfego, tecnologia/IA, automação) usando conhecimento amplo + RAG — demonstrando entendimento, sem recitar. **Sempre um próximo passo** rumo à call, com o mínimo de atrito. Anti-alucinação: confirmado vs inferido; nunca inventar contexto do lead. Usa o dossiê (`summary`) quando disponível, gracioso quando ainda não. Identidade humana (consultor da Alma; nunca revela IA).

### R2.2 — Contrato de saída do dossiê (`summary`)
Definir o **schema/forma** do dossiê com o rigor das skills do dono: blocos obrigatórios, **evidência por afirmação** (citar legenda/bio/transcrição real), **confirmado vs inferido** marcado por campo, **"não informado"** explícito quando o dado falta. Conecta ao objetivo do lead. Proíbe frases vagas ("grande potencial", "provavelmente"). É o antídoto de alucinação.

### R2.3 — PESQUISADOR (coleta) `[⏳ ferramenta do dono]`
Subworkflow async/fire-and-forget. Coleta **real e completa**: perfil IG (bio, seguidores, categoria, posts, legendas, **transcrição de reels**), site (conteúdo limpo: serviços/posicionamento), e **análise visual real de reels/criativos** (método das skills gemini — descrição factual do que há, sem inventar). Ferramenta(s) de coleta = a definir pelo dono. Degradação graciosa (falhou → segue sem dossiê).

### R2.4 — Cruzamento/análise → dossiê
LLM consome a coleta (R2.3) sob o contrato (R2.2) → produz o dossiê: o que o negócio é, o que comunica, lacunas, e **como os serviços da Alma atacam o objetivo do lead**. Profundidade real, ancorada em evidência.

### R2.5 — Eval/debug do dossiê
Passo de verificação (o "agente que faz evaluation/debug" que o dono citou): checa consistência, remove inferência sem base, confirma que cada afirmação tem âncora — antes de o dossiê chegar à Mariana.

### R2.6 — Gatilho determinístico do enriquecimento
O fluxo, ao extrair o fato `instagram` (extrator já existe), dispara o PESQUISADOR — idempotente (1x por lead, não a cada mensagem). Não é tool do agente.

### R2.7 — Entrega proativa
Novo caminho: dossiê pronto (callback/poll) → dispara um **turno proativo** da Mariana (hoje o agente só roda em inbound). Entrega o insight humano ("voltei…"), dentro da janela 24h.

### R2.8 — Qualificação por estados
Sem score decisor. Estados: desqualificado / qualificado→agenda / qualificado→follow-up. Aposentar `mark_qualified` agent-driven; derivar estado do comportamento + perfil. Fit (se mantido) = label/metadado passivo pro Marco/dashboard.

### R2.9 — Destino do `update_summary`
Como o summary agora é do PESQUISADOR (determinístico), reavaliar/aposentar a tool `update_summary` agent-driven (Tool_DB) pra não haver duas fontes brigando.

### R2.10 — Humanização
Revisar delays/pausas naturais e variação de estilo. Fragmentação já existe (✅). Typing indicator **fora** (Chatwoot v4.13 não propaga pro WhatsApp).

## Ordem sugerida (build, não amputação)
1. R2.2 (contrato) → R2.1 (prompt) — destravam valor e independem de ferramenta.
2. R2.3 (coleta, quando o dono der a ferramenta) → R2.4 → R2.5.
3. R2.6 (gatilho) → R2.7 (entrega proativa).
4. R2.8/R2.9 (qualificação/summary) + R2.10 (humanização).
5. Herdadas: H3 (teste E2E) contínuo; H1/H2/H4 quando o dono liberar.

## Changelog
> Formato: `YYYY-MM-DD — R2.x — o que foi feito · nós/arquivos · como verificou`.
- _(vazio — aguardando o dono complementar a ferramenta de coleta e autorizar o início)_
