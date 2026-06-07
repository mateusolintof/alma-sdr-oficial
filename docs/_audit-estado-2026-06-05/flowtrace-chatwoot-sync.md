# Flow-trace — `MARIANA_Tool_Chatwoot_Sync` (`IEwWtUlgZb98zZnQ`)

> Lente = **coerência de fluxo** (origem → escrita), não inventário de nós.
> Estado lido ao vivo via n8n REST em 2026-06-06. `active: true`.

---

## 1. Propósito (2 linhas)

Sub-workflow "callable" que é o **backbone de ESCRITA no Chatwoot**: recebe `{conversation_id, labels_add, labels_remove, custom_attributes, private_note, team_id, assignee_user_id}` e executa, em sequência, **labels (GET atual + merge + POST)**, **PATCH custom_attributes**, **assignment (team/assignee)** e **nota privada** — tudo na MESMA conversa, condicionalmente conforme os campos vierem preenchidos.

Topologia (linear, 1 caminho):
`On Tool Call → Load Chatwoot Settings → Build Context → Get Current Labels → Merge Labels → Set Labels → Patch Custom Attributes → [IF Has Assignment? → POST Assignment] → [IF Has Private Note? → POST Private Note] → Build Response`

---

## 2. Callers → o que cada um passa (input mapping verbatim)

| Caller (wf) | Nó chamador | `conversation_id` (origem) | `labels_add` | `labels_remove` | `custom_attributes` | `private_note` | `team_id` | `assignee_user_id` |
|---|---|---|---|---|---|---|---|---|
| **MARIANA_Agent** `0DrLHqMpX4m9dsbH` | `set_label_and_attr` (toolWorkflow / IA) | `$('On Agent Call').first().json.chatwoot_conversation_id` | `$fromAI('labels_add')` | `$fromAI('labels_remove')` | `$fromAI('custom_attributes')` | — (não mapeado) | **`0` (hardcoded)** | **`0` (hardcoded)** |
| **MARIANA_Inbound_Chatwoot** `LscWE6oIDXmHEByT` | `Apply Opt-out Label` | `$('Final Gate Decision').first().json.chatwoot_conversation_id` | `['opt_out']` | — | — | — | — | — |
| **MARIANA_Inbound_Chatwoot** `LscWE6oIDXmHEByT` | `Mirror Profile to Chatwoot` | `$('Final Gate Decision').first().json.chatwoot_conversation_id` | — | — | `$('Load Profile').first().json.profile` (jsonb de `lead_facts`) | — | — | — |
| **MARIANA_Calendar_Booker** `h61GX5RNsEnVSlQg` | `Apply Label + Team` | `$json.chatwoot_conversation_id` (feeder = `Persist Agendamento`, que faz `RETURNING ... chatwoot_conversation_id`) | `['agendado']` | — | — | — | `$('Build Context').first().json.teamAcompanhamentoId` (= 8) | — |
| **MARIANA_Calendar_Booker** `h61GX5RNsEnVSlQg` | `Cancel Remove Label` | `$('Cancel Get Old').first().json.chatwoot_conversation_id` | — | `['agendado']` | — | — | `6` (volta p/ Mariana) | — |
| **MARIANA_Tool_Request_Handoff** `fm9yChgcrPXd95e9` | `Call Chatwoot Sync` | `$json.chatwoot_conversation_id` (feeder = `Persist Lead State`, que faz `RETURNING chatwoot_conversation_id`) | `['handoff_done', $('Build Plan').first().json.label]` | — | — | `'HANDOFF (' + outcome + '): ' + reason + '\n\n' + summary` (de Build Plan) | `$('Build Plan').first().json.team_id` (7 ou 9) | — |

**Nota uuid vs text:** o Chatwoot_Sync espera o **id do Chatwoot (text/inteiro de exibição)**, porque `Build Context` monta `convUrl = .../conversations/{input.conversation_id}` e bate na **REST do Chatwoot**. **TODOS os 6 call-sites passam `chatwoot_conversation_id`** (o id do Chatwoot), **nenhum** passa o uuid interno `conversations.id`. ✅ Sem confusão uuid/text aqui. (O uuid só aparece DENTRO dos callers, nos `$1::uuid` das queries Postgres — corretamente.)

---

## 3. Mapa parâmetro origem → escrita final (status de cada um)

Dentro do Chatwoot_Sync, o data-flow é consistente: **todo nó lê de `$('On Tool Call')` ou `$('Build Context')`** (nunca "pula" feeder errado), e o trigger é alimentado 1×. `Get Current Labels` tem `neverError:true` (emite item mesmo em erro HTTP → cadeia não trava). Resumo por parâmetro:

