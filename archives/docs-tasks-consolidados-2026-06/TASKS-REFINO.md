# Tasks de Refino do Fluxo — pós-análise macro (2026-06-05)

> Derivadas da análise crítica (ruído / overengineering / melhorias) + decisões do dono.
> Princípio (do dono): **qualidade > simplicidade > tudo**; **sempre aposentar o que não faz sentido / não será usado** (não deixar legado nem ruído); analisar ANTES de enxugar.

## 📋 Status das tasks (a IA ATUALIZA aqui + registra no Changelog ao final ao concluir cada task)
> Legenda: 🔲 TODO · 🟡 EM ANDAMENTO · ✅ FEITO · ⛔ BLOQUEADA (aguarda decisão/config do dono)

| Task | Descrição curta | Status |
|---|---|---|
| T1 | Remover o eco (outgoing dead-end) | ✅ FEITO |
| T2 | Aposentar máquina `owner_flow` | ✅ FEITO (workflows; DROP da coluna = DDL pendente aprovação) |
| T3 | Melhorar handoff (subworkflow) + desqualificado + fallback + set_label | ✅ FEITO (T3c=prompt; Desqualificados=team 9) |
| T4 | Enxugar `Load Conv State` (depende T2) | ✅ FEITO |
| T5 | `conversation_created` → team 6 no nascimento | ✅ FEITO (handler n8n; ⚠️ depende de `conversation_created` estar assinado no webhook) |
| T6 | Extrator de perfil com contexto | ✅ FEITO |
| T7 | Resumo + qualificação determinísticos (ao final) | 🟡 aguarda decisões do dono (fate do summary + rubrica de qualificação) |
| T8 | `enrich_async` real / worker (ao final) | ⛔ aguarda decisão do dono (remover dead-path vs construir worker) |

> **Regra de execução:** só iniciar após autorização do dono. Ao começar uma task → 🟡; ao concluir → ✅ + entrada no Changelog (o quê + nós/arquivos tocados + como verificou).
> **Status de verificação (T1–T6 + cluster):** aplicado via REST + verificado por re-GET (nós/params/conexões) + SQL novo validado em `BEGIN; … ROLLBACK;`. **Pendente: teste end-to-end ao vivo** (a tabela `conversations` está vazia — fluxo ainda não processou conversa real pós-mudanças).

## ✅ Já resolvido (não vira task)
- **Eventos extras do webhook** — dono já removeu.
- **Redis Push / janela** — valor do Push correto (`messageData = Compute Gates.message_text`); janela **já está em 10s** (= ASX). Nada a fazer.
- **Prompt do agente (Fase 3)** — aplicado.
- **Input do agente** — corrigido (consome `Prep Agent Input`).

## Cluster estrutural (analisar como conjunto — owner_flow é escrito pelo handoff e lido pelo Load Conv State)

### T2 — Aposentar a máquina de estados `owner_flow` `[overeng 1+4]`
- **Por quê:** o gate é por **team** (lido do payload `meta.team`). `owner_flow` (7 estados) + `current_team_id` + `ai_enabled` + `human_locked` **não gateiam mais nada** — estado triplicado e vestigial.
- **Fazer:** ANALISAR todos os usos (quem escreve, quem lê) → confirmar que nada depende de `owner_flow` pro gate → **remover**, mapeando o que tem valor real pra não perder info: `opt_out`→`do_not_contact`; `agendado`→team 8; `compliance`→team 7. Sem deixar coluna/estado legado.
- **Decisão do dono:** sempre aposentar; analisar antes (item 4).

### T3 — MELHORAR a camada de handoff/escrita no Chatwoot (subworkflow) `[overeng 2/3]`
- **Filosofia (dono):** NÃO é simplificar de modo a piorar — é **MELHORAR**. A forma inteligente = um **subworkflow responsável** por tratar o handoff (mover team/label/nota no Chatwoot + registrar no banco + logar), com o `Tool_Chatwoot_Sync` como **backbone de escrita** no Chatwoot.
- **Referência ASX (WF03 Finalize-Handoff)** — subworkflow linear com responsabilidades REAIS (manter todas, não cortar): `Pick Agent` (destino) → `Persist Lead` (registra estado no banco: contact+lead+qualified_at) → `Create Assignment` → `Transfer Conversation` (team) + `Move to Vendor Inbox` → `Notify Vendor` → `Log Handoff` (event `handoff_complete`). Ou seja, o handoff **registra no banco + loga + move + notifica**. "Simplificar" = dropar SÓ o `owner_flow` vestigial, sem perder essas responsabilidades.
- **Fazer:**
  - **(a) Reescrever `Tool_Request_Handoff`** como subworkflow limpo e correto: decide o destino por `outcome` → chama `Tool_Chatwoot_Sync` (team + label + nota privada) + **registra o estado no banco** (event + status do lead) + log. Dropar `Build Plan`/`Update owner_flow` (legado), MAS manter as responsabilidades reais (registrar/logar).
  - **(b) Desqualificado (DECIDIDO pelo dono):** criar Team **"Desqualificados"** no Chatwoot (nome PT a confirmar). `outcome=unqualified` → mover a conversa pra esse team (IA desliga, sai do 6) **+ registrar o lead desqualificado no banco** (event `disqualified` / status do lead). 🔧 **Config dependency:** criar o Team "Desqualificados" no Chatwoot e pegar o `team_id`.
  - **(c) Mensagem de fallback ao lead desqualificado (DECIDIDO: precisa existir):** ⚠️ **o prompt atual NÃO estrutura isso** (só tem fechamento de opt-out). Adicionar — abordagem a definir: (i) instrução no prompt ("ao desqualificar, mande um fechamento educado ANTES de chamar o handoff") ou (ii) mensagem determinística no fluxo de handoff. → **sub-decisão pendente: (i) ou (ii)?**
  - **(d) CONSERTAR `set_label_and_attr`** (BUG): tirar o `team_id:0` (dispara assignment vazio a cada label) → deixar **só labels** (o **mirror** já cuida dos `custom_attributes`; o agente não deve disputar com ele).

