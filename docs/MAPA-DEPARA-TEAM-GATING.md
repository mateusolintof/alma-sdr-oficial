# R1.1 — Mapa de-para: gating atual → gating por TEAM

> Deliverable da task **R1.1** (Onda 1). Design, sem escrita em prod. Base para R1.2–R1.7.
> Verificado contra o n8n vivo (`LscWE6oIDXmHEByT`) e o Chatwoot (account 1) em 2026-06-03.

## 1. Teams (confirmado via API Chatwoot)
| id | nome | papel |
|----|------|-------|
| **6** | `mariana sdr` | **IA atua aqui** |
| 7 | `atendimento marco` | humano (Marco) — IA desligada |
| 8 | `acompanhamento` | pós-agendamento / nurture — IA desligada |

## ⚠️ STATUS DA IMPLEMENTAÇÃO (atualizado — o §2 abaixo ficou parcialmente stale)
**Decisão final (jeito ASX, confirmada nos arquivos do ASX):** o gate **NÃO lê o team do Chatwoot**. O Chatwoot desta instância **não expõe `team`/`team_id` no `GET /conversations/{id}`** (confirmado empiricamente — só aparece na lista filtrada). O ASX gateia por **estado no próprio banco** (`Lookup Lead Path` lê `assignments`/`qualified_at`). Então implementamos igual: coluna **`conversations.current_team_id`** (6=Mariana/IA, 7=humano, 8=acompanhamento), escrita pelo n8n (claim novo→6, handoff→7) e lida pelo gate. **Takeover manual:** aplicar a label `atendimento_humano`/`ai_disabled` escreve `current_team_id=7` (label vem no payload do `conversation_updated`, é verificável) — OU via handoff. Mover o team na UI do Chatwoot sem label não sincroniza (a confirmar no smoke).

## 2. Como ler o team (decisão técnica — HISTÓRICO, ver nota acima)
- **O team NÃO vem no webhook** (`message_created`) nem em `conversation.meta` — confirmado ao vivo (meta só tem `sender`/`channel`/`hmac_verified`).
- **Campo do gate = `team_id` (top-level) do `GET /conversations/{id}`** — confirmado na **doc oficial da API Chatwoot** (objeto conversation tem `team_id` inteiro + `assignee_id`). ⚠️ Nas 2 conversas vivas o `team_id` está **ausente** (não `null`) porque nenhuma tem team atribuído; quando atribuído via `POST /assignments`, o `team_id` é preenchido.
- **Pré-check obrigatório em R1.2:** atribuir team a uma conversa de TESTE, ler o `GET`, e reverter — para confirmar empiricamente a materialização do campo nesta instância (a doc confirma o nome; falta confirmar o payload exato local). 🔒 (escrita em conversa de teste).
- **Fonte de verdade do gate = `team_id` on-read** (autoritativo, estilo ASX — sem flag travada que dessincroniza). Já fazemos GETs ao Chatwoot no fluxo, então +1 GET é aceitável. Tratar `team_id` ausente/null como "sem team" (§3).
- Opcional (observabilidade, P2): espelhar em `conversations.current_team_id` via `conversation_updated` para painel — mas o GATE lê o valor autoritativo, não o espelho.

## 3. Gate primário novo
```
team_id = GET /conversations/{id}.team_id
- team_id == 6        → IA ATUA (sujeito aos gates ortogonais abaixo)
- team_id == null     → CONVERSA NOVA: atribuir team 6 (POST /assignments team_id=6) e ATUAR  [Mariana "reivindica" o lead novo]
- team_id ∈ {7,8,...} → IA OFF (humano/acompanhamento é dono; encerra sem responder, com log)
```
Tratar `team_id == null` como "novo → reivindicar" substitui a antiga *layer1* (`journey_started_at null`): lead novo = sem team = Mariana assume.

## 4. De-para gate a gate (do `Final Gate Decision` / `Compute Gates` atuais)
| Gate atual | O que fazia | → No modelo por team |
|---|---|---|
| `label_disabled` (`ai_disabled`/`atendimento_humano`/`agendado`) | bloqueava IA por label | **SUBSTITUÍDO pelo team**: `atendimento_humano`→team 7; `agendado`→team 8; `ai_disabled`→qualquer team≠6 |
| `journey_exists` (layer1, `journey_started_at`) | impedir IA em conversa pré-existente | **SUBSTITUÍDO**: novo = team null → reivindica 6; existente humano = team≠6 |
| `existing_human_conversation` (layer2, histórico outgoing-by-user) | detectar conversa humana | **SUBSTITUÍDO pelo team** (humano = team 7/8) |
| `owner_flow_blocked` (`owner_flow != ai_active`) | bloquear IA por estado | **SUBSTITUÍDO pelo team**; `owner_flow` vira rótulo de negócio (ver §5) |
| `empty_or_sticker` | bloquear vazio/sticker | **MANTÉM** (ortogonal; conteúdo). Onda 3 trocará bloqueio por nudge/fallback |
| `killswitch_global` / `workflow_disabled` | kill switch global | **MANTÉM** (ortogonal ao team) |
| `opt_out` (`do_not_contact`) | hard-stop LGPD | **MANTÉM** (compliance; independente do team). **Nota:** há DOIS caminhos de opt-out — este (`do_not_contact` no Final Gate) **e** o por keyword em runtime (`Opt-out?`/`Handle Opt-out`, ver §6). Ambos preservados |