| Param de entrada | Trigger recebe como | Nó que consome | Request final | Chega íntegro? Usado? Status |
|---|---|---|---|---|
| `conversation_id` | `number` | `Build Context` → `convUrl` | base de TODAS as URLs | ✅ Íntegro e usado. **Atenção tipo:** trigger declara `number`, callers mandam `chatwoot_conversation_id` (id do Chatwoot). Funciona porque o display-id do Chatwoot é inteiro; é **mismatch latente** (text vindo de `RETURNING` coagido a number), não bug ativo. |
| `labels_add` | `array` | `Merge Labels` (`ctx.input.labels_add`) | `POST /conversations/{id}/labels` | ✅ GET atual (`payload`) → `Set([...current, ...add]).filter(!remove)` → POST do conjunto. **Merge real, NÃO sobrescreve.** |
| `labels_remove` | `array` | `Merge Labels` (`ctx.input.labels_remove`) | idem | ✅ Aplicado no `.filter`. |
| `custom_attributes` | `object` | `Patch Custom Attributes` (`$('Build Context')...input.custom_attributes`) | `PATCH /conversations/{id}/custom_attributes` | ⚠️ Usado, MAS escreve na **CONVERSA** (não no contato) e **sobrescreve o objeto inteiro** — ver Bug #1 e Fato #A. |
| `private_note` | (sem type → string) | IF `Has Private Note?` + `POST Private Note` (`$('On Tool Call')...private_note`) | `POST /messages {private:true}` | ✅ Íntegro e usado. Só o Handoff envia; demais omitem (ok, opcional). |
| `team_id` | `number` | IF `Has Assignment?` (`$('On Tool Call')...team_id`) + body de `POST Assignment` | `POST /conversations/{id}/assignments` | ⚠️ **Incoerência de semântica** entre o IF e o body — ver Bug #2. |
| `assignee_user_id` | `number` | mesmo IF + body de `POST Assignment` (`assignee_id`) | idem | ⚠️ Mesma incoerência do `team_id`; nenhum caller usa hoje (sempre `0` ou ausente). |

**Fiação interna — sem "pula-feeder":** cada nó consome a saída do nó anterior ou um `$('Nó')` que **de fato existe e está no caminho** (`Build Context`, `On Tool Call`, `Merge Labels`). Não há o anti-padrão "agente lê nó morto" que o dono viu no `Mariana SDR Agent`. ✅

**Fiação nos callers — `$json` vs `$('Nó')`:** os dois call-sites que usam `$json.chatwoot_conversation_id` (`Apply Label + Team`, `Call Chatwoot Sync`) têm como feeder imediato um Postgres que faz **`RETURNING ... chatwoot_conversation_id`** → o campo existe no `$json`. ✅ Os que usam `$('Nó')` (`Apply Opt-out`, `Mirror Profile`, `Cancel Remove Label`) apontam para nós que **emitem** o campo (`Final Gate Decision` o espalha via `Object.assign` desde `Compute Gates`; `Cancel Get Old` o traz no SELECT). ✅ **Nenhum `chatwoot_conversation_id` chega vazio.**

---

## 4. Incoerências / bugs priorizados (com evidência)

### 🔴 Bug #1 — PATCH de custom_attributes vai pra CONVERSA e SOBRESCREVE tudo (inclui apagar com `{}`)
- **Evidência:** `Patch Custom Attributes.url = {{ $('Build Context')...convUrl }}/custom_attributes` → `.../conversations/{id}/custom_attributes`. Body = `JSON.stringify({ custom_attributes: ...input.custom_attributes || {} })`. O endpoint do Chatwoot faz `update(custom_attributes: ...)` na **coluna jsonb da conversa** = **replace wholesale**, não merge.
- **Impacto duplo:**
  1. **Alvo errado p/ a direção do dono:** o dono quer migrar custom_attributes p/ o **CONTATO** (`/contacts/{id}` ou o id do contato), porque é lá que o Marco lê o perfil do lead de forma durável (perfil é por-contato, não por-conversa). Hoje **100% das escritas de atributo vão pra conversa**.
  2. **Escrita destrutiva quando vem `{}`:** quando o **MARIANA_Agent** chama `set_label_and_attr` só pra **label** (sem `custom_attributes`), `input.custom_attributes` é `undefined` → body vira `{custom_attributes:{}}` → **zera todos os atributos já gravados na conversa** (ex.: o que o `Mirror Profile` acabou de espelhar). Toda call de label-only do agente é um wipe silencioso de atributos da conversa.
- **Correção (direção):** migrar destino p/ contato + fazer **GET-merge-PATCH** (igual aos labels) OU **pular o PATCH quando `custom_attributes` vier vazio** (IF antes do nó, mesmo padrão dos outros writes condicionais). Hoje labels/assignment/nota são condicionais, mas **o PATCH de atributo é incondicional** — é o único write que roda sempre, mesmo sem payload.

