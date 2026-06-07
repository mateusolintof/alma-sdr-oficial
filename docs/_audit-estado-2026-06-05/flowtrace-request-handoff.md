# Flowtrace — MARIANA_Tool_Request_Handoff (`fm9yChgcrPXd95e9`)

> Lente: **coerência de fluxo**, origem→escrita. Não é inventário de nós.
> Data: 2026-06-06. Fonte: workflows VIVOS no n8n (REST API), schema via migrations 002/006.

---

## 1. Propósito (2 linhas)

Faz o handoff da conversa da Mariana (IA) para o Marco (humano): mapeia `outcome` → `{team Chatwoot, label, lead_status, event_type}`, grava o estado no banco (`leads.status` + `conversations.current_team_id`), traduz o uuid interno para o id Chatwoot e delega ao `MARIANA_Tool_Chatwoot_Sync` o move de team + label + nota privada pro Marco, e por fim loga o evento de auditoria.

---

## 2. Params da origem (tool `request_handoff_marco` → trigger `On Handoff Call`)

O tool vive no `MARIANA_Agent` (`0DrLHqMpX4m9dsbH`). Mapeia **4** inputs:

| Param trigger | Origem (expressão no tool) | Formato | Observação |
|---|---|---|---|
| `conversation_id` | `={{ $('On Agent Call').first().json.conversation_id }}` | **uuid interno** | NÃO é o chatwoot id. O `On Agent Call` carrega `conversation_id` (uuid) **e** `chatwoot_conversation_id` (text) como campos separados — o tool manda só o uuid. |
| `outcome` | `$fromAI('outcome', 'qualified\|escalation_price\|compliance\|unqualified\|lead_request')` | string (enum) | 5 valores possíveis. |
| `reason` | `$fromAI('reason', 'motivo curto do handoff')` | string | Vira parte da nota privada. |
| `summary` | `$fromAI('summary', 'resumo da conversa para o Marco')` | string | Vira parte da nota privada. |

**`contact_id` NÃO é passado** (embora o `On Agent Call` o tenha). Consequência abaixo (item 4).

O trigger `On Handoff Call` declara exatamente esses 4 campos — casamento 1:1, sem campo a mais nem a menos. ✅

---

## 3. Mapa param-origem → escrita (com status)

Sequência real (connections): `On Handoff Call → Build Plan → Persist Lead State → Call Chatwoot Sync → Log Handoff Event → Done`.

### `Build Plan` (Code) — deriva o plano a partir de `outcome`

```js
const t = $('On Handoff Call').first().json;
const outcome = t.outcome || 'lead_request';
const TEAM_MARCO = 7; const TEAM_DESQUALIF = 9;
const map = {
  qualified:        { team: 7, label: 'qualified',        lead_status: 'qualified',   event: 'handoff_complete' },
  escalation_price: { team: 7, label: 'escalation_price', lead_status: null,          event: 'handoff_complete' },
  compliance:       { team: 7, label: 'compliance_hold',  lead_status: null,          event: 'handoff_complete' },
  lead_request:     { team: 7, label: 'lead_request',     lead_status: null,          event: 'handoff_complete' },
  unqualified:      { team: 9, label: 'unqualified',      lead_status: 'unqualified', event: 'disqualified' }
};
```
Lê `$('On Handoff Call')` (a origem real, = o trigger que o alimenta). ✅ Emite 1 item com `{conversation_id, outcome, reason, summary, team_id, label, lead_status, event_type}`.

| Item | Status |
|---|---|
| Mapa `outcome→{team,label,status,event}` | **Completo e correto.** Os 5 outcomes do enum do tool estão no mapa. `qualified`/`escalation_price`/`compliance`/`lead_request` → team **7** (Marco); `unqualified` → team **9** (Desqualificados). Bate com a regra de negócio (CLAUDE.md: 7=Marco, 9=Desqualificados). |
| `lead_status` | Só `qualified`→`'qualified'` e `unqualified`→`'unqualified'`; os outros 3 ficam `null`. Ambos os valores estão no CHECK de `leads.status`. ✅ Decisão correta: escalation/compliance/lead_request NÃO mudam o status comercial (o lead pode estar em qualquer estágio). |
| Default | `map[outcome] \|\| map.lead_request` + `outcome = t.outcome \|\| 'lead_request'` — duplo fallback seguro. ✅ |

