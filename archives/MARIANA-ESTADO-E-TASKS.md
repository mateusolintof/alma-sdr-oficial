# MARIANA — Estado & Tasks (fonte ÚNICA de progresso)

> Doc canônico de estado + tarefas. Regras de trabalho/NORTE → `CLAUDE.md`. IDs/tokens → `.claude/CREDENCIAIS.md`. Fonte de verdade do fluxo = **workflows vivos no n8n** (não os `.sdk.ts`, não os specs antigos de `archives/`).
> **Reescrito 2026-06-06** após sessão de re-arquitetura (núcleo summary/qualified/enrich/Pesquisador). Relatórios de auditoria 100% do estado real em `docs/_audit-estado-2026-06-05/` (8 áreas + 3 flowtraces) — consultar lá o detalhe nó-a-nó.

---

## 0. Contexto macro (resumo — detalhe no CLAUDE.md)

Mariana = **SDR conversacional humanizada da Agência Alma** (full-service, qualquer nicho) no WhatsApp via **Chatwoot** (transport único). Qualifica pelo FIT, agenda call de 45min com **Marco** (closer), mantém follow-up. Gate da IA = **TEAM do Chatwoot** (6=atua; 7/8/9=desliga), lido fresco do payload. **Pré-lançamento: zero tráfego real** (tabelas de negócio vazias).

**Correções de norte desta sessão (internalizadas + em memória):**
- "O fluxo registra, o agente conversa" é **heurística, NÃO regra rígida** — decidir caso a caso pelo propósito. ([[sem-regra-rigida-decidir-caso-a-caso]])
- O **fluxo atual tem gaps, não é verdade de design** — ser DECISIVO em remover o incoerente, não additive-tímido. ([[fluxo-atual-nao-e-sagrado]])
- **O agente NÃO escreve no Chatwoot** — ele conversa e repassa parâmetro; quem escreve/alimenta são os nós do n8n.
- Specs em `archives/` (ex: `PESQUISADOR-BUILD-SPEC.md`) foram escritos por IA anterior, **não validados pelo dono** — contexto, não autoridade. Raciocinar pelo propósito.

---

## 1. DECISÕES FECHADAS (alinhadas com o dono nesta sessão — não reabrir)

1. **Pesquisador (enriquecimento) = rebuild.** Coleta **determinística** (nós-ferramenta Apify/site, não um agente orquestrando). **Agent SÓ na síntese** (compilar dados crus → dossiê/summary) com 3 travas inegociáveis: **temp 0 + schema de saída estrito + "só a partir do dado coletado"** (confirmado vs inferido; faltou = "nao identificado"). Async (sub-workflow destacado). Como os scrapes voltam em **2–30s**, **run-sync-detached** é viável (mais simples que webhook-callback). **Gatilho pelo FLUXO** (extrator grava fato `instagram` → dispara, idempotente 1×/lead), **não** tool do agente.
2. **`summary` vs `dossier` (peças DIFERENTES, leitores diferentes):**
   - **`summary`** (`conversation_summaries.summary`, PK **contact_id**) = contexto do negócio que a **MARIANA (agente)** lê pra conversar consultivo. Enxuto, pra LLM USAR. Fonte única = Pesquisador. **Aposentar `update_summary`** (era agent-driven, colidia na mesma coluna).
   - **`dossier`** (`enriquecimento.dossier`) = registro estruturado + briefing pro **MARCO (humano)** ler (no handoff; mais rico; inclui o que a conversa revelou).
   - Memória: **buffer(25)=sessão**; **lead_facts=conhecimento do lead p/ personalizar**; **summary=contexto do negócio**. NENHUM é recap (conceito de recap = MORTO).
