# Plano — Auditoria crítica do Agent_Mariana + tools/subworkflows

## Context

O dono pediu uma **revisão crítica, cética e questionadora** do núcleo conversacional da Mariana — o `02_MARIANA_Agent`, as **tools** que ele expõe ao LLM e os **subworkflows** que essas tools chamam — validando cada peça contra o **objetivo/propósito** (`Logica-fluxo.md`) e contra o **contrato de montagem** (`docs/contracts/callables.md`), com critérios de aceite claros.

A auditoria foi feita **workflow a workflow, nó a nó**, buscando o estado vivo no n8n (GET fresco por id) e confrontando com a régua. Os achados abaixo são **evidência citada do JSON vivo** (marcados [V]) ou **inferência** [I]. Onde um subagente fraco concluiu errado (ex.: alegar que `gpt-5.4-mini` é "typo/modelo inexistente" — é o cérebro canônico do projeto; ou chamar um `stickyNote` de "dead code" — é anotação de UI), a conclusão foi **descartada**.

**Objetivo do plano:** transformar os achados num conjunto de tarefas priorizadas, cada uma com um **subagente verificador determinístico e cego** (sem o meu contexto) que tenta *refutar* que a tarefa ficou correta.

---

## Método (o que foi verificado)

Fonte: `GET /api/v1/workflows/{id}` (n8n vivo), nomes de arquivo únicos, parse por `python3`. Workflows auditados individualmente:
`720ctWGuuJg3EyRx` (Agent) · `tfvYiYNvLy9E2vJs` (Enrich) · `SACdvgzHgmRx8bAD` (Pesquisador) · `DB1yfnMEtFvVzeM1` (Save_Info) · `fm9yChgcrPXd95e9` (Handoff) · `vue9B9uKlP4pmFvO` (Chatwoot_Sync) · `i3taPBbO9FXre3NB` (Tool_DB) · `ZjFXkgc1khhHoUIJ` (Calendar) · flag `active` do `FIA7Ft9fTdk8gtjv` (Followup).

Régua: `Logica-fluxo.md` (porquê) + `docs/contracts/callables.md` (forma do callable: trigger nomeado · 1 estilo de leitura · nó **Validate/Prep** após o trigger · `queryReplacement` array · identidade uuid→chatwoot 1×na fronteira · saída `{ok:true}`/`{ok:false,error}` · `errorWorkflow` · `events`) + padrão-ouro ASX `03-Finalize-Handoff` (nó **Validate Input** logo após o trigger).

**Docs/skills consultados (versão em uso):** skill `n8n-mcp-tools-expert`; `get_node_types` p/ `toolWorkflow` v2.2 e `if` v2.3; context7 `/n8n-io/n8n-docs`. Fatos confirmados que sustentam as recomendações: (a) **`toolWorkflow` é tool que BLOQUEIA** o turno até o sub-workflow retornar o output ao agente — assíncrono só via `executeWorkflow waitForSubWorkflow:false` interno; (b) o `if` v2.3 com operador `type:"string"`/`notEmpty` e `typeValidation:"loose"` **casta `0`→`"0"` (não-vazio ⇒ TRUE)** — causa-raiz do P0-1; (c) doc de sub-workflow: inputs por campo ainda exigem que o sub-workflow "trate inconsistências/ausências" ⇒ o nó **Validate Input** é prática recomendada, não gold-plating; (d) n8n tem **human-in-the-loop / aprovação por tool de risco** ("modifying records") — governança aplicável a tools perigosas.

---

## Achados (por severidade, com evidência)

### 🔴 P0 — Bugs de correção (quebram a lógica de negócio em produção)

**P0-1 · `set_label_and_attr` corrompe team/assignee no Chatwoot.** O prompt declara essa tool como "opcional, **só marca a conversa**… **Nunca afeta a lógica**" — mas a implementação faz escrita de atribuição incondicional:
- A tool passa **fixos** `team_id: 0, assignee_user_id: 0` (não `$fromAI`). [V]
- No Chatwoot_Sync, `Has Assignment?` usa operador `type:"string", operation:"notEmpty"` com `typeValidation:"loose"` → `0` vira `"0"` → **não-vazio → TRUE**. [V]
- Então `POST Assignment` envia `{team_id:0}` e `POST Set Assignee` envia `{assignee_id: (team_id==6?4:2)}` = **`assignee_id:2`** ao `/assignments`. [V]
- **Efeito:** toda chamada "só label" dispara reatribuição de team/agente — na melhor hipótese o Chatwoot rejeita `team_id:0`, na pior reatribui a conversa ao agente 2. Contradiz o invariante "posse = team" (`maquina-de-estado.md`).

**P0-2 · ⚠️ CORRIGIDO (2026-06-09): FALSO POSITIVO.** Ao buscar o nó fresco antes de editar, o `Enrich Guard` **vivo JÁ tem** a janela de staleness: `... (e.status='done' OR (e.status='running' AND e.claimed_at > now()-interval '15 minutes'))`. O `Claim Running` do Pesquisador grava `claimed_at=now()` a cada run. Logo um `running` travado **auto-cura após 15min** — não trava pra sempre. O achado original veio de uma leitura ERRADA de um subagente (confundiu a versão ativa) que eu propaguei sem reverificar contra o nó vivo; a régua "fetch fresco antes de editar" pegou o erro antes de qualquer edição desnecessária. *(Nice-to-have opcional, não-bug: resetar status→'error' em falha pra retry imediato em vez de esperar 15min.)* — Texto original abaixo, mantido como registro do que foi auditado: ~~O Pesquisador faz `Claim Running` (`status='running'`) e **nunca reseta em falha**; se ele quebra no meio (Apify/Jina/Gemini timeout), o contato fica `running` pra sempre. [V] O guard do Enrich bloqueia se `status IN ('running','done')` — versão **ativa** sem janela de staleness (uma versão anterior tinha `running AND claimed_at > now()-15min`, removida). [V] ⇒ após qualquer falha, `pesquisar_perfil` **nunca mais** dispara pra aquele lead.~~ *(refutado acima)*

**P0-3 · `schedule_followup` é um beco sem saída.** `Followup_Scheduler` (`FIA7Ft9fTdk8gtjv`) está **`active=false`**. [V] O agente semeia `follow_ups` D+1, recebe `{ok:true}`, "promete" retomar — e **nada nunca é enviado**. Some o ROI da nutrição (§3.5 da lógica).

**P0-4 · `schedule_meeting` perde o e-mail do lead.** `lead_email` é coletado pelo agente e declarado no trigger do Calendar, mas **nunca é usado** (não vira convidado do evento, não entra na confirmação). [V] ⇒ o lead **não recebe convite de calendário**; só o Marco tem o evento. O prompt induz a coletar e-mail que é descartado.

### 🟠 P1 — Gaps de contrato (a régua `callables.md` que o dono pediu)

**P1-1 · Falta o nó "Validate Input" em 5 dos 7 callables.** Confirmado **ausente** em: Save_Info, Enrich, Handoff, Chatwoot_Sync, Tool_DB. [V] (Pesquisador tem `Build Targets`+`Score Input`; Calendar tem `Build Context`.) É a tese central do dono: inputs entram crus (sem default/normalização/validação de tipo), cada nó lê do trigger por conta própria. O padrão-ouro ASX (`Validate Input` como 1º nó pós-trigger, e todos lendo dele) não é seguido.

**P1-2 · Nenhum callable retorna `{ok:false,error}` em falha de negócio.** Save_Info, Enrich, Handoff, Chatwoot_Sync, Tool_DB retornam **só `{ok:true}`**. [V] O LLM não distingue sucesso de falha → pode dizer "pronto, pesquisei seu perfil!" quando o guard rejeitou, ou "te chamo semana que vem" quando a nutrição não foi semeada. Fere a prioridade nº1 (qualidade conversacional) e a observabilidade (nº3).

**P1-3 · `events` não é gravado onde a taxonomia pede.** Tool_DB não grava `followup_seeded`; Enrich não grava início/skip de enriquecimento. [V] (Handoff e Calendar gravam corretamente.) Cega o painel/health.

### 🟡 P2 — Prompt ↔ implementação divergem (o agente "promete" o que o fluxo não entrega)

**P2-1 · "@ ou **site**" não é suportado.** Prompt (`<abertura>`/`<instagram>`/desc. da tool) diz aceitar "@ do Instagram (ou **site**)". Mas Enrich só normaliza handle de IG e o Pesquisador (`Build Targets`) constrói `instagram.com/{handle}` — um **site puro (sem IG) é mal-tratado**. [V] O site só é lido via `externalUrl` do *perfil* de IG. ⇒ promessa do prompt sem suporte no fluxo.

