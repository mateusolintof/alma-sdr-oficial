# Tasks de Refino do Fluxo — pós-análise macro (2026-06-05)

> Derivadas da análise crítica (ruído / overengineering / melhorias) + decisões do dono.
> Princípio (do dono): **qualidade > simplicidade > tudo**; **sempre aposentar o que não faz sentido / não será usado** (não deixar legado nem ruído); analisar ANTES de enxugar.

## 📋 Status das tasks (a IA ATUALIZA aqui + registra no Changelog ao final ao concluir cada task)
> Legenda: 🔲 TODO · 🟡 EM ANDAMENTO · ✅ FEITO · ⛔ BLOQUEADA (aguarda decisão/config do dono)

| Task | Descrição curta | Status |
|---|---|---|
| T1 | Remover o eco (outgoing dead-end) | 🔲 TODO |
| T2 | Aposentar máquina `owner_flow` | 🔲 TODO |
| T3 | Melhorar handoff (subworkflow) + desqualificado + fallback + set_label | ⛔ aguarda sub-decisão T3c (fallback prompt vs determinístico) + criar Team "Desqualificados" |
| T4 | Enxugar `Load Conv State` (depende T2) | 🔲 TODO |
| T5 | `conversation_created` → team 6 no nascimento | 🔲 TODO |
| T6 | Extrator de perfil com contexto | 🔲 TODO |
| T7 | Resumo + qualificação determinísticos (ao final) | 🔲 TODO |
| T8 | `enrich_async` real / worker (ao final) | 🔲 TODO |

> **Regra de execução:** só iniciar após autorização do dono. Ao começar uma task → 🟡; ao concluir → ✅ + entrada no Changelog (o quê + nós/arquivos tocados + como verificou).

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

## Changelog (a IA registra cada task concluída aqui)
> Formato: `YYYY-MM-DD — Tn — o que foi feito · nós/arquivos tocados · como verificou`.

- _(vazio — nenhuma task iniciada; aguardando autorização do dono)_