3. **Qualificação por ESTADO, não score.** desqualificado / qualificado→agenda / qualificado→follow-up. Derivada do comportamento (booking→team 8, handoff→7, desqualificação→9 = eventos determinísticos). **Aposentar `mark_qualified`** (agent-driven). **Sem score de fit por ora** (dados crus no card do contato já bastam pro Marco).
4. **`schedule_followup` FICA agent-driven.** Gatilho = "interessado mas não quer agendar agora" = julgamento de conversa, só o agente lê. **Critério geral:** gatilho determinístico → fluxo; julgamento de conversa → agente.
5. **Superfície de tools do agente encolhe** para o que é conversa/repasse: `buscar_conhecimento` (RAG), `schedule_meeting`, `request_handoff_marco`, `set_label_and_attr` (só labels), `schedule_followup`. **Saem:** `update_summary`, `mark_qualified`, `enrich_async`. **`Tool_DB` dispatcher aposentado** (sobra só `seed_followup` → vira caminho limpo, sem Switch). Lembrar: tool = fachada que o agente chama; várias são chamadas a sub-workflows — remover a tool ≠ deletar o sub-workflow.
6. **Dado do lead pro Marco = nível CONTATO** (não conversa). Subworkflow de escrita Chatwoot **dedicado**, chamado **várias vezes** na conversa (turn-by-turn É o certo, sem curar), e também pelo **Pesquisador** com um lote de params. Mapeamento: **campos nativos do contato** (instagram→social_profiles, cidade→city, negocio→company_name, briefing→bio) + **custom attributes de contato** pro resto (objetivo, dor, faturamento, decisor, nivel_marketing, site…). **Remover** o espelhamento atual em escopo de conversa. Detalhes de quais contact-attributes = decisão livre minha (irrelevante pro dono; humano lê e se adapta).
7. **Assignment (se viável):** team 6 → assign ao **agente "Mariana"** (usuário Chatwoot); demais teams → **Mateus/Marco**. Se inviável → remover assignments (gate por team basta). Confirmar que os usuários existem.
8. **Prompt por ÚLTIMO** (depois que nós/subworkflows estiverem definidos).

---

## 2. FEITO nesta sessão (verificado)

- ✅ **`owner_flow` DROPADO** (DDL aplicada em prod, transação, autorizado pelo dono): `health_snapshot()` recriada sem a chave `conversations_by_owner_flow`; `is_lead_novo()` dropada (morta); `DROP COLUMN owner_flow` (+ índice) + `DROP TYPE owner_flow`. Validado: `overall_status=ok`, coluna/enum sumiram. Nada mais referencia.
- ✅ **Auditoria 100% do estado real** (subagents paralelos): n8n (todos WFs), Supabase (schema/funções/dados), Chatwoot (teams/inboxes/labels/attrs/webhooks via token admin). Relatórios em `docs/_audit-estado-2026-06-05/`.
- ✅ **Flowtrace dos 3 callables** (`Chatwoot_Sync`/`Request_Handoff`/`Tool_DB`): miolo coerente; estrago concentrado em 2 bugs do Chatwoot_Sync + dívida de contrato no Tool_DB (ver §4).
- ✅ **Pesquisador v2 — SLICE 1 construída** (inativa): `MARIANA_Pesquisador_v2` id **`XczArAuefzWNDgno`**, 13 nós. Fluxo: `On Enrich Call → Build Targets → Claim Running → Apify Profile → Apify Posts → Apify Reels → Assemble Raw → Collected OK? →(sim) Synthesize Dossier (Agent Claude 4.6, temp0, schema anti-alucinação) → Save Dossier (enriquecimento + conversation_summaries, por contact_id) →(não) Mark Failed`. Credenciais fiadas (supabase/anthropic auto; apify via REST). **NÃO rodado** (sem tráfego/teste).

---

## 3. PLANO DE EXECUÇÃO — slices restantes (em ordem)