### `Persist Lead State` (Postgres) — grava banco + traduz uuid→chatwoot id

```sql
UPDATE public.leads SET status = COALESCE($3::text, status), updated_at = now() WHERE conversation_id = $1::uuid;
UPDATE public.conversations SET current_team_id = $2::int WHERE id = $1::uuid RETURNING chatwoot_conversation_id;
```
`queryReplacement = [ conversation_id(uuid), team_id, lead_status ]` lido de `$('Build Plan')`. Array form ✅ (sem o bug de vírgula).

| Param | Origem | Destino | Status |
|---|---|---|---|
| `$1` conversation_id (uuid) | Build Plan | `leads.conversation_id` (uuid) + `conversations.id` (uuid) | ✅ Formato certo. `leads.conversation_id` é uuid; `conversations.id` é uuid PK. |
| `$2` team_id | Build Plan | `conversations.current_team_id` (int) | ✅ |
| `$3` lead_status | Build Plan | `leads.status` via `COALESCE($3, status)` | ✅ `null` preserva o status atual — correto. |
| **RETURNING** `chatwoot_conversation_id` (text) | `conversations` | repassado como `$json` ao próximo nó | ⚠️ Ver item 4.1 (depende do comportamento multi-statement). |

### `Call Chatwoot Sync` (Execute Workflow → `IEwWtUlgZb98zZnQ`)

```
conversation_id = {{ $json.chatwoot_conversation_id }}
labels_add      = {{ ['handoff_done', $('Build Plan').first().json.label] }}
private_note    = {{ 'HANDOFF (' + outcome + '): ' + reason + '\n\n' + summary }}
team_id         = {{ $('Build Plan').first().json.team_id }}
```
`waitForSubWorkflow: true` ✅ (espera o Chatwoot terminar antes de logar).

| Param repassado | Origem | O que o Chatwoot_Sync espera | Status |
|---|---|---|---|
| `conversation_id` | `$json.chatwoot_conversation_id` (do Persist Lead State) | trigger declara `type: number`; `Build Context` monta a URL `.../conversations/{conversation_id}` | ✅ **Formato certo (chatwoot id, não uuid)** — é exatamente o que o Chatwoot_Sync usa pra bater na API. Coerente com o `set_label_and_attr`, que passa `chatwoot_conversation_id` direto. Aqui o handoff faz a tradução via RETURNING (porque a origem era uuid). |
| `labels_add` | `['handoff_done', label]` | array; `Merge Labels` une com labels atuais e dá POST | ✅ |
| `private_note` | `reason` + `summary` concatenados | IF `Has Private Note?` (notEmpty) → POST como `message_type:outgoing, private:true` | ✅ `reason`+`summary` viram a nota pro Marco. Sempre notEmpty (tem o prefixo fixo "HANDOFF (...)"), então a nota SEMPRE é postada. |
| `team_id` | `Build Plan.team_id` (7 ou 9) | IF `Has Assignment?` (`team_id` notEmpty OR `assignee_user_id` notEmpty) → `POST /assignments {team_id}` | ✅ Sempre notEmpty → o move de team no Chatwoot **sempre** dispara. Este é o gate real (posse=team lido fresco do payload). |

**`custom_attributes`, `labels_remove`, `assignee_user_id` não são passados** pelo handoff → no Chatwoot_Sync caem em vazio/undefined e os ramos correspondentes não disparam (Patch custom_attributes manda `{}`; assignment manda só `team_id`). Comportamento benigno. ✅

### `Log Handoff Event` (Postgres)

```sql
INSERT INTO public.events (event_type, conversation_id, payload) VALUES ($3, $1::uuid, $2::jsonb);
```
`[ conversation_id(uuid), JSON.stringify({outcome, reason, lead_status}), event_type ]` de `$('Build Plan')`.