**P2-2 · Parâmetros mortos/extras nas tools.** `schedule_followup` passa `action:"seed_followup"` mas o Tool_DB **ignora `action`** (SQL hardcoded `tipo='d1'`). [V] `schedule_meeting` declara `lead_id` no schema mas **não passa** (vestigial) e passa `lead_email` que não é usado. [V] `set_label_and_attr` passa os `0`s nocivos (P0-1).

**P2-3 · Promessa "todos os ids automáticos".** Prompt diz "conversation_id, contact_id e chatwoot_conversation_id JÁ vão em **toda** tool" — mas `salvar_info` só recebe `contact_id`, `schedule_followup` só `contact_id`, `set_label_and_attr` só `conversation_id`. [V] Inofensivo, mas impreciso.

### 🔵 Consolidação Enrich × Pesquisador (pergunta explícita do dono)

Fiação real (corrige a premissa do dono): **Agent → `pesquisar_perfil` → Enrich → `Fire Pesquisador` (async, `waitForSubWorkflow:false`) → Pesquisador**. O agente **não** chama o Pesquisador direto. [V] O Enrich faz 3 coisas: (1) **Normalize IG** — **duplicado** no `Build Targets` do Pesquisador; (2) **Enrich Guard** (anti-reprocesso) — sobrepõe ao `Claim Running` do Pesquisador; (3) **fronteira fire-and-forget** — o **único valor real e insubstituível** (sem ela, a tool bloquearia o turno do agente por 120–240s de Apify). ⇒ Enrich **não é puro overengineering**, mas tem redundância removível.
**Recomendação (Opção A):** manter o Enrich como *shim* assíncrono fino (trigger→guard→fire), **remover a normalização duplicada** (deixar no Pesquisador), e **fundir o guard com o claim idempotente** resolvendo P0-2 (claim que reseta `running` velho). **Não "deletar o Enrich"** — doc-confirmado: como `toolWorkflow` bloqueia o turno, o único jeito de não travar o agente por 120–240s de Apify é o `waitForSubWorkflow:false` que vive no Enrich. Eliminá-lo exigiria bloquear o agente ou reestruturar o Pesquisador pra "claim-and-detach" (pior). Logo, **unificar = enxugar o Enrich, não removê-lo.**

### 🔵 Pesquisador — cobertura (perguntas explícitas do dono)

- **Escreve o summary no contato do Chatwoot?** SIM — attr `dossie` = `summary_to_save`, **e** `conversation_summaries.summary` (mesmo texto). [V]
- **Só extrai Instagram?** NÃO — também **site** (Jina no `externalUrl`) e **visual** (Gemini). [V] (mas site só via IG — ver P2-1).
- **Estrutura nicho/produtos/serviços?** **Parcial** — há `business`/`content_strategy`/`positioning`/`gaps_detected`, mas **não há campo dedicado de nicho nem de produtos/serviços**; ficam implícitos no `business`. [V] Enhancement possível se o dossiê/`lead_facts` devem estruturar isso.

### 🔵 `salvar_info(facts)` — blob vs chaves detalhadas (pergunta explícita do dono)

Hoje: `facts` (1 objeto JSON) → `jsonb_each_text($2::jsonb)` → upsert por chave `ON CONFLICT (contact_id,key)`, filtrando sentinelas ('n/a','nao'…), `confidence 0.9`. [V] Idioma Postgres limpo e atômico. **Riscos:** (a) **sem guard `JSON.parse`** — se o LLM mandar JSON **stringificado**, `JSON.stringify(facts||{})` re-encapa → `$2::jsonb` vira string escalar → `jsonb_each_text` **erra**; (b) **sem whitelist** — chave com typo é salva **e espelhada** como custom_attribute no Chatwoot (drift); (c) números viram texto; (d) sem feedback do que salvou.
**Recomendação:** **manter o blob** (interface simples, alinhada a "o agente decide o que persistir", extensível) **e endurecê-lo** num `Validate Input`: `JSON.parse` defensivo, **whitelist** das chaves conhecidas (ignora/sinaliza desconhecidas), coerção de tipo, e retorno `{ok, saved_keys, ignored_keys}`. Melhor que explodir em 11 inputs (incharia a assinatura e tiraria flexibilidade).

### 🔵 Idioma PT-BR (pergunta explícita do dono)

Conteúdo de negócio (prompts, mensagens ao lead, prompt do Gemini, confirmação, msg proativa, fallback) está **100% PT-BR**. [V] Inglês só em: **nomes de nós** (convenção aceita), **slugs de label** no Chatwoot (`escalation_price`/`compliance_hold`/`lead_request`/`unqualified` vs o único PT `qualificado` → inconsistente, visível ao time humano) e **enums `event_type`** (canônicos — manter). Docs: PT-BR. ⇒ item real só os slugs de label (baixa prioridade/consistência).

### 🟣 Racionalização do inventário — *precisa existir? dá pra unificar?* (lente pedida pelo dono)

Distinção-chave que evita erro: **tool exposta ao LLM** (superfície do agente) **≠ subworkflow de infra** (escritor único). Reduzir a superfície do agente melhora a escolha de tool pelo LLM; a infra pode continuar.

| Tool (LLM) → alvo | Veredito | Porquê |
|---|---|---|
| `buscar_conhecimento` (RAG) | **MANTER** | Essencial; pull de conhecimento. |
| `salvar_info` → Save_Info | **MANTER + endurecer** | Memória do lead; blob ok, falta Validate (parse/whitelist/feedback). |
| `pesquisar_perfil` → Enrich → Pesquisador | **MANTER, UNIFICAR (enxugar)** | Enrich vira shim async fino; remove normalização duplicada; funde guard+claim. Não deletar (async). |
| `schedule_meeting` → Calendar | **MANTER + corrigir** | Essencial; `lead_email` descartado, `lead_id` vestigial. |
| `request_handoff_marco` → Handoff | **MANTER + corrigir** | Essencial; ordem Persist→Sync, Validate, saída de erro. |
| `schedule_followup` → Tool_DB | **SIMPLIFICAR + resolver beco** | `action` vestigial (multiplexer que nunca existiu) → vira single-purpose; e a nutrição está OFF (P0-3). "Tool_DB" genérico é overengineering p/ 1 ação. |
| `set_label_and_attr` → Chatwoot_Sync | **QUESTIONÁVEL → candidato a REMOÇÃO** | É o caso que o dono levantou. Hoje: footgun (P0-1), "opcional/nunca afeta a lógica" mas reatribui team/agente. As labels que importam já saem **determinísticas** do handoff/calendar/enrich. Dar ao LLM label livre = sprawl/inconsistência sem whitelist. Por "agente conversa / fluxo injeta", rotular é decisão de **fluxo**, não de conversa. ⇒ **remover a TOOL** (e deixar label como efeito-colateral determinístico) **ou** mantê-la *labels-only + whitelist* sem team/assignee. |
| *(infra)* `Tool_Chatwoot_Sync` | **MANTER (infra)** | Escritor único de team/label/nota; usado por handoff/calendar/inbound. Remover a *tool* `set_label` **não** remove esta infra. Corrigir gate `0` + saída de erro. |

**Síntese da existência/unificação:** das 7 tools do agente → 5 mantêm, **1 unifica** (`pesquisar_perfil`: enxuga Enrich no Pesquisador), **1 simplifica** (`schedule_followup`/Tool_DB: tira o `action` morto), **1 candidata a sumir** (`set_label_and_attr`). Nenhum *subworkflow de infra* (Chatwoot_Sync) é deletado — só a superfície do LLM encolhe.

---

## Decisões (travadas 2026-06-09)

1. `set_label_and_attr` → **REMOVER** a tool; labels viram efeito determinístico do fluxo; `Tool_Chatwoot_Sync` (infra) permanece.
2. Enrich × Pesquisador → **manter SEPARADOS** (o boundary async justifica os dois). Não "enxugar por enxugar": foco em **qualidade/performance/correção** (P0-2 stuck-running). Normalização de IG vira **fonte única** no Pesquisador (mudança mínima, sem reorganizar topologia).
3. Escopo → **tudo num plano só** (P0 + P1 + consolidação-correção + enhancements + idioma).
4. `salvar_info` → **blob + Validate Input** (parse/whitelist/coerção/feedback).
5. Followup → **gatear a tool** por ora; **ativar** o `Followup_Scheduler` = ação de prod, **só com OK explícito**.