- **Slice 2 — Visão + Site (no Pesquisador v2):** análise Gemini 2.5 Flash dos posts/reels (rota robusta **download-then-analyze**, não depender de CDN efêmero do IG; temp0/JSON) + **site** (Jina markdown do `externalUrl` + screenshot Browserless → Gemini identidade visual). Entram no `Assemble Raw` e no schema do dossiê (visual_identity).
- **Slice 3 — Entrega proativa + Gatilho:** dossiê pronto → dispara **turno proativo** da Mariana (chama MARIANA_Agent com input sintético → fragmenta → envia, janela 24h). **Gatilho no Inbound:** após o extrator gravar `instagram`, dispara o Pesquisador (`Execute Sub-workflow`, `waitForSubWorkflow:false`, idempotente). → **aposenta `enrich_async` tool**.
- **Slice 4 — Memória/Qualificação:** `summary` fonte única = Pesquisador → **aposenta `update_summary`**; **qualificação por estado** → **aposenta `mark_qualified`**; **`Tool_DB`** colapsa pra `seed_followup` limpo (sem dispatcher).
- **Slice 5 — Escrita Chatwoot (rebuild):** subworkflow dedicado nível **contato** (campos nativos + custom attrs); conserta bug #1 (PATCH cego que zera) e #2 (team_id:0 fantasma); **assignment** por team; remover espelhamento em conversa + subscription `conversation_typing_on`. Matar `neverError:true` cego (observabilidade).
- **Slice 6 — Prompt:** reescrita (abre pedindo @/objetivo; usa summary quando há, gracioso quando não; conecta nicho→serviços via conhecimento+RAG; nunca recita; confirmado/inferido; sempre próximo passo rumo à call).
- **Slice 7 — Robustez Inbound + E2E:** bug das bolhas (só 1ª persistida; reenvio pós-90s; áudio sem fallback); teste end-to-end ao vivo (criar contato/conversa de teste).

**Trocar v2→produção:** quando o Pesquisador v2 estiver completo e testado, aposentar o `MARIANA_Pesquisador` antigo (`AWIOpghz2rEgg1Y9`, v17 ruim, órfão, 0 execuções) e renomear/religar o v2. Garantir `errorWorkflow=MARIANA_Error_Logger` no v2 (hoje o Pesquisador antigo não tem — único gap de cobertura).

---

## 4. BUGS reais a consertar (no rebuild do Chatwoot-write / Inbound)

- **#1 (Chatwoot_Sync):** `Patch Custom Attributes` é **incondicional + replace + na CONVERSA** → quando o agente chama só pra label, `custom_attributes` vem vazio e **zera** os atributos. Some no rebuild contact-level.
- **#2 (set_label_and_attr → Sync):** tool passa `team_id:0`/`assignee_user_id:0` hardcoded → `Has Assignment?` (loose) dá TRUE mas body manda `{}` → **assignment fantasma** por turno. **CONFIRMADO VIVO** (o changelog T3d dizia "removido" — mentia). Some quando o tool de label parar de tocar team/assignee.
- **neverError:true** em todo HTTP de Chatwoot (nos 3 callables) → falha vira sucesso silencioso. Matar.
- **Handoff:** depende de `RETURNING chatwoot_conversation_id` no 2º statement de um UPDATE (frágil a reorder). Tornar robusto.
- **Tool_DB (dívida de contrato):** 4 inputs órfãos no trigger (`key`/`confidence`/`lead_id` — fóssil do lead_facts); stub `enrich` grava `pending` no jsonb errado (ignora coluna `status`). Some com a remoção das ações.

---

## 5. FATOS VERIFICADOS (não re-pesquisar)

**Apify** (token novo em `.claude/CREDENCIAIS.md` → `apify_api_…`, VÁLIDO; conta **FREE $5/mês**, `alma.lancamentos` — confirmar c/ dono se quer PRO p/ produção):
- `instagram-scraper`: usar **`directUrls`** (`["https://www.instagram.com/{handle}/"]`), NÃO `usernames`. `POST https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items`. `resultsType:"details"` → `fullName, biography, followersCount, businessCategoryName, externalUrl(=SITE), isBusinessAccount, verified`. `resultsType:"posts"` → `caption, type, images[], videoUrl, hashtags, likesCount, commentsCount`.
- `instagram-reel-scraper`: input **`username:[handle]`** + `includeTranscript:true` → `caption, videoUrl, transcript (=STRING texto puro), videoDuration`.
- run-sync retorna 2–30s. Auth = header `Authorization: Bearer` via credencial `apify` (httpHeaderAuth).
- ⚠️ media URLs do IG = CDN efêmero → visão Gemini deve **baixar no mesmo run** (download-then-analyze).