### 🟠 Bug #2 — `Has Assignment?` dispara assignment fantasma em TODA call do Agent (`team_id:0`)
- **Evidência:** o IF usa operador `type:"string"`, `operation:"notEmpty"`, `typeValidation:"loose"`. O **MARIANA_Agent** passa `team_id: 0` e `assignee_user_id: 0` (hardcoded no mapping). Em modo *loose*, o `0` é coagido p/ a string `"0"` → **notEmpty = TRUE** → o IF entra no ramo `POST Assignment` **em toda chamada do agente** (que é o caller mais frequente).
- **Mas** o body builder do `POST Assignment` usa truthiness JS: `...team_id ? {team_id} : {}` — e `0` é **falsy** → o corpo vira **`{}`**. Resultado: **`POST /conversations/{id}/assignments` com body `{}`** a cada label/atributo do agente.
- **Por que é incoerente:** o **gate (IF) e o body discordam** — um trata `0` como "tem assignment" (string `"0"`), o outro como "não tem" (falsy). No mínimo é **1 request HTTP desperdiçado por turno**; no pior caso, `POST /assignments {}` no Chatwoot pode ser interpretado como **des-atribuir** (limpar assignee/team) e **brigar com o gate-por-team** (a Mariana atua por `team=6`; um assignment vazio pode mexer no estado de posse que o `Final Gate Decision` lê fresco).
- **Correção:** ou o Agent **não manda `team_id`/`assignee_user_id`** (omitir as chaves, como o Inbound faz → IF FALSE), ou o IF passa a usar `type:"number" > 0` / checagem `> 0` em vez de string-notEmpty. A causa-raiz é o `0` hardcoded + operador string em campo numérico.

### 🟡 #3 — Mirror de atributo espelha `lead_facts` na CONVERSA (mesmo destino do Bug #1)
- **Evidência:** `Mirror Profile to Chatwoot` manda `custom_attributes = $('Load Profile')...profile` (jsonb_object_agg de `lead_facts` por contato). Faz sentido como dado, mas vai p/ a **conversa**, e é **a primeira vítima do wipe do Bug #1** (qualquer label-only do agente depois apaga). Reforça a necessidade de mover atributo p/ contato.

### 🟡 #4 — `private_note` declarado no schema do Agent mas não mapeado (campo morto benigno)
- **Evidência:** o schema do `set_label_and_attr` lista `private_note` (string), mas o `value` não o inclui. Não quebra (opcional), mas é ruído: o agente **não consegue** deixar nota privada por essa tool (só o Handoff deixa nota). Se isso for intencional, ok; se o dono esperava o agente anotar contexto, está faltando.

### 🟢 #5 — Verbosidade/redundância benigna (NÃO são bugs)
- **Dual-write team (DB + Chatwoot) é intencional, não contraditório:** `Persist Agendamento`/`Cancel Mark`/`Persist Lead State` já escrevem `current_team_id` no Postgres **e** o sync POSTa `/assignments` com o mesmo team. É o padrão "fluxo registra (banco) + Chatwoot é transport" — os dois lados precisam concordar. Coerente.
- **`Cancel Remove Label` lê `$('Cancel Get Old')` e não `$json`:** o feeder imediato (`Cancel Mark`) é UPDATE sem RETURNING; se lesse `$json.chatwoot_conversation_id` viria vazio. Como lê `$('Cancel Get Old')` (que tem o campo no SELECT), está **correto** — só não é o feeder direto. Ok.

---

## 5. Veredito honesto

**O fluxo está MEIO BAGUNÇADO — funciona no caminho feliz, mas tem 2 escritas incoerentes que rodam justamente no caller mais quente (o Agent).**

- **A espinha do Chatwoot_Sync é coerente:** topologia linear correta, data-flow interno limpo (sem pula-feeder), trigger alimentado 1×, labels com **GET+merge+POST que de fato não sobrescreve**, e **todos os 6 callers passam o id certo (chatwoot, não uuid)**. Isso está bem montado.
- **Quebra de verdade está em 2 pontos, ambos na borda Agent↔Sync:**
  1. **PATCH custom_attributes incondicional + replace + na conversa** → wipe silencioso a cada label-only do agente, e no alvo errado p/ a migração que o dono quer (contato). **(Bug #1 — o mais grave.)**
  2. **`Has Assignment?` com `team_id:0` string-coerce** → POST `/assignments {}` fantasma por turno, com o IF e o body se contradizendo, podendo mexer na posse-por-team. **(Bug #2.)**
- Os demais achados são alvo-de-migração (atributo na conversa) e ruído benigno (private_note não mapeado, verbosidade de `$('Nó')`).

**Resumo de uma linha:** *o backbone está sólido; o que está furado é a forma como o **Agent** chama os atributos (apaga tudo, conversa em vez de contato) e o assignment (dispara vazio por causa do `0` hardcoded).* Os outros 3 callers (Inbound/Calendar/Handoff) estão coerentes.

---

## 6. Arquivo

`/Users/mateusolintof/Projetos/Convert/Produção/Alma-SDR-Mariana/docs/_audit-estado-2026-06-05/flowtrace-chatwoot-sync.md`

*(JSONs crus dos 5 workflows salvos em `./_raw/` no mesmo diretório, caso queira reauditar.)*