## Plano de ação (definitivo, clusters A–I)

> Toda edição segue os gotchas: `queryReplacement` em array; PUT via REST filtrando `settings` p/ `{executionOrder,errorWorkflow,timezone,save*,executionTimeout}`; **fetch fresco** pós-edição (nome único); `renameNode` não atualiza `$('Nó')` em código (corrigir à mão). **Relatar antes** de ativar workflow / rodar DDL.

**Cluster A — Remover `set_label_and_attr` + blindar Chatwoot_Sync** *(resolve P0-1)*
- A1. Agent `720ctWGuuJg3EyRx`: remover o nó-tool `set_label_and_attr` e **toda** menção no system prompt (`<ferramentas>`, `<gatilhos_de_ferramenta>`, capacidade label).
- A2. Garantir que as labels úteis ao time humano saem **determinísticas** do fluxo: handoff (`qualificado`/`handoff_done`/`unqualified`…) e calendar (`agendado`) já aplicam; conferir cobertura e, se faltar tag de estágio, aplicá-la via `Tool_Chatwoot_Sync` no ponto certo.
- A3. `Tool_Chatwoot_Sync` `vue9B9uKlP4pmFvO`: (i) gate `Has Assignment?` → **numérico `> 0`** (não `string/notEmpty`); (ii) `POST Set Assignee` só com assignee real — substituir o hardcode `team==6?4:2` por mapa team→assignee **explícito e documentado** (quem é 2/4); (iii) **Validate Input** após o trigger; (iv) saída `{ok:false,error}`.

**Cluster B — Correção Enrich/Pesquisador (separados)** *(resolve P0-2)*
- B1. Idempotência sã: `Claim Running` do Pesquisador atômico e **auto-recuperável** — vence só se não houver `done` nem `running` fresco; `running` velho (> janela) reclaimável; em FALHA o status volta a `error`/livre (errorWorkflow dedicado ou catch). Reintroduzir a **janela de staleness** no guard do Enrich (a versão ativa perdeu).
- B2. Enrich: **Validate Input** (todos os inputs), saída `{ok:false,error}`, `events('enrichment_started'|'enrichment_skipped')`. Normalização de IG: **fonte única no Pesquisador** (Enrich deixa de duplicar).

**Cluster C — Contrato nos 5 callables** *(resolve P1-1/2/3)*
- C1. **Validate Input** (1º nó pós-trigger; Set/Code) em Save_Info, Enrich, Handoff, Chatwoot_Sync, Tool_DB — extrai/defaulta/normaliza/valida **todos** os inputs; demais nós leem dele por nome.
- C2. `salvar_info` (`DB1yfnMEtFvVzeM1`): Validate Input com **`JSON.parse` defensivo** (aceita objeto OU string), **whitelist** das chaves canônicas (ignora/sinaliza desconhecidas), coerção de tipo, retorno `{ok:true, saved_keys:[…], ignored_keys:[…]}`. Nota no prompt: vocabulário fixo; chave fora dele é ignorada.
- C3. `{ok:false,error}` em falha de negócio nos 5 (o LLM lê o resultado e ajusta a fala).
- C4. `events` faltantes: `followup_seeded` (Tool_DB), `enrichment_*` (Enrich).

**Cluster D — Calendar** *(resolve P0-4 + input vestigial)*
- D1. `ZjFXkgc1khhHoUIJ`: usar `lead_email` como **convidado** do evento (convite real). Aceite: com e-mail, o lead é attendee.
- D2. `lead_id`: o agente passa OU remover do schema (hoje declarado e não-passado; Calendar resolve lead por `conversation_id`).

**Cluster E — Ordem do Handoff** *(resolve risco de divergência)*
- E1. `fm9yChgcrPXd95e9`: reordenar para **Build Plan → Persist Lead State → Call Chatwoot Sync → Log** (DB primeiro = gate fail-safe).

**Cluster F — Followup** *(resolve P0-3)*
- F1. Gatear `schedule_followup` enquanto `FIA7Ft9fTdk8gtjv` está `active=false`: ajustar `<gatilhos>`/`<qualificacao>` pra **não prometer** retomada automática (encerrar de porta aberta). Ativar o scheduler + validar cadência (D+1/D+3/D+7/mensal, janela 24h/HSM) **só com OK explícito**.
- **Decisão do dono (2026-06-10):** scheduler fica **pausado de propósito** (período de ajustes) e foi **revisado** (não gatear o prompt, não ativar agora). Revisão abaixo no Log.

**Cluster G — Prompt ↔ implementação** *(resolve P2)*
- G1. "(ou site)": ajustar o prompt à realidade IG-primária (o suporte a site puro é I2).
- G2. Remover params mortos (`action` em Tool_DB, `lead_id` em Calendar); corrigir "todos os ids automáticos" (listar por tool o que é auto).

**Cluster H — Tool_DB simplificar** *(resolve overengineering)*
- H1. `i3taPBbO9FXre3NB`: tirar o `action` vestigial → `schedule_followup` single-purpose; Validate Input; `{ok:false,error}`; `events('followup_seeded')` (junto de C/F).

**Cluster I — Enhancements (qualidade) + idioma**
- I1. Estruturar **nicho/produtos/serviços** no `Dossier Schema` do Pesquisador (+ espelhar em `lead_facts`, ex.: `nicho`, `produtos`). Eleva o dossiê do Marco e a personalização.
- I2. (opcional) suportar **site puro** como input de pesquisa (Build Targets aceitar URL de site sem IG).
- I3. Idioma: decidir slugs de label PT-BR vs documentá-los como chaves EN (enums `event_type` permanecem canônicos).

---

## Subagentes verificadores determinísticos (cegos, anti-confirmação)

> **Regra:** cada verificador recebe **só** o id do workflow, os **critérios de aceite binários** e as **perguntas céticas** — **nunca** o meu contexto, nem "a tarefa foi feita". Deve **buscar fresco** (`GET .../workflows/{id}`, nome único), julgar de forma independente e **tentar refutar**. Saída: PASS/FAIL por critério, com citação do JSON. (Padrão `n8n-verificacao-fetch-fresh` + `verificar-antes-de-afirmar`.)

**Prompt-base (idêntico p/ todos; trocar só o bloco ALVO/CRITÉRIOS/CÉTICAS):**
> "Você é um auditor cético e independente. NÃO sei se a mudança abaixo foi feita corretamente — sua missão é **tentar provar que está ERRADA**. Busque o(s) workflow(s) fresco via `GET https://alma.n8n.almaconvert.com.br/api/v1/workflows/{id}` (key em `.claude/CREDENCIAIS.md`, header `X-N8N-API-KEY`), nome de arquivo único, parse com `python3`. Para cada CRITÉRIO devolva PASS/FAIL **com citação literal do JSON** (nó+expressão). Responda também cada PERGUNTA CÉTICA. Liste o que NÃO conseguiu verificar. Não confie em nome de nó nem em comentário — confie na fiação e nas expressões. Marque [VERIFICADO: citado] vs [INFERIDO]."

**V-A · Remoção do set_label + Chatwoot_Sync** — Alvo: `720ctWGuuJg3EyRx`, `vue9B9uKlP4pmFvO`.
- Critérios: (1) em 720 não há nó `toolWorkflow` chamado `set_label_and_attr` nem tool do agente apontando p/ `vue9B9uKlP4pmFvO`; (2) o `systemMessage` de 720 não contém `set_label` nem instrução de o agente aplicar label; (3) em `vue9B9uKlP4pmFvO`, `Has Assignment?` compara **numérico `>0`** (não `string/notEmpty`); (4) com `team_id` 0/null/"" **e** `assignee_user_id` 0/null/"", **nenhum** POST a `/assignments` é emitido (trace todos os caminhos); (5) há saída `{ok:false,error}`.
- Céticas: team_id `"0"` (string) ainda barra? `POST Set Assignee` dispara com assignee derivado de 0? sobrou menção órfã a label no prompt? as labels que o time humano filtra ainda saem de algum nó determinístico (handoff/calendar)? cite.