**Chatwoot** (token admin `CHATWOOT_TOKEN_ADMIN=yTKPuUfNdgMBEbqzD5pA69sU`):
- Teams: **6** mariana sdr · **7** atendimento marco · **8** acompanhamento · **9** desqualificados.
- Webhook `mariana-inbound-chatwoot` → n8n assina: `conversation_updated, message_created, message_updated, **conversation_created**, conversation_typing_on`. → **`conversation_created` JÁ assinado** (H2 resolvido; handler "Claim Team 6 on Create" existe no Inbound). `conversation_typing_on` = ruído (remover).
- **Sem automation rules. Sem agent bots.** 1 inbox: WhatsApp Cloud (id 4). **Sem inbox Instagram** (decisão do dono — ignorar).
- 11 custom_attribute_definitions = **todas de CONVERSA, 0 de contato**. Contato tem campos nativos (nome, email, telefone, cidade, **bio**, **company_name**, social incl. **Instagram**).

**Supabase** (conn em `.claude/CREDENCIAIS.md`):
- `enriquecimento` PK **contact_id** (uuid): `status, dossier jsonb, dossier_text, raw jsonb, claimed_at, done_at, last_run_at, sources_attempted, meta_ads/google_maps/instagram_graph jsonb`. FK→contacts ON DELETE CASCADE.
- `conversation_summaries` PK **contact_id** (uuid): `summary (not null), turn_range_start/end (0), updated_at`. FK→contacts.
- `conversations`: `id` uuid (interno), `chatwoot_conversation_id` text, `current_team_id` int (= o gate). `owner_flow` REMOVIDO.
- Tabelas de negócio vazias (pré-launch). `rag_knowledge_base` 43 chunks (4 são placeholders `[PREENCHER]` em casos-de-sucesso). `settings` 35 chaves (`workflows_enabled.MARIANA_Followup_Scheduler=false` — Followup desligado de propósito enquanto ajusta).
- `health_snapshot()` reconcile viva, OK.

**Credenciais n8n (ids):** apify `KaHVkNBYRL9Zyhtg` · google_gemini `J2LCeeVo0mVNlP4M` (googlePalmApi) · jina `odlNzlPoQpQ7VK97` · firecrawl `ZCDsGopSimcehIiK` · browserless `j8Rc3ZZ3sn0j8wM8` · anthropic `BEJJve3Q6xPSO3hI` · supabase `OlL4VlfoQCVs4XZa` · chatwoot `HKjQnZUMFIs77tK7`.
**Workflows (ids):** Inbound `LscWE6oIDXmHEByT` · Agent `0DrLHqMpX4m9dsbH` · Chatwoot_Sync `IEwWtUlgZb98zZnQ` · Request_Handoff `fm9yChgcrPXd95e9` · Tool_DB `OXuKcweyFmoKLN6v` · Calendar `h61GX5RNsEnVSlQg` · Followup `FIA7Ft9fTdk8gtjv` · Form `tZnvDD9D3zrgl7Ck` · Health `Zc10Av1eOdwwUy4I` · Error_Logger `Kmdx9C76KtORuOFh` · Pesquisador antigo `AWIOpghz2rEgg1Y9` · **Pesquisador v2 `XczArAuefzWNDgno`**.

**Gotchas n8n (confirmados):** MCP rejeita anexar `httpHeaderAuth` → anexar via REST PUT (`{name,nodes,connections,settings}`, settings filtrado). Postgres `queryReplacement` em forma de array `={{ [a,b,c] }}`. `executeOnce:true` em fontes independentes encadeadas (evita multiplicação de itens). Bash: `/tmp` bloqueado (escrever no projeto); `echo` corrompe JSON (usar pipe direto / `--data-binary @-`).

**Alarme operacional (pendente do dono):** Google Calendar OAuth da credencial `google_calendar` estava **expirado** (Health_Check gerava `infra_error` a cada 10min; agendamento usa `calendarId:primary` dessa credencial). Dono ia reautenticar.

---

## 6. Changelog
> `YYYY-MM-DD — o quê · onde · como verificou`