### T4 — Enxugar `Load Conv State` `[overeng 4]`
- **Por quê:** lê `owner_flow, journey_started_at, ai_enabled, human_locked` que o gate **não usa mais** (só `current_team_id` de fallback + `do_not_contact`).
- **Fazer:** analisar → remover leituras mortas. **Depende de T2.**

## Independentes

### T1 — Remover o eco (outgoing) `[ruído 2]`
- **Por quê:** mensagem do próprio bot volta no `message_created` (outgoing) e morre no ramo dead-end → execução à toa.
- **Fazer:** tratar/encerrar limpo (não processar outgoing). **Decisão do dono:** remover.

### T5 — `conversation_created` → atribuir team 6 no nascimento `[melhoria 1 — essencial]`
- **Por quê:** tira o claim reativo do meio da mensagem; o gate nunca vê `null`; a conversa aparece na fila do Marco na hora. "Mais limpo e mais correto."
- **Fazer:** handler de `conversation_created` (n8n) OU regra de automação no Chatwoot → assign team 6. **Decisão do dono:** essencial.

### T6 — Extrator de perfil com contexto `[melhoria 2]`
- **Por quê:** o extrator só vê a mensagem do lead; um "sim" isolado (resposta a "você é o dono?") extrai mal. Incluir a **última fala do agente** no input do extrator → captura certo. (Reduz erro de extração; não aumenta risco de alucinação.)
- **Fazer:** ajustar o `text` do `Extract Profile` pra incluir a última msg do agente + a do lead. **Decisão do dono:** ok.

## Ao final (decisão do dono — tratar por último)

### T7 — Resumo + qualificação determinísticos `[melhoria 3]`
- Estender a lição do `set_fact` pro `update_summary` e `mark_qualified`: hoje são **agent-driven** (frágeis). Tornar o resumo determinístico (ou avaliar se ainda é necessário, dado perfil + buffer) e **derivar qualificação do perfil** em vez de o agente decidir.

### T8 — `enrich_async` real `[melhoria 4]`
- **Estado hoje (respondido ao dono):** é uma **tool ligada ao agente** (`ai_tool`) → `Tool_DB` `action=enrich` → nó "Enrich Stub" grava linha `pending` na tabela `enriquecimento`. **Não há worker** que processe = peso morto.
- **Fazer:** construir o worker de enriquecimento (IG/negócio) que consome os pending e preenche o perfil, OU remover se não for prioridade.

## Ordem sugerida
1. T1 (eco) + T6 (extrator contexto) — rápidos, independentes.
2. T5 (conversation_created).
3. **Cluster T2→T3→T4** (analisar junto). Destino do desqualificado já DECIDIDO (team "Desqualificados" + registrar no banco + fallback). Sub-decisão pendente: T3c (fallback via prompt vs determinístico).
4. (final) T7, T8.

## Auditoria de coerência cross-workflow (pós-refactor) — C1–C7 ✅ FEITAS
> Surgiram ao confrontar Inbound_Form / Followup / Calendar / Tool_Chatwoot_Sync / Tool_DB com as lógicas novas (gate por team, lead_facts, handoff). Veredito: `Tool_Chatwoot_Sync` OK (primitivo estável, sem mudança); demais tinham incoerências expostas pelo refactor.
> **Decisão de produto do dono:** agendou → conversa muda de team (IA silenciada, Marco assume); notificação ao Marco fica para depois.
- **C1** ✅ Calendar booking agora grava `current_team_id` (=`team_acompanhamento_id` 8) no banco via CTE data-modifying em `Persist Agendamento` (antes só movia no Chatwoot → banco divergia, quebrava o gate do Followup).
- **C2** ✅ `Tool_DB`: removida a rota+nó `set_fact` (morto — agente não tem mais a tool; extrator determinístico é a fonte). Switch reindexado p/ 4 ações.
- **C3** ✅ Calendar cancel devolve o team pra 6 (DB em `Cancel Mark` + Chatwoot em `Cancel Remove Label` `team_id:6`) — senão a conversa ficava presa em 8 e a Mariana muda.
- **C4** ✅ Followup `Pick Eligible`: `pre_call_reminder`/`nps_followup` furam o gate de team (`current_team_id=6 OR tipo IN(...)`) — senão o lembrete pré-call (lead já em team 8) nunca dispararia.
- **C5** ✅ Followup `Compute Window 24h` texto d3: "clinicas como a sua" → "negocios como o seu" (ICP niche-agnostic).
- **C6** ✅ Inbound_Form semeia `lead_facts` (negocio=empresa[-setor], objetivo) via novo nó `Seed Form Profile` — antes os dados do form só iam pra `events` e o agente começava cego.
- **C7** ✅ Inbound_Form atribui `team_id:6` já na criação da conversa no Chatwoot (robustez, além do handler T5).
> Verif: re-GET de cada workflow + SQL novo validado em `BEGIN;…ROLLBACK;` (C1/C4/C6 parse OK; erros restantes eram de dados/FK com uuid fake, não sintaxe).