| Item | Status |
|---|---|
| `$1` conversation_id uuid → `events.conversation_id` (uuid) | ✅ Formato certo. |
| `$2` payload (JSON.stringify) → `::jsonb` | ✅ Em array form (não quebra por vírgula). |
| `$3` event_type (`handoff_complete`/`disqualified`) → `events.event_type` | ✅ |
| `contact_id` no events | Não preenchido (coluna é nullable). Aceitável, mas perde o vínculo cross-canal por contato no audit. ⚠️ menor (item 4.3). |

### `Done` (Set) — retorna `{ok:true, outcome}` ao Agent. ✅ Coerente.

---

## 4. Incoerências priorizadas (com evidência)

### 4.1 — [MÉDIA / fragilidade latente] O handoff inteiro depende do RETURNING de um multi-statement, e do lead/conversation existirem

**Evidência:** `Call Chatwoot Sync` lê `conversation_id = {{ $json.chatwoot_conversation_id }}`. Esse `$json` vem do `Persist Lead State`, cujo único produtor de linha é o `RETURNING chatwoot_conversation_id` do **segundo** UPDATE. Dois pontos de falha:

1. **Multi-statement:** o nó roda 2 `UPDATE` num só `executeQuery`. O driver (`node-postgres`) retorna a saída do **último** statement com RETURNING — então `chatwoot_conversation_id` deve aflorar como `$json`. É o comportamento esperado, **mas** é frágil: qualquer refactor que inverta a ordem dos statements, ou que adicione um terceiro statement sem RETURNING no fim, **zera silenciosamente** o `$json.chatwoot_conversation_id` → o Chatwoot_Sync recebe `conversation_id` vazio → monta URL `.../conversations/undefined` → com `neverError:true` em todos os HTTP, **falha em silêncio** (nenhum erro, team não move, nota não posta) e o fluxo ainda chega no `Done {ok:true}`. O Agent acha que deu certo.

2. **`RETURNING` em 0 linhas:** se `conversations` não tiver a row com aquele `id` (não deve acontecer — conversa sempre existe), o RETURNING volta vazio e cai no mesmo buraco silencioso. Risco baixo na prática, mas sem rede de proteção.

**Sem execuções históricas** (`/executions?workflowId=fm9yChgcrPXd95e9` → 0 registros) — então isto **nunca rodou em prod** ou foi podado; não há evidência empírica de que o RETURNING aflora como esperado. Recomendo validar com um disparo real antes de confiar.

> Robustez sugerida: ler o chatwoot id de uma fonte explícita e à prova de reorder — ex. um `SELECT chatwoot_conversation_id ... ` dedicado, ou separar em nó próprio, em vez de depender da posição do RETURNING dentro de um lote de UPDATEs.

### 4.2 — [BAIXA] Divergência transitória banco↔Chatwoot se o Chatwoot_Sync falhar

**Evidência:** ordem é **grava banco primeiro** (`Persist Lead State` seta `current_team_id` e `leads.status`) **depois** move o Chatwoot (`Call Chatwoot Sync`). Como o Chatwoot_Sync tem `neverError:true` em todo HTTP, se o `POST /assignments` falhar (rede/permissão), o **banco diz team 7/9 mas o Chatwoot continua no 6** — e o gate da IA é lido **fresco do payload Chatwoot** (`body.conversation.meta.team.id`), não do banco. Resultado: a IA continuaria atuando numa conversa que o banco considera já entregue ao Marco. A ordem (banco antes do Chatwoot) é defensável (idempotência/audit), mas sem checagem do resultado do sync ela abre janela de incoerência. **Menor** porque na prática o assignment raramente falha e o `current_team_id` no banco hoje não gateia nada (o gate é o team do Chatwoot).

### 4.3 — [BAIXA] `contact_id` disponível na origem mas nunca propagado