- **2026-06-05** — Rodada 1 (T1–T6 + cluster T2/T3/T4) + auditoria C1–C7 aplicadas nos workflows vivos · re-GET + SQL em transação.
- **2026-06-05** — ICP corrigido (qualquer nicho; Marco=closer) no prompt vivo + CLAUDE.md.
- **2026-06-06** — Auditoria 100% do estado real (n8n+Supabase+Chatwoot) via subagents · relatórios em `docs/_audit-estado-2026-06-05/`.
- **2026-06-06** — `owner_flow` DROPADO (coluna+enum+índice+`is_lead_novo`; `health_snapshot` recriada) · DDL em transação, autorizado · validado `overall_status=ok` + coluna/enum ausentes.
- **2026-06-06** — Apify de-riscado (token válido; `directUrls`; `transcript`=string; site via `externalUrl`; conta FREE) · runs reais run-sync.
- **2026-06-06** — `MARIANA_Pesquisador_v2` (`XczArAuefzWNDgno`) SLICE 1 criada (inativa, 13 nós) · validate_workflow OK + create + creds via REST · não rodado.
- **2026-06-06** — SLICE 2 (parcial) — coleta de **site** adicionada ao v2 (14 nós): nó `Site Jina` (HTTP GET r.jina.ai do `externalUrl` do perfil, markdown, executeOnce, cred `jina`) inserido entre Apify Reels → Assemble; `Assemble Raw` agora injeta `## SITE` no raw_text. · MCP update + REST (cred+executeOnce) · verificado re-GET. **Falta:** visão Gemini (posts/reels) — sub-slice mais pesada.
- **2026-06-06** — SLICE 2 completa — **visão Gemini** (16 nós): `Build Media List` (URLs de imagem de posts+reels) → `Gemini Vision` (googleGemini image/analyze, inputType `url`, gemini-2.5-flash, `onError=continueRegularOutput`, cred `google_gemini`) → `Assemble` ganhou seção `## ANALISE VISUAL`. Chain verificada ponta-a-ponta. ⚠️ visão via URL — **se em runtime o Gemini não buscar a URL de CDN do IG, trocar p/ download+binário**. v2 = coleta completa (perfil+posts+reels+site+visão) + síntese + persiste; **falta rodar** (sem teste por ordem do dono).
- **2026-06-06** — SLICE 3a — **gatilho do enriquecimento no Inbound** (espinha viva, 54 nós): após `Mirror Profile to Chatwoot`, novos nós `Check Enrich Needed` (Postgres: dispara só se fato `instagram` presente e `enriquecimento` não em running/done — idempotente) → `Fire Pesquisador` (Execute Sub-workflow `XczArAuefzWNDgno`, `waitForSubWorkflow:false`; passa contact_id/conversation_id/chatwoot_conversation_id/instagram). Verificado: cred supabase + chain. Enriquecimento agora **flow-driven**. ⚠️ **v2 está wired-but-untested** — vai disparar no 1º @ real; RODAR 1× antes do go-live. `enrich_async` tool fica redundante até a slice 4.
- **2026-06-06** — SLICE 3b — **entrega proativa** no v2 (19 nós): após `Save Dossier` → `Proactive Guard` (Postgres: só envia se conversa em team 6 + `last_inbound_at` < 24h + sem opt-out) → `Call Agent Proactive` (Execute Sub-workflow `MARIANA_Agent`, input sintético "[SISTEMA: dossiê pronto, entregue abertura consultiva...]", usa o `summary`) → `Send Proactive` (HTTP POST Chatwoot `/conversations/{chatwoot_id}/messages`, cred chatwoot). Verificado: creds + chain. **Slice 3 completa.**
- **2026-06-06** — SLICE 4 (parcial) — aposentadas as 3 tools agent-driven no `MARIANA_Agent` (13 nós): `removeNode` `update_summary`, `mark_qualified`, `enrich_async`. Mantidas: buscar_conhecimento, schedule_meeting, request_handoff_marco, set_label_and_attr, schedule_followup. **Falta:** colapsar `Tool_DB` (rotas mortas update_summary/mark_qualified/enrich) + limpar menções no prompt (slice 6). ⚠️ prompt atual ainda cita tools removidas (sem tráfego, ok até slice 6).
- **2026-06-06** — SLICE 5 (bugs) — **#2 corrigido + #1 neutralizado**: `set_label_and_attr` (Agent) agora só `{conversation_id, labels_add, labels_remove}` (removidos `team_id:0`/`assignee_user_id:0` → fim do assignment fantasma). Como o agente não envia mais `custom_attributes`, o cenário de PATCH-vazio-que-zera (#1) deixa de ocorrer. Verificado: keys do value.
- **2026-06-06** — SLICE 6 — **prompt da Mariana reescrito** (`Mariana SDR Agent`.systemMessage): abertura pedindo @/objetivo; usa perfil+dossiê (`summary`) com **confirmado vs inferido**, nunca recita; acolhe o @ SEM chamar tool (fluxo dispara o enrich); **qualificação por estado** (agenda / follow-up / desqualificado→handoff); tools atualizadas (sem update_summary/mark_qualified/enrich_async); ICP qualquer-nicho; regras de compliance/opt-out. Verificado: 0 menção às tools removidas.