**V-B · Idempotência Enrich/Pesquisador** — Alvo: `tfvYiYNvLy9E2vJs`, `SACdvgzHgmRx8bAD`.
- Critérios: (1) em falha de qualquer nó do Pesquisador, `enriquecimento.status` deixa de ficar `running` (cite o mecanismo); (2) o claim/guard permite re-disparo quando há `running` mais velho que a janela (cite SQL+janela); (3) contato `status='running'` com `claimed_at` antigo **não** fica bloqueado pra sempre; (4) Enrich tem Validate Input e `{ok:false,error}`.
- Céticas: 2 disparos simultâneos pro mesmo contato — os dois passam (race)? se o Pesquisador morre no timeout do Apify, o próximo `pesquisar_perfil` re-dispara? cite. a normalização de IG está em **um** lugar só? guard com 0 linhas para o fluxo onde deveria seguir?

**V-C · Validate Input + {ok:false} + events + salvar_info** — Alvo: `DB1yfnMEtFvVzeM1`, `tfvYiYNvLy9E2vJs`, `fm9yChgcrPXd95e9`, `vue9B9uKlP4pmFvO`, `i3taPBbO9FXre3NB`.
- Critérios (por workflow): (1) o 1º nó após o trigger é Validate/Prep (Set/Code) que referencia **todos** os inputs declarados, e os nós a jusante leem **dele** (não do trigger direto); (2) existe `{ok:false,error}` num caminho de falha; (3) **salvar_info:** `facts` como **string** JSON não quebra (parse defensivo); chave fora da whitelist (ex.: `negocii`) **não** é gravada nem espelhada no Chatwoot; o retorno traz `saved_keys`/`ignored_keys`; (4) `followup_seeded` (Tool_DB) e `enrichment_*` (Enrich) são gravados em `events`.
- Céticas: o Validate cobre TODOS os inputs (cite os que faltam)? `faturamento` numérico é coerido p/ número ou vira texto? `facts={}` retorna honesto (`saved_keys:[]`)? a whitelist está sincronizada com o vocabulário do prompt?

**V-D · Calendar** — Alvo: `ZjFXkgc1khhHoUIJ`.
- Critérios: (1) no path `create` com `lead_email` presente, o nó googleCalendar inclui o lead como **attendee** (cite o param); (2) nenhum input declarado fica sem uso (`lead_id` resolvido ou removido); (3) a confirmação ao lead é PT-BR e sai do **fluxo**.
- Céticas: sem e-mail o create ainda funciona? o convite vai pro lead E pro Marco? duração 45min/Meet/timezone corretos?

**V-E · Ordem do Handoff** — Alvo: `fm9yChgcrPXd95e9`.
- Critérios: connections = `Build Plan → Persist Lead State → Call Chatwoot Sync → Log → Done` (Persist **antes** do Sync); `leads.status` + `conversations.current_team_id` gravados antes do Sync.
- Céticas: se o Sync falhar, o DB já reflete a posse (gate fail-safe)? Persist com 0 linhas para o fluxo antes do Sync? o mapa outcome→team/status bate com `maquina-de-estado.md`?

**V-F · Followup gate** — Alvo: `720ctWGuuJg3EyRx`, `i3taPBbO9FXre3NB`, `FIA7Ft9fTdk8gtjv`.
- Critérios: ou (a) `FIA7…` `active=true` + cadência/janela validadas, ou (b) o prompt **não** promete retomada automática e/ou a tool sinaliza no-op. Proibido "promessa sem entrega".
- Céticas: o agente diz "te chamo semana que vem" e nada dispara? se ativaram o scheduler, janela 24h/HSM e gate team=6 corretos?

**V-G · Prompt ↔ implementação** — Alvo: `720ctWGuuJg3EyRx` + schemas das tools.
- Critérios: cada afirmação do prompt sobre uma tool corresponde ao schema real (inputs; "(ou site)" realista; "ids automáticos" preciso; sem param morto `action`/`lead_id`).
- Céticas: sobra promessa no prompt sem suporte no fluxo? algum input declarado numa tool não é passado nem usado?

**V-H · Tool_DB** — Alvo: `i3taPBbO9FXre3NB`.
- Critérios: sem `action` vestigial (ou multiplexer real); Validate Input; `{ok:false,error}`; `events('followup_seeded')`; seed D+1 correto (`due_at`, `tipo`, dedup).
- Céticas: 0-row do `INSERT…SELECT` reporta honestamente? a dedup cobre d1/d3/d7/mensal?

**V-I · Enhancements/idioma** — Alvo: `SACdvgzHgmRx8bAD` + schema.
- Critérios: dossiê tem campos de **nicho/produtos**; (se feito) site puro suportado; decisão de idioma de label aplicada/documentada.
- Céticas: a síntese preenche nicho/produtos **só com âncora real** (anti-alucinação)? site puro não quebra o `Build Targets`?

**V-X · Coerência cross-workflow (rodar por último)** — Alvo: TODOS. Verifica que o estado compartilhado é escrito/lido consistente em todos os WFs que o tocam, sem divergência Chatwoot×DB: `conversations.current_team_id` (quem escreve vs quem lê no gate), `enriquecimento.status`, `lead_facts`↔custom_attributes, `conversation_summaries.summary`↔attr `dossie`. Céticas: existe caminho que move team no Chatwoot sem `UPDATE current_team_id` (ou vice-versa)? algum WF lê `meta.team.id` do payload no gate (proibido)?

---

## Verificação end-to-end (como provar)

- **Estática:** verificadores cegos por workflow (acima) + re-fetch fresco pós-edição.
- **Dinâmica:** `execute_workflow`/execução real de cada callable com payloads de borda (facts stringificado; só-label; outcome desconhecido; contato preso em `running`; e-mail presente) e inspeção de `events`/Chatwoot/Supabase.
- **Conversacional:** rodar o agente num caso real (lead dá @, qualifica, agenda) e conferir que cada tool reporta resultado fiel e o estado (team/lead_facts/agendamento) bate.

---

## Changelog & Status (persiste entre sessões)

> **Por que existe:** este plano é longo e roda em **várias sessões**. Este bloco é a **memória de execução** — cada sessão lê o status aqui ANTES de agir e atualiza ao terminar, pra não reprocessar nem perder contexto/qualidade. Mantém a régua: nunca "re-corrigir o que já está certo" ([[n8n-verificacao-fetch-fresh]]); separar fato verificado de inferência ([[verificar-antes-de-afirmar]]).
>
> **🔁 Passo 0 (1ª sessão de execução, antes de qualquer edição de workflow):** copiar este plano para **`docs/PLANO-AUDITORIA-AGENT.md`** no repo e versionar (commit). A partir daí, o doc do repo é a fonte durável; o arquivo de plano de sessão é descartável.
>
> **Protocolo por sessão:** (1) ler a Tabela de status; (2) pegar o próximo cluster não-DONE (respeitando dependências: B antes de F/H no que toca idempotência; X por último); (3) implementar; (4) rodar o **verificador cego** correspondente (V-*) e **colar o veredito** no Log; (5) atualizar status; (6) ao fechar um cluster, refletir a divergência resolvida em **`PONTOS-DE-ATENCAO.md`** (convenção do projeto) e **commit**. Ações de prod (ativar workflow, DDL) só com **OK explícito** do dono.
>
> **Notas operacionais (como aplicar edições):** as mudanças são no **n8n VIVO** via REST PUT. Fluxo por edição: (1) **GET fresco** do workflow (nunca confiar em snapshot stale nem em conclusão de subagente sem conferir o nó vivo — foi assim que o P0-2 foi refutado); (2) montar o novo JSON em `/tmp/n8n_put_body.json`, filtrando `settings` p/ `{executionOrder,errorWorkflow,timezone,save*,executionTimeout}`; (3) aplicar com **UM `curl` standalone** `curl -sS -X PUT -H "X-N8N-API-KEY: <N8N_API_KEY de .claude/CREDENCIAIS.md>" -H "Content-Type: application/json" --data @/tmp/n8n_put_body.json "https://alma.n8n.almaconvert.com.br/api/v1/workflows/<id>"` — **o dono aprova cada PUT na hora**; o agente **não** consegue se auto-conceder permissão (nem editar `settings.local.json` pra isso). (4) **re-GET e verificar**; (5) rodar o verificador cego V-*. **Padrão do Validate Input** (receita do Save_Info, replicar): nó `Code` logo após o trigger lendo `$('<Trigger>').first().json.*`, devolvendo objeto limpo + `error`; nós a jusante passam a ler de `$('Validate Input')`; `Done`/Set final devolve `{ok: error===null, error, ...}`. **Mapa assignee Chatwoot:** `2=Marco`, `4=Mariana (bot)`, `1=Mateus (admin)`; teams `6=mariana sdr / 7=marco / 8=acompanhamento / 9=desqualificados`.