## 5. `owner_flow` — o que sai do gate e o que vira rótulo
- **Deixa de ser gate da IA.** Quem decide se a IA responde = **team**.
- Vira **rótulo de negócio** (analytics/cadência/relatório), não trava de IA: `agendado` (→ também team 8), `ai_unqualified`, `opt_out` (par com `do_not_contact`).
- **`human_locked` → eliminado** (era flag de takeover; agora takeover = team≠6). `ai_enabled` global permanece só como parte do killswitch, não por-conversa.

## 6. Nós atuais → ação
| Nó | Ação |
|---|---|
| `Check IA Match (120s)` | **REMOVER** (premissa errada: "msg do Marco" não trava IA) |
| `Human Takeover?` | **REMOVER** |
| `Flip owner_flow Human` | **REMOVER** (takeover = team, não flag) |
| `Log Human Takeover` | **REMOVER** (ou virar log de mudança de team em `conversation_updated`) |
| ramo `outgoing` (Incoming or Outgoing?) | **SIMPLIFICAR/REMOVER** — não precisa mais detectar humano por mensagem |
| `Route by Event` | **SIMPLIFICAR**: `message_created` segue o fluxo; `conversation_updated` só para side-effects que SOBRAM (ver abaixo) |
| `Conv Update Side-effects` (ai_disabled→human_daytime) | **REMOVER** essa parte (team cuida) |
| `Conv Update Side-effects` (pos_call→nps_followup) | **MANTÉM** (side-effect de negócio; pode passar a key por team 8) |
| `Opt-out?` (IF, lê `isOptOut` keyword de `Compute Gates`) | **MANTÉM** — caminho de opt-out por **palavra-chave em runtime** (independente do `do_not_contact`); melhorado em R4.2 (regex de fronteira). **Preservar na nova ordem de gates.** |
| `Handle Opt-out` / `Apply Opt-out Label` | **MANTÉM** — seta `do_not_contact`+`owner_flow=opt_out` + label opt_out |
| **NOVO**: `Load Conv Team` (GET /conversations/{id}) | **ADICIONAR** — lê `team_id` para o gate |
| **NOVO**: `Claim New Lead` (POST /assignments team 6) | **ADICIONAR** — quando `team_id==null` |
| **NOVO**: gate `Team == Mariana?` | **ADICIONAR** — primeiro gate efetivo |

## 7. Como a IA é DESLIGADA (takeover) no novo modelo
- **Handoff iniciado pelo agente** (`request_handoff_marco`): R1.5 move a conversa para **team 7** via `POST /assignments` → IA off automaticamente. (Hoje o callable está `active=false` 🔒.)
- **Agendamento**: mover para **team 8** (acompanhamento) na conversão → IA off + cadência de nurture própria.
- **Takeover MANUAL do Marco** (ele entra na conversa espontaneamente): a conversa precisa **sair do team 6**. ⚠️ **PRÉ-REQUISITO BLOQUEANTE** — os nós `Check IA Match`/`Human Takeover?` (R1.3) **só podem ser removidos DEPOIS** que o mecanismo de transição de team estiver no ar; senão existe uma janela em que a IA responde por cima do Marco. Mecanismo recomendado: **regra de automação no Chatwoot** "agente humano respondeu/assumiu → atribuir team 7". (Aqui 'humano respondeu' é o **gatilho da mudança de team**, NÃO o gate da IA — respeita a intenção do dono: o gate continua sendo só o team.) Ver §8.1.

## 8. Decisões em aberto para o dono (antes do R1.2)
1. **Takeover manual — 🔴 BLOQUEANTE para R1.3** (não remover `Check IA Match`/`Human Takeover?` antes de resolver): quando o Marco responde sem handoff formal, como a conversa sai do team 6?
   - (a) **Regra de automação no Chatwoot** "agente humano respondeu / assumiu → mover para team 7" (recomendado: mantém o gate 100% por team, sem heurística no n8n). 
   - (b) Marco move o team manualmente (mais simples, depende de disciplina).
   - (c) Manter um detector mínimo no n8n só para mover o team (não para gatear) — menos elegante.
   - **Regra de execução:** R1.2 implementa o gate por team e o claim; R1.3 (remoção dos nós de takeover) **fica bloqueada** até (a) estar configurada e testada.
2. **Novo lead → auto-assign team 6:** confirmar que a Mariana deve reivindicar todo lead novo, ou se haverá triagem antes.
3. **`opt_out`:** mantém como `do_not_contact` hard-block (recomendado) ou também reflete em team/encerramento?
4. **Instagram (futuro):** mesma lógica de team quando a inbox existir.

## 9. Pré-condição de operação (config Chatwoot, não-n8n)
Para o gate funcionar, a conversa precisa **chegar** ao team 6. Como inbox nova vem com `team=null`, o §3 resolve via auto-assign no n8n. Alternativa: regra de automação Chatwoot "inbox 4 → team 6" no on-create (a avaliar em R1.2).