## Changelog (a IA registra cada task concluída aqui)
> Formato: `YYYY-MM-DD — Tn — o que foi feito · nós/arquivos tocados · como verificou`.

- **2026-06-05 — T1 — eco outgoing removido.** `Parse Webhook` (Inbound `LscWE6oIDXmHEByT`) agora dá `return []` quando `event=message_created` + `message_type=outgoing` (ECHO-DROP) → a mensagem da própria Mariana não gera mais processamento. Nó `Incoming or Outgoing?` (redundante) removido; `Route by Event[0]` religado direto a `Is Audio?`. · Verif: re-GET confirmou node ausente + ECHO-DROP no código + conexão.
- **2026-06-05 — T6 — extrator de perfil com contexto.** Novo nó `Load Last Agent Msg` (Postgres, `alwaysOutputData`) lê a última msg `role='assistant'` da conversa; inserido entre `Call MARIANA_Agent` e `Extract Profile`; `Extract Profile.text` agora inclui "última pergunta do agente + resposta do lead" (resolve "sim" isolado). · Verif: re-GET confirmou node+conexão+texto.
- **2026-06-05 — T5 — claim team 6 no nascimento.** `Route by Event` ganhou 4ª saída `conversation_created` → novo nó `Claim Team 6 on Create` (POST assignments team_id:6). ⚠️ Só dispara se `conversation_created` estiver assinado no webhook Chatwoot (claim reativo continua de rede). · Verif: re-GET confirmou regra+node+conexão.
- **2026-06-05 — T2 — máquina owner_flow aposentada (6 workflows).** `owner_flow`/`ai_enabled`/`human_locked` deixaram de ser lidos/escritos: Inbound (`Upsert Contact+Conv` sem owner_flow — `default 'ai_active'` cobre; `Handle Opt-out` só `do_not_contact`+event; `Conv Update Side-effects` só `current_team_id=7`); Followup (`Pick Eligible` troca gate `owner_flow NOT IN(...)` por `current_team_id=6` + corrige bug de alias `f`→`fu`/`c`→`cc`; `Schedule Next or Close` dropa update de owner_flow + trim `$7`); Calendar (`Cancel Mark` só cancela agendamento); Form (`Persist` sem owner_flow + **adiciona `current_team_id=6`** — senão lead de form ficaria fora do gate de follow-up). Gate confirmado: `Final Gate Decision` nunca usou owner_flow (era falso-positivo `ai_enabled_global`). · Verif: re-GET (0 refs de owner_flow em todos) + SQL validado em transação. **Pendente:** DROP da coluna+enum (DDL, aprovação do dono).
- **2026-06-05 — T4 — Load Conv State enxugado.** Query reduzida a `conv_id, current_team_id, contact_id, do_not_contact` (removidos `owner_flow, journey_started_at, ai_enabled, human_locked, user_msgs_count` — leituras mortas). · Verif: re-GET.
- **2026-06-05 — T3 — handoff reescrito + desqualificado + set_label.** `Tool_Request_Handoff` (`fm9yChgcrPXd95e9`) virou subworkflow limpo: `On Handoff Call → Build Plan → Persist Lead State → Call Chatwoot Sync → Log Handoff Event → Done`. `Build Plan` mapeia outcome→{team, label, lead_status, event} SEM owner_flow (qualified/escalation/compliance/lead_request→team 7; **unqualified→team 9 Desqualificados**); `Persist Lead State` grava `leads.status` + `conversations.current_team_id` (RETURNING chatwoot id); `Call Chatwoot Sync` move team + label `handoff_done`+outcome + nota privada (= notificação do Marco no painel); `Log Handoff Event` loga `handoff_complete`|`disqualified`. Removidos `Load Team Setting`+`Build Plan/Update owner_flow` legado. **(c) fallback T3c=prompt:** seção "Handoff e fechamento" no `Mariana SDR Agent` — agente manda fechamento humano/contextual no mesmo turno antes do handoff (fluxo não duplica msg). **(d) set_label_and_attr:** removidos `team_id:0`/`assignee_user_id:0` (não dispara mais assignment vazio a cada label). · Verif: re-GET + SQL validado em transação.