### Tabela de status
| Cluster | Escopo | Status | Verificador | Sessão/data |
|---|---|---|---|---|
| A | Remover `set_label_and_attr` + blindar Chatwoot_Sync | ✅ DONE — V-A PASS (Validate+`{ok:false}` do Sync → C) | V-A | 2026-06-09 |
| B | Idempotência Enrich/Pesquisador | ✅ DONE — P0-2 falso positivo (janela 15min já live); B1 reset-`error` feito sob **D-4**; contrato Enrich sob C | V-B | 2026-06-09 |
| C | Validate Input + `{ok:false}` + events + salvar_info | ✅ DONE — V-C PASS 5/5. **Resíduo:** nota-no-prompt do C2 (chave ignorada) pendente → Log | V-C | 2026-06-09 |
| D | Calendar (e-mail convidado / lead_id) | ✅ DONE — V-D PASS 5/5 (1 ressalva runtime: resolução da expr de attendees) | V-D | 2026-06-09 |
| E | Ordem do Handoff (Persist→Sync) | ✅ DONE (live, verificado) | V-E | 2026-06-09 |
| F | Followup gate | ⏸️ PAUSADO (decisão do dono) + REVISADO + CORRIGIDO — V-F PASS 9/9. Gate de reativação: #5 opt-out (nada SETA `do_not_contact`) → PONTOS Abertos | V-F | 2026-06-10 |
| G | Prompt ↔ implementação | ✅ DONE — V-G PASS (após corrigir 'site' residual). Data-flow do Agent confirmado. v2 do Pesquisador → `docs/features/` | V-G | 2026-06-10 |
| H | Tool_DB simplificar (`action` morto) | ✅ DONE (junto de C — single-purpose live) | V-H | 2026-06-09 |
| I | Enhancements (nicho/produtos) + idioma | ⬜ TODO | V-I | — |
| X | Coerência cross-workflow (rodar por último) | ✅ DONE — espinha coerente; **D-2/D-4/D-6 CORRIGIDOS** (live); abertos: D-1 (runtime), D-3 (opt-out), D-5/D-7 (baixos) | V-X | 2026-06-10 |

Legenda: ⬜ TODO · 🟨 EM ANDAMENTO · ✅ DONE (verificador PASS, citado) · ⛔ BLOQUEADO (precisa OK/decisão do dono).

### Log de sessões
- **2026-06-09 — Auditoria + plano (sessão atual).** Levantamento **nó-a-nó** dos 8 workflows (Agent `720ctWGuuJg3EyRx` + 7 callables) via fetch fresco do n8n vivo; achados P0/P1/P2 + racionalização do inventário de tools; mecânica do bug `team_id=0` verificada ponta-a-ponta; docs/skills consultados (n8n `toolWorkflow` v2.2 bloqueia turno; `if` v2.3 casta `0`→`"0"`). **Decisões travadas:** set_label removido · Enrich/Pesquisador separados (sem enxugar por enxugar) · escopo total · salvar_info blob+Validate · followup gateado. **Nenhuma edição de workflow feita ainda.** Próximo: Passo 0 (persistir no repo) → Cluster A.
- **2026-06-09 — Execução Cluster A (parcial).** Passo 0 feito (este doc commitado `44df8ac`). **A1 APLICADO AO VIVO** em `720ctWGuuJg3EyRx` via REST PUT (HTTP 200, verificado): nó-tool `set_label_and_attr` + conexão `ai_tool` removidos, linha do prompt removida, workflow segue `active`, 5 tools restantes intactas (`schedule_meeting`/`request_handoff_marco`/`schedule_followup`/`salvar_info`/`pesquisar_perfil`). **A2 confirmado:** labels úteis já saem determinísticas (handoff `['handoff_done',<label>]`; calendar `['agendado']`). **A3 (gate `Has Assignment?` → numérico `team_id>0` em `vue9B9uKlP4pmFvO`) BLOQUEADO** pelo classificador de permissão (edição de workflow de prod exige aprovação). Validate Input + `{ok:false}` do Chatwoot_Sync ficam no Cluster C. **Pendente: decisão do dono sobre como aplicar as edições de prod restantes.**
- **2026-06-09 — Cluster A CONCLUÍDO (live).** Dono optou por aprovar cada PUT na hora (auto-grant de permissão pelo agente é bloqueado por design). **A3 aplicado** via REST PUT (HTTP 200): `Has Assignment?` em `vue9B9uKlP4pmFvO` agora compara `team_id > 0` (operator `number/gt`), condição única (sem `assignee_user_id`). **V-A (verificador cego) PASSOU** nos 4 critérios: sem `set_label` no Agent (5 tools restantes), sem resíduo no prompt, gate numérico, e `team_id` 0/"0"/""/null → FALSE (nenhum POST `/assignments`). Observações do verificador: labels úteis seguem determinísticas (handoff/calendar) — OK; `assignee_user_id` virou input legado inofensivo → limpar em C/G. **P0-1 RESOLVIDO.** Pendente do Sync (Validate Input + `{ok:false}` + remover input legado) → Cluster C. Próximo: Cluster B (idempotência Enrich/Pesquisador, P0-2).
- **2026-06-09 — Cluster B: P0-2 REFUTADO (sem edição).** Ao buscar o `Enrich Guard` fresco antes de editar, ele **já tem** a janela de staleness 15min (live); o `Claim Running` grava `claimed_at=now()`. ⇒ `running` travado auto-cura em 15min, não trava pra sempre. P0-2 era leitura errada de subagente que eu propaguei; a disciplina fetch-fresco pegou antes de qualquer PUT desnecessário. **Nada editado no Enrich/Pesquisador.** Itens de contrato do Enrich (Validate/`{ok:false}`/events) seguem no Cluster C. **P0-3 reconfirmado:** `04_MARIANA_Followup_Scheduler` `active=false` (live). Próximo: definir com o dono se segue para Cluster C (contrato dos 5 callables) agora ou em nova sessão — ambos P0 de produção já tratados (P0-1 corrigido, P0-2 inexistente).
- **2026-06-09 — Cluster C (1/5): Save_Info ✅ (live).** Inserido nó `Validate Input` (Code) em `DB1yfnMEtFvVzeM1` logo após o trigger: `JSON.parse` defensivo (aceita `facts` objeto OU string), whitelist das 11 chaves canônicas, coerção p/ string trim, drop de sentinelas. Upsert/Load passam a ler de `Validate Input`. `Done` agora retorna `{ok, error, saved_keys, ignored_keys}` (`ok=false` em `invalid_facts_json`/`facts_not_object`). PUT HTTP 200, estrutura verificada, lógica testada (obj/stringified/malformed). Resolve o risco do blob stringificado + drift de chave. Falta V-C cego (rodar após os 5). Próximo: Tool_DB (C+H).
- **2026-06-09 — Cluster E + C(Handoff) ✅ (live).** `fm9yChgcrPXd95e9` reordenado: `Build Plan → Persist Lead State → Call Chatwoot Sync → Log → Done` (DB **antes** do Chatwoot = gate fail-safe). Verificado que nenhum nó lê saída de Persist/Sync (reorder seguro) e a cadeia nova confirmada via re-fetch. Handoff já satisfaz o Validate Input (o `Build Plan` é o prep: normaliza `outcome`, defaulta `reason`/`summary`); outcome desconhecido escala pra humano (team 7) com segurança + é logado no evento — sem caso de `{ok:false}`. **Restante do Cluster C: Enrich, Chatwoot_Sync, Tool_DB.** Itens menores remanescentes: D (calendar e-mail, verificar antes), F (followup gate), G (prompt/params), I (enhancements), X (verificador cross-workflow). Bom ponto de checkpoint — todos os P0 e o pedido do salvar_info já entregues.
- **2026-06-09 — Cluster C CONCLUÍDO (5/5) + Cluster H (live, 4 PUTs aprovados na hora).** Fechados os 3 callables restantes + hardening do Handoff. Schema real conferido (Supabase) antes do SQL; **FK descoberta** em `events` (`conversation_id`→conversations, `contact_id`→contacts) → todos os event-writes passaram a resolver id via subquery (id real ou NULL, nunca aborta). SQLs validados em `BEGIN…ROLLBACK`.
  - **Tool_DB** (`i3taPBbO9FXre3NB`) [+H]: removido `action` do trigger/Done; `Validate Input`; `Seed Followup` = **CTE single-statement** (1 linha sempre: `lead_found`/`seeded`/`already_scheduled`) gravando `events('followup_seeded')` atômico (dedup d1/d3/d7/monthly preservado); `Done` → `{ok,error,seeded,already_scheduled}` distinguindo `lead_not_found`/`already_scheduled`/`seeded`.
  - **Enrich** (`tfvYiYNvLy9E2vJs`): `Validate Input` (4 inputs); **`Normalize IG` removido** (fonte única confirmada no `Build Targets` do Pesquisador `SACdvgzHgmRx8bAD`); `events('enrichment_started'|'enrichment_skipped')` por ramo do IF; guard null-safe + janela 15min; `Fire Pesquisador` segue `waitForSubWorkflow:false`; `Done` → `{ok,enriched,reason}`.
  - **Chatwoot_Sync** (`vue9B9uKlP4pmFvO`): `Validate Input` (6 inputs) + gate `Input Valid?`; **7 refs `On Tool Call`→`Validate Input`** (downstream não lê mais o trigger); `assignee_user_id` honrado (fallback documentado `team 6→4 Mariana, outros→2 Marco`); `Build Response` → `{ok,error}`. Gate numérico do Cluster A preservado.
  - **Handoff** (`fm9yChgcrPXd95e9`): `Log Handoff Event` blindado FK-safe (uniformiza padrão).
  - **V-C (verificador cego) PASSOU 5/5** — Validate/`{ok:false}`/events/queryReplacement-array citados; executou a CTE do Tool_DB (contato inexistente → 1 linha, 0 escritas) e confirmou **whitelist do `salvar_info` idêntica ao vocabulário do prompt do Agent**. **P1-1/P1-2/P1-3 RESOLVIDOS.**
  - **Ressalvas não-bloqueantes do V-C → `PONTOS-DE-ATENCAO.md` (Abertos):** (a) `Merge Labels` apaga labels se o GET do Chatwoot falhar; (b) `Save_Info → Load Contact CID` (SELECT) trava o fluxo se o contato não existir. Ambas latentes (protegidas pelo contrato upstream), candidatas a próxima passada.
  - **Vestígio p/ Cluster G:** o Agent (`720ctWGuuJg3EyRx`) ainda envia `action:"seed_followup"` no `schedule_followup` (ignorado pelo trigger) e tem `cachedResultName` stale — limpar no schema da tool (G2).
  - **Próximo cluster não-DONE: D** (Calendar — `lead_email` como convidado + `lead_id` vestigial; verificar o WF vivo antes de editar).