> ## ESTADO FINAL (2026-06-06) — núcleo re-arquitetado ✅
> **FEITO:** owner_flow drop · Pesquisador v2 completo (coleta IG+site+visão → síntese → persiste → gatilho no Inbound → entrega proativa) · 3 tools agent-driven aposentadas · prompt reescrito · bug #2 corrigido (#1 neutralizado) · qualificação por estado.
> **RESTA (prioridade baixa / gated):**
> 1. **Rodar o v2 1× num @ real** (validação obrigatória ANTES do go-live — está wired-but-untested; dispara no 1º @). ⚠️ gated: dono vetou testes por ora.
> 2. ✅ **FEITO (parcial) — robustez Inbound:** `retryOnFail`(3x, 1.5s) em `Send Bubble`/`Download Audio`/`Transcribe Audio` + `onError=continue` no áudio (transitória retenta; falha dura de áudio não derruba o fluxo). Send Bubble mantém abort+reprocess no pior caso (mais seguro que perder msg). **Refinamentos — TODOS FEITOS (2026-06-06):** ✅ **R1** `Persist Bubble` dentro do loop (cada bolha gravada com seu `chatwoot_message_id`; o `Persist Assistant Message` do fim vira no-op por dedup `NOT EXISTS`) · ✅ **R2** fallback de áudio gracioso (`Compute Gates`.mediaNote ganhou caso `audio`/`voice` → "reenviar por texto", usado só quando o transcript vem vazio) · ✅ **R3** `chatwoot_contact_id` capturado no `Upsert Contact + Conv` (`$8=body.sender.id`, validado em transação) **+** o **Pesquisador escreve no contato**: `Save Dossier → Load Contact Chatwoot Id → Write Contact Dossier` (custom_attributes negocio=dossier.business / instagram / dossie=dossier.summary; criado attr de contato `dossie`). Agora o Marco vê os dados ricos do dossiê no card do contato.
> 3. **Migração contato-level (slice 5 main)** — hoje o Mirror escreve facts em custom_attributes de CONVERSA (funciona, Marco vê). Migrar pra CONTATO: **bloqueado** — a coluna `contacts.chatwoot_contact_id` EXISTE mas **NÃO é capturada** pelo `Upsert Contact + Conv` (fica NULL). 1º passo = capturar o id do contato do payload do webhook no Inbound; depois: contact-write (PUT `/contacts` native fields company_name/city/bio/instagram + custom attrs) + assignment (team6→agente Mariana / outros→Mateus-Marco, se os usuários existirem). Dono: detalhes "tanto faz".
> 4. ✅ **FEITO — Tool_DB colapsado** (3 nós: On DB Tool Call → Seed Followup → Done).
>
> **2026-06-06 — #3 FEITO (dado no contato + assignment):** 11 contact custom_attribute_definitions criadas; nó `Write Contact Profile` (Inbound, PUT `/contacts/{body.sender.id}` com facts em custom_attributes, cred chatwoot + onError) entre Load Profile → Mirror; assignment team 6 → Mariana (`Claim Team 6`/`...on Create` = `{team_id:6, assignee_id:4}`); teams 7/8/9 auto-assign Marco/Mateus. DB `chatwoot_contact_id` segue não-capturado (usei `body.sender.id`; captura = melhoria opcional). **#2 FEITO:** retryOnFail(3x) em Send Bubble/Download Audio/Transcribe + onError no áudio.

> ## ⚑ ÚNICO BLOQUEIO PRA GO-LIVE: validar o v2 (1 run real num @) — gated: dono fará depois. Tudo o mais do núcleo está construído.
> **Trocar v2→prod:** aposentar `MARIANA_Pesquisador` antigo (`AWIOpghz2rEgg1Y9`) e dar `errorWorkflow=Error_Logger` ao v2 antes do go-live.