**Evidência:** `On Agent Call` tem `contact_id`, mas o tool `request_handoff_marco` **não o mapeia** (só `conversation_id/outcome/reason/summary`). Logo o `Log Handoff Event` insere `events` sem `contact_id` (fica null). Perde-se o vínculo do evento de handoff ao contato no audit log (relevante pro tracing cross-canal estilo ASX que o dono quer). Fácil de corrigir: adicionar `contact_id` ao input mapping do tool e ao INSERT. Não quebra nada hoje.

### 4.4 — [INFORMATIVO / não é bug] `reason`/`summary` só viram nota privada — corretamente

`reason` e `summary` são consumidos em 2 lugares: (a) `private_note` no Chatwoot (`HANDOFF (outcome): reason \n\n summary`) e (b) `reason`/`lead_status` no payload do `events`. `summary` **não** vai pro `events.payload` (só `outcome/reason/lead_status`) — provavelmente intencional (summary é longo; o audit guarda o essencial). Coerente. Nenhum param passado fica órfão **dentro** do handoff (todos os 4 são usados).

### 4.5 — [INFORMATIVO] Convenção de `conversation_id` inconsistente ENTRE tools (não é bug deste WF, mas é a pegadinha que originou a suspeita)

Dentro do mesmo Agent, **dois contratos diferentes** pro mesmo nome `conversation_id`:
- `set_label_and_attr` → passa **`chatwoot_conversation_id`** (text) direto pro Chatwoot_Sync.
- `request_handoff_marco` → passa **`conversation_id`** (uuid) e converte pra chatwoot id via RETURNING no meio do caminho.

Ambos chegam corretos ao Chatwoot_Sync (que sempre quer o chatwoot id), mas por **rotas diferentes**. Isso é exatamente o tipo de coisa que parece incoerente "olhando nó-a-nó". Aqui está **funcionalmente correto** — o handoff precisa do uuid pra gravar no banco (chaves uuid) E do chatwoot id pra API, então a tradução via RETURNING mata dois coelhos. Mas é um contrato implícito frágil (ver 4.1). Vale documentar a convenção pra ninguém "consertar" achando que está errado.

---

## 5. Veredito honesto

**COERENTE, com uma fragilidade latente — não está quebrado nem bagunçado.**

A lógica origem→escrita fecha: os 4 params do tool chegam íntegros, o mapa `outcome→{team,label,status,event}` está **completo e correto** (inclui os 5 outcomes, teams 7/9 certos, lead_status dentro do CHECK), o banco é gravado com os tipos certos (uuid/int/jsonb, todos em array form sem o bug de vírgula), o Chatwoot_Sync recebe o **chatwoot id** (formato que ele realmente usa) + labels + nota + team_id, e os ramos condicionais do sync (`Has Assignment?`, `Has Private Note?`) **sempre disparam** porque o handoff sempre manda `team_id` e uma `private_note` não-vazia. A ordem (build → grava banco → move Chatwoot → loga → done) faz sentido de negócio.

O ponto frágil real é a **tradução uuid→chatwoot id via `RETURNING` no segundo statement de um multi-statement UPDATE** (4.1): funciona, mas é silenciosamente quebrável por refactor e, combinado com `neverError:true` em todo o Chatwoot_Sync, qualquer falha aqui passa como sucesso (`Done {ok:true}`) sem o team mover. Como **não há nenhuma execução histórica**, isso nunca foi exercido em prod — recomendo um disparo de validação antes de confiar cegamente. As demais ressalvas (4.2 divergência banco↔Chatwoot se o sync falhar; 4.3 `contact_id` não propagado pro audit) são menores e não bloqueiam.

Diferente do padrão "construído olhando nó-a-nó sem olhar o fluxo": aqui **alguém pensou no fluxo** (a tradução uuid→chatwoot id é deliberada e o gating por team está certo). A dívida é de **robustez/observabilidade** (acoplamento ao RETURNING + erros silenciosos), não de lógica incoerente.

---

## 6. Caminho

`/Users/mateusolintof/Projetos/Convert/Produção/Alma-SDR-Mariana/docs/_audit-estado-2026-06-05/flowtrace-request-handoff.md`