- **2026-06-09 — Cluster D CONCLUÍDO (live, 1 PUT aprovado na hora).** Calendar `ZjFXkgc1khhHoUIJ`. **Decisão do dono:** convite só pro lead (`sendUpdates:'externalOnly'`). Confirmado no **código-fonte do nó** `googleCalendar` v1.3 que `attendees` precisa resolver p/ array de strings (`.forEach(a=>a.split(','))`) — e-mail vazio geraria `{email:''}` (Google rejeita). **Blindagem:** `Build Context` computa `attendees = leadEmail ? [leadEmail] : []` com regex de validação (vazio/malformado → `[]`, inofensivo); `Create Event.additionalFields` ganhou `attendees: ={{ $('Build Context')...attendees }}` + `sendUpdates:'externalOnly'`. **D2:** `lead_id` removido do trigger (vestigial — `Persist Agendamento` resolve por `conversation_id`; o `lead_id` resolvido que o `Create Pre-call Reminder` usa permanece). **V-D PASS 5/5** (attendee+externalOnly; vazio→`[]` não quebra; sem input órfão; confirmação PT-BR; queryReplacement array). Ressalva runtime do V-D: a resolução da expr-de-campo→array do `attendees` só fecha 100% com execução real (sem histórico) — padrão idêntico (`labels_add: ={{ ['agendado'] }}`) já roda no mesmo WF. Edge não-bloqueante (→ próxima passada): `Load Conv Window` (SELECT) sem `alwaysOutputData` pararia se a conversa não existir (protegido pelo contrato). **P0-4 RESOLVIDO.** Próximo não-DONE: **F** (Followup gate — ativar `FIA7Ft9fTdk8gtjv` é ação de prod = só com OK explícito; alternativa = gatear o prompt do Agent pra não prometer retomada).
- **2026-06-10 — Cluster F: REVISÃO do `FIA7Ft9fTdk8gtjv` (mantido PAUSADO por decisão do dono).** O dono optou por deixar o scheduler `active=false` durante os ajustes e **revisá-lo** (sem gatear o prompt, sem ativar). Auditoria nó-a-nó (14 nós: cron 15min → Load Config → Pick Eligible → Loop → Compute Window → Send Now? → [Dentro 24h? → FreeForm|HSM] | Reschedule → Mark Sent → Schedule Next → Log). Todos os Postgres v2.6 (writes emitem `{success:true}`, não param). **Check Meta (leitura admin):** os 4 templates `followup_d1/d3/d7/mensal` estão **APPROVED/MARKETING/pt_BR com 1 param (nome)** — batem exatamente com `processed_params:{'1':contact_name}`; `lembrete_call`/`confirmacao_agendamento` (Calendar) também aprovados.
  - **✅ Correto:** posse gate (`current_team_id=6` p/ nutrição; `pre_call_reminder`/`nps` bypassam); anti-resurrection (`NOT EXISTS last_inbound_at > fu.created_at`); concorrência (`FOR UPDATE SKIP LOCKED` + claim `in_progress`); janela 24h → free-form vs HSM; horário comercial BRT(−3) 9-18 seg-sex + reschedule p/ próximo dia útil; cadência finita d1→d3→d7→monthly (~41 dias, 4 toques); `events('followup_sent')` FK-safe.
  - **⚠️ Corrigir ANTES de reativar:** **(#1, prio observabilidade)** falha de envio é **mascarada como 'sent'** — `Send` tem `neverError:true` e segue direto p/ `Mark Follow-Up Sent`(status='sent')+`Log('followup_sent')` mesmo se Chatwoot/Meta rejeitar (limite de marketing, opt-out, erro de template) → lead não recebe mas o sistema agenda o próximo estágio; precisa inspecionar a resposta e marcar 'failed'+`last_error`/log 'followup_failed' sem encadear. **(#2)** `in_progress` **sem recuperação** — se o scheduler cair entre claim e 'sent'/'scheduled', o follow-up trava pra sempre (status≠'scheduled'); precisa reclaim de `in_progress` velho (à la janela 15min do enriquecimento).
  - **⚠️ Endurecer:** **(#3)** `splitInBatches` v3 sem `batchSize` explícito — o corpo referencia `$('Compute Window 24h').first()` assumindo 1-por-vez (default v3=1, ok hoje; tornar explícito).
  - **ℹ️ Produto/cross-workflow:** **(#4)** "monthly" é **terminal** (encerra após +30d), não recorrente — decidir se quer nutrição mensal contínua. **(#5)** opt-out: templates têm linguagem de descadastro e o scheduler respeita `do_not_contact=false`, mas confirmar (Cluster X) que existe wiring que SETA `do_not_contact` no pedido de parada. **(#6)** `contact_phone` no RETURNING é vestigial (cosmético).
  - **P0-3 durante a pausa:** o agente ainda promete retomada e nada dispara; o dono aceitou manter pausado pros ajustes. Reativar (após #1/#2) fecha o P0-3 de fato. **Pendente: decisão do dono se corrijo #1/#2/#3 agora (com o WF pausado) pra deixar a reativação limpa.**
- **2026-06-10 — Cluster F: CORREÇÕES aplicadas (live, WF segue `active=false`). Dono: "corrija tudo + siga as melhores opções, confio em você".** 2 PUTs no `FIA7Ft9fTdk8gtjv` (continua PAUSADO). SQLs validados em `BEGIN…ROLLBACK`. **V-F (verificador cego) PASS 9/9.**
  - **#1 — falha não mascarada + retry:** Sends ganharam `fullResponse:true`; novo `Send OK?` (IF `statusCode 200–299`) bifurca → sucesso: `Mark Sent`→`Schedule Next`→`Log('followup_sent')`; falha: novo `Mark Follow-Up Failed` (`CASE attempt_count<3 → 'scheduled'+due_at+1h (retry) ELSE 'failed'`, grava `last_error`) → novo `Log Followup Failed` (`events('followup_failed')`, FK-safe) → loop, **sem encadear próximo estágio**. Falha de envio nunca mais vira 'sent'.
  - **#1b — resiliência de batch:** `onError:continueRegularOutput` nos 2 Sends → exceção de rede vira falha tratável (não aborta o cron e os demais itens do batch).
  - **#2 — reclaim de `in_progress`:** `Pick Eligible` re-seleciona `in_progress` com `updated_at < now()-30min AND attempt_count < 8`; o claim grava `updated_at=now()` (mede staleness). Órfão de crash auto-recupera; recém-claimado não é re-pego.
  - **#3 — `batchSize:1`** explícito no `Loop Per Follow-Up`.
  - **#4 — monthly recorrente com TETO 3** (decisão minha): `chain.monthly='monthly'`; `Schedule Next` só insere monthly se `count(monthly da conversa) < 3`. Total = d1+d3+d7+3×monthly = 6 toques, e os guards (posse/opt-out/anti-ressurreição) param na hora se o lead engajar. Tunável.
  - **#6 — `contact_phone`** vestigial removido do RETURNING.
  - **#5 — opt-out (GAP CONFIRMADO):** grep em 9 WFs — `do_not_contact` é **lido/respeitado** (Inbound `Gate`→`opt_out`, Inbound `Resolve State`, Pesquisador `Proactive Guard`, e o scheduler) mas **NENHUM nó o SETA**. Lead que pede pra parar não é registrado → na reativação, com templates MARKETING (e o d7 convidando opt-out), é risco de compliance. **Não construí** (é feature semântica do Agent, domínio sensível, fora do "fix do scheduler") → registrado em PONTOS Abertos como **gate de reativação**. Recomendação: tool do Agent `marcar_opt_out(contact_id)` → seta `contacts.do_not_contact=true`.
  - **Observação V-F (não-bug):** sem `retryOnFail` de exceção de rede em nós além dos Sends (mitigado por #1b + reclaim). **Templates Meta confirmados APPROVED.** Próximo não-DONE: **G** (prompt ↔ schemas do Agent).
- **2026-06-10 — Cluster G CONCLUÍDO (live, 2 PUTs no Agent `720ctWGuuJg3EyRx`). Dono reescopou: foco em data-flow excepcional, não só limpar param morto.**
  - **Data-flow confirmado (resposta à dúvida do dono):** `lead_facts`+`summary` entram no Agent **por expressão referenciando o nó** dentro do `systemMessage` (`$('Load Lead Facts + Summary').first().json.facts/.summary`), com guards `||{}`/`||[]`; o nó roda antes do agente (`On Agent Call → Load → Prep → Agent`). A mensagem do lead entra pelo `text = {{ $json.message_text }}` (do `Prep Agent Input`). Está **correto e robusto** — contexto no system (atualiza por turno), não na memória. A intuição do dono ("precisa de expressão referenciando o nó") confere com o estado real. Tool-params **já estão** no prompt (`<ferramentas>`).
  - **Edições cirúrgicas (só fluxo/tool-param; NÃO toquei voz/conduta/exemplos — trabalho do dono):** removido `action` (schedule_followup) e `lead_id` (schedule_meeting, schema+description); **documentados os modos `reschedule`/`cancel`** do `schedule_meeting` (o Calendar suporta, o agente não sabia) no prompt+description+1 gatilho; `(ou site)` alinhado a **IG-primário** (3 ocorrências: abertura, `<contexto>`, description do `pesquisar_perfil`); linha dos ids precisa.
  - **V-G (cego): 4 PASS / 1 FAIL** — pegou limpeza incompleta de "site" (sobrava em `<contexto>` + description); corrigido no 2º PUT → **0 ocorrências de "site"**, voz intacta. P2-1/2-2/2-3 resolvidos.
  - **v2 do Pesquisador (pedido do dono) → `docs/features/pesquisador-v2-descoberta-site.md`:** pesquisa de viabilidade citada (web search nativo OpenAI só ≥ n8n 1.117.0; Apify já tem `externalUrls[]`; Firecrawl resolve Linktree; Google Places caro→v2; Merge espera todos mas pendura se ramo vazio). Cobre descoberta de site (bio/Linktree/Google) + paralelização + nicho/produtos (I1). **Não bloqueia; é v2.** ⚠️ Pré-req: confirmar versão do n8n self-hosted.
  - Restantes: **I** (parte coberta pelo doc de feature — nicho/produtos no Dossier Schema; idioma dos slugs de label) · **X** (coerência cross-workflow — rodar por último; inclui o gap do opt-out/`do_not_contact`).
- **2026-06-10 — Cluster X CONCLUÍDO (V-X cego rodou, read-only, 10 workflows). Espinha coerente; 7 achados.**
  - **✅ PASS:** gate lê `current_team_id` do **DB** (não `meta.team.id` do payload); posse escrita nos **dois** lados (DB+Chatwoot); `lead_facts`↔`custom_attributes` sem drift (whitelist do Validate filtra); `conversation_summaries.summary`↔attr `dossie` mesmo texto (caminho completo); taxonomia de `events` consistente (1 escritor/evento); enriquecimento.status grava/lê mesma forma; janela 15min do guard casa com `claimed_at`.
  - **Achados (→ PONTOS Abertos):** **D-1 (ALTA, arquitetural):** Inbound `Resolve State` faz `current_team_id = COALESCE($9=team_id_payload, stored, 6)` — o **payload do Chatwoot VENCE** o DB a cada `message_created` (é o leg Chatwoot→DB do espelhamento). Correto SE `meta.team` do payload for sempre autoritativo; **precisa verificação em runtime** (captura de webhook real) — se vier null/default, corrompe o gate (auto-cura via `Sync Team` no `conversation_updated`). **D-2 (MÉDIA):** Calendar move team no **Chatwoot ANTES do DB** (ordem oposta ao Handoff que é DB-first fail-safe) — `Apply Label+Team`→`Set Team Cache`; janela de incoerência se o passo DB falhar (auto-cura via Inbound). **D-3 (MÉDIA):** opt-out morto (`do_not_contact` 3 leitores/0 escritores — já registrado). **D-4 (MÉDIA):** `enriquecimento` órfão em `running` (sem escritor de `status='error'`/sem error-output no Pesquisador; auto-cura em 15min pela janela). **D-5 (BAIXA):** `Save Partial` do Pesquisador grava `summary` no DB mas pula `Write Contact Dossier` (Chatwoot `dossie` diverge nesse branch). **D-6 (BAIXA):** 3 INSERTs de `events` com `$1::uuid` cru não-FK-safe (Inbound `Log Silent Error`/`Log Duplicate Skipped`; Calendar `Log Scheduled Event`) — abortariam com uuid stale em vez de NULL-silenciar. **D-7 (BAIXA/observabilidade):** Calendar não emite `appointment_cancelled`/`_rescheduled`.
  - **⚠️ NÃO VERIFICADO (gate do D-1):** se o `message_created` do Chatwoot carrega `conversation.meta.team` populado/autoritativo em TODA mensagem — só captura de webhook real confirma. Ambiente quase vazio (1 conversa team=6), análise estrutural.
  - **AUDITORIA A–H + X: núcleo entregue.** Tail de polish (D-2/D-4/D-6 = fixes seguros; D-1 = verificar runtime; D-3 = build da tool opt-out) pendente de decisão do dono.
- **2026-06-10 — V-X tail: D-2/D-4/D-6 CORRIGIDOS (live, 3 PUTs aprovados, dono escolheu "fixes seguros").**
  - **D-2 — Calendar DB-first** (`ZjFXkgc1khhHoUIJ`): reordenado create (`Persist → Set Team Cache → Apply Label+Team`) e cancel (`Cancel Mark → Cancel Set Team Cache → Cancel Remove Label`) — DB escrito antes do Chatwoot, igual Handoff (fail-safe). Verificado que 0 nós leem a saída dos nós de team.
  - **D-6 — events FK-safe** (Calendar `Log Scheduled Event`; Inbound `Log Silent Error` + `Log Duplicate Skipped`): `conversation_id` via subquery resolve→NULL (não aborta por FK).
  - **D-4 — enriquecimento error-reset** (`SACdvgzHgmRx8bAD`): `onError:continueErrorOutput` nos 8 nós de risco → `Mark Enrich Error` (`status='error'` + `events('enrichment_error')`, FK-safe). Órfão `running`→`error` na hora + observabilidade; happy-path intacto; SQL validado em rollback.
  - **Abertos (decisão do dono):** **D-1** (verificar em runtime se `meta.team` do `message_created` é autoritativo) · **D-3** (build da tool `marcar_opt_out` — gate de reativação do followup) · **D-5/D-7** (baixos). **I3** (idioma dos slugs de label) pendente trivial.
- **2026-06-10 — Auditoria de consistência dos docs (commit `bcb07f2`).** Pedido do dono: conferir se os docs do repo refletem as refatorações, sem info conflitante/duplicada/contraditória/legada. Inventário de .md; grep de termos legados. **Corrigidos no `TECNICO.md`:** `set_label_and_attr` removido da tabela de tools (era removido no Cluster A); tabela `assignments` inexistente removida; Tool_DB sem `action`; Enrich sem "normaliza handle" (fonte única no Pesquisador); descrições Calendar/Followup/Sync/Save_Info atualizadas; **gotcha googleCalendar contraditória corrigida** (dizia "falso-positivo, não consertar" — contradizia o AGENTS.md). **maquina-de-estado.md:** taxonomia de events completada (+`followup_sent/failed`, `enrichment_started/skipped/error`). **callables.md:** "eixos unificados". AGENTS.md/Logica-fluxo/normalizacao/identidade: já consistentes. (PONTOS/PLANO: refs a termos legados são histórico, não stale.)
- **2026-06-10 — Bug de RUNTIME do Calendar (achado por teste real do dono; commits `ae8f145` + `84ab760`).** O agendamento dava erro em produção — descoberto por execução real, não pela auditoria estática. **DUAS causas em sequência:** (1) `Get FreeBusy` sem `operation` (`resource:'calendar'` não-default cai no default `create`) → corrigido (`ae8f145`), mas o `Create Event` **seguiu quebrando**; (2) a real: o campo **`Calendar` era EXPRESSÃO** nos 4 nós — o `extractValueRLC` do n8n roda a regex do modo na **string crua** (confirmado no fonte `extract-value.ts`); modo `id` exige e-mail, então expressão E literal `primary` no modo `id` falham. **Fix real (`84ab760`):** `calendar` → **modo `list` literal `primary`** (sem regex) nos 4 nós, via REST PUT. **Status honesto:** o erro `"Calendar parameter's value is invalid"` está **estruturalmente eliminado**; **NÃO** confirmado em runtime (o trigger é `executeWorkflowTrigger`, não dá p/ injetar `mode=create` pela API; OAuth do `google_calendar` nunca exercido → se expirado, daria erro diferente). **Lição (em TECNICO §6 + PONTOS):** resourceLocator (`__rl`) nunca por expressão quando o modo tem regex. **Mea-culpa:** eu havia dado "corrigido e verificado" 2× só com base na estrutura/JSON; o dono cobrou verificação real — daí a leitura do fonte + status sem cantar vitória.
- **2026-06-10 — Limpeza de dados pro re-teste do dono (Supabase + Chatwoot).** A pedido explícito do dono: **DELETE** das 11 tabelas de teste no Supabase (events, messages, lead_facts, follow_ups, enriquecimento, conversation_summaries, agendamentos, n8n_chat_histories, leads, conversations, contacts) — **`rag_knowledge_base` PRESERVADA (43 linhas)**. Chatwoot: conversa #8 e contato #1012 (Lucas Olinto) deletados via API admin (404 confirmado). Baseline pós-limpeza: Supabase vazio; watermark n8n = exec **#3125**. *(O teste anterior já provou em runtime: `salvar_info` gravou 4 facts, `pesquisar_perfil` disparou o enriquecimento, Agent respondeu — só o Calendar falhava.)*
- **2026-06-10 — Verificação GROUND-TRUTH do AGENTS.md (pedido do dono: "qual a garantia que está correto?").** Verificador cego contra o sistema VIVO (não contra o doc): **modelo do Agent = OpenAI `gpt-5.4-mini`** ✓ (nó `OpenAI Chat Model`); **Pesquisador = Anthropic `claude-sonnet-4-6`** ✓ (síntese, não cérebro) + Gemini Vision (multi-modelo); **Whisper** no Inbound ✓; **Redis batching** (5 nós) ✓; **12/12 credenciais** batem por nome. Memória do Agent: `maxIterations:10`, Postgres Chat `mariana_{conversation_id}`, janela 25. **Parte factual do AGENTS.md = verdade verificada.** (Verificação de Chatwoot-transport e state/arquitetura ficou pendente — o dono pivotou pro Calendar.)
- **2026-06-10 — Accounting do plano de ação (sub-task por sub-task, a pedido do dono).** Cruzamento das tasks A1…I3+X contra o feito/registrado. **Notas de cross-link (estavam fracas):** **B1** (reset de `enriquecimento.status='error'` em falha) foi **feito sob D-4** (`Mark Enrich Error`), apesar de a linha B na tabela dizer "N/A — P0-2 falso positivo" (a janela de staleness já existia; o reset-error veio depois no V-X tail). **F1** (gatear o prompt do followup) foi **superseded** pela decisão do dono (pausar+revisar, não gatear) — o prompt-gating literal **não** foi feito; logo o P0-3 "promessa sem entrega" **segue aberto enquanto o scheduler estiver pausado**.
- **PENDÊNCIAS p/ próxima sessão (lista completa, accounting fechado):**
  - **C2 (resíduo)** — adicionar a **nota no system prompt do Agent** de que chave fora do vocabulário do `salvar_info` é **ignorada** (a parte de código do C2 — Validate/whitelist/`saved_keys`/`ignored_keys` — está feita; só a nota no prompt ficou pendente). *(achado neste accounting — não estava registrado antes.)*
  - **I1** — estruturar `nicho`/`produtos_servicos` no `Dossier Schema` do Pesquisador + espelhar em `lead_facts` (também coberto no `docs/features/pesquisador-v2-descoberta-site.md`).
  - **I2** — suportar site puro como input de pesquisa (feature doc, v2).
  - **I3** — decidir idioma dos slugs de label (PT-BR vs documentar EN) — trivial.
  - **F1 / P0-3** — quando reativar o followup, gatear/ajustar o prompt OU confiar na retomada real (decisão do dono).
  - **D-1** (runtime `meta.team` autoritativo) · **D-3** (tool `marcar_opt_out`) · **D-5/D-7** (baixos).
  - **Calendar OAuth** — confirmar a credencial `google_calendar` em runtime (o bug do resourceLocator está estruturalmente corrigido, mas a chamada ao Google nunca foi exercida).
  - **Ground-truth AGENTS.md** — completar a verificação (Chatwoot-transport + state/arquitetura; só modelos/stack/credenciais foram verificados).
- **2026-06-10 — System prompt REAL do Agent aplicado + Calendar 30min (live, 2 PUTs aprovados).** O dono descobriu que o refactor de prompt **não tinha sido salvo** — logo o que eu havia ajustado no Cluster G era o prompt **velho**. Ele enviou o prompt **correto** (conduta/lógica dele) e pediu pra eu **alinhar só a parte técnica** sobre ele. Feito (Agent `720`, troquei só o `systemMessage`, preservei as tools com os fixes do G):
  - **Conduta = verbatim** (identidade, princípio, estilo, fluxo, preço, ambiguidade, anti-patterns, exemplos…).
  - **`<memoria>`:** removido `{{buffer_ativo}}` (a memória nativa do Agent já entrega o histórico); `{{resumo_conversa}}`→`summary` e novo bloco de `lead_facts`, ambos por expressão `$('Load Lead Facts + Summary').first().json.summary/.facts` (com guards). JS validado.
  - **`<ferramentas_e_gatilhos>`:** params explícitos por tool + nota "ids automáticos"; `pesquisar_perfil` alinhado (removida a promessa de "anúncios Meta ativos e avaliações no Google Maps" — **não existe no fluxo, é v2**); `salvar_info` alinhado às **11 chaves reais** (chave fora é ignorada).
  - **Alinhamento de schema do `salvar_info`:** removidas as chamadas de `salvar_info` com `status`/`temperatura`/`motivo`/`observação`/`abuso` (a whitelist do tool descarta — silenciosamente perdido) em `<classificacao_e_encerramentos>`, `<regra_de_preco>` e `<edge_cases>`. A disposição vira decisão interna; o outcome real é registrado pelas tools (schedule_meeting/followup/handoff). **Decisão do dono: alinhar ao fluxo, não expandir o tool.**
  - **Calendar 30min:** `Build Context.durationMinutes` 45→30 (prompt e fluxo agora batem). resourceLocator/attendees/DB-first intactos.
  - **Snapshot:** `workflows/02_MARIANA_Agent.json` + `workflows/03_MARIANA_Calendar_Booker.json` re-exportados e commitados (regra ground-truth). **Não testado em runtime ainda.**
