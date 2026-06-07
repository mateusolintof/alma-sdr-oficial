# Auditoria — 3 Workflows Callables (Tools)
**Data:** 2026-06-05
**Fonte:** sistema VIVO no n8n (REST API `alma.n8n.almaconvert.com.br`), não docs/.sdk.ts.
**Escopo:** `MARIANA_Tool_Chatwoot_Sync` · `MARIANA_Tool_Request_Handoff` · `MARIANA_Tool_DB` — cobertura 100%.

> Convenção de gating (referência): team 6 = Mariana atua · 7 = atendimento Marco · 8 = acompanhamento · 9 = Desqualificados.

---

## 0. Quem invoca cada callable (caller graph)

Varredura de todos os 15 workflows do instance (REST `?limit=250`), procurando referências aos 3 IDs.

| Callable (id) | Invocado por | Nó(s) chamador(es) | Tipo de chamada |
|---|---|---|---|
| **Chatwoot_Sync** `IEwWtUlgZb98zZnQ` | **MARIANA_Agent** | `set_label_and_attr` | AI tool (`toolWorkflow`) |
| | **MARIANA_Inbound_Chatwoot** | `Apply Opt-out Label`, `Mirror Profile to Chatwoot` | `executeWorkflow` (determinístico) |
| | **MARIANA_Calendar_Booker** | `Apply Label + Team`, `Cancel Remove Label` | `executeWorkflow` (determinístico) |
| **Request_Handoff** `fm9yChgcrPXd95e9` | **MARIANA_Agent** | `request_handoff_marco` | AI tool (`toolWorkflow`) |
| **Tool_DB** `OXuKcweyFmoKLN6v` | **MARIANA_Agent** | `update_summary`, `mark_qualified`, `schedule_followup`, `enrich_async` | AI tools (`toolWorkflow`) — 4 tools, 1 por action |

**Leituras-chave:**
- **Tool_DB e Request_Handoff são chamados SÓ pelo Agent** (são tools de IA puras). Não há caller determinístico (Inbound/Calendar/Followup não os chamam).
- **Chatwoot_Sync é híbrido:** é tool do Agent (`set_label_and_attr`) E é chamado deterministicamente por Inbound_Chatwoot (opt-out, espelhar perfil) e Calendar_Booker (label+team em booking/cancelamento). É o **único caminho de escrita no Chatwoot**, conforme princípio do projeto.
- **NÃO existe tool `set_fact` no Agent** — coerente com `set_fact` removido do Tool_DB (a escrita de `lead_facts` migrou pro extrator determinístico).
- Os 4 actions do Switch do Tool_DB são exercidos por exatamente 1 tool do Agent cada (mapa em §3). Nenhum tool envia `action:"set_fact"`.

**Campos do trigger do Agent (`On Agent Call`)** disponíveis pras tools:
`conversation_id` (uuid interno), `contact_id`, `message_text`, `channel`, `contact_phone`, `contact_name`, `chatwoot_conversation_id` (text).
→ Disciplina uuid-vs-text OK: handoff/Tool_DB recebem `conversation_id` (uuid); Chatwoot_Sync recebe `chatwoot_conversation_id` (text).

---

## 1. MARIANA_Tool_Chatwoot_Sync (`IEwWtUlgZb98zZnQ`)

- **active:** true · **errorWorkflow:** `Kmdx9C76KtORuOFh` (Error_Logger) · **availableInMCP:** true
- **description (metadata):** *"Callable único de escrita Chatwoot. Labels GET+merge+POST, PATCH custom_attributes"* — **coerente com a lógica viva.**
- **Credenciais:** `Load Chatwoot Settings`=postgres `supabase`; todos os HTTP=httpHeaderAuth `chatwoot`.

### Input (Execute Workflow Trigger — `On Tool Call`)
| campo | tipo |
|---|---|
| `conversation_id` | number (na prática recebe o **chatwoot_conversation_id**, text/num — usado pra montar a URL `/conversations/{id}`) |
| `labels_add` | array |
| `labels_remove` | array |
| `custom_attributes` | object |
| `private_note` | string |
| `team_id` | number |
| `assignee_user_id` | number |

### Topologia (linear com 2 ramos condicionais no fim)
`On Tool Call → Load Chatwoot Settings → Build Context → Get Current Labels (GET) → Merge Labels → Set Labels (POST) → Patch Custom Attributes (PATCH) → Has Assignment? →[true] POST Assignment → Has Private Note? →[true] POST Private Note → Build Response`
(IF falsos curto-circuitam pro próximo passo; ambos os ramos reconvergem.)

### Nós — VERBATIM

**Load Chatwoot Settings** (postgres):
```sql
SELECT key, value FROM public.settings WHERE key IN ('chatwoot_url', 'chatwoot_account_id');
```

**Build Context** (code) — lê settings, monta URLs:
```js
const input = $('On Tool Call').first().json;
const settings = $input.all().reduce((acc, item) => {
  acc[item.json.key] = item.json.value;
  return acc;
}, {});
const chatwootUrl = (settings.chatwoot_url || '').replace(/\/$/, '');
const accountId = settings.chatwoot_account_id;
return [{
  json: {
    input,
    chatwootUrl,
    accountId,
    baseUrl: chatwootUrl + '/api/v1/accounts/' + accountId,
    convUrl: chatwootUrl + '/api/v1/accounts/' + accountId + '/conversations/' + input.conversation_id,
  },
}];
```

**Get Current Labels** (httpRequest): `GET {{convUrl}}/labels` · auth `chatwoot` · `neverError:true`, `fullResponse:false`.

**Merge Labels** (code) — **PADRÃO GET+MERGE (não sobrescreve)**:
```js
const ctx = $('Build Context').first().json;
const current = ($input.first().json.payload || []);
const toAdd = ctx.input.labels_add || [];
const toRemove = ctx.input.labels_remove || [];
const merged = Array.from(new Set([...current, ...toAdd]))
  .filter(l => !toRemove.includes(l));
return [{
  json: {
    ...ctx,
    labels: merged,
    body: { labels: merged },
  },
}];
```
→ Lê labels atuais (`$input.first().json.payload` = saída do GET), une com `labels_add`, remove `labels_remove`. Preserva o que já existe.

**Set Labels** (httpRequest): `POST {{convUrl}}/labels` · body `={{ JSON.stringify({ labels: $('Merge Labels').first().json.labels }) }}` · `neverError:true`.

**Patch Custom Attributes** (httpRequest): `PATCH {{convUrl}}/custom_attributes` · body `={{ JSON.stringify({ custom_attributes: $('Build Context').first().json.input.custom_attributes || {} }) }}` · `neverError:true`.

**Has Assignment?** (if, combinator `or`, typeValidation loose): true se `team_id` notEmpty **OU** `assignee_user_id` notEmpty.

**POST Assignment** (httpRequest): `POST {{convUrl}}/assignments` · body monta condicionalmente:
```
={{ JSON.stringify(Object.assign({},
   $('On Tool Call').first().json.team_id ? { team_id: $('On Tool Call').first().json.team_id } : {},
   $('On Tool Call').first().json.assignee_user_id ? { assignee_id: $('On Tool Call').first().json.assignee_user_id } : {})) }}
```

**Has Private Note?** (if, `and`): true se `private_note` notEmpty.

**POST Private Note** (httpRequest): `POST {{convUrl}}/messages` · body `={{ JSON.stringify({ content: $('On Tool Call').first().json.private_note, message_type: 'outgoing', private: true }) }}` · `neverError:true`.

**Build Response** (set): `{ ok: true }`.

### Origem dos inputs (rastreio $json vs $('Nó'))
- `Build Context` consome `$('On Tool Call')` (input) + `$input.all()` (saída do Postgres alimentador) — coerente.
- `Merge Labels` consome `$('Build Context')` (contexto) + `$input.first()` (saída do GET, seu alimentador) — coerente.
- Todos os POST/PATCH leem `$('Build Context').convUrl` e `$('On Tool Call')`/`$('Merge Labels')` — coerente (contexto lateral por referência nomeada). Sem nós "pulados".

**Verificação atendida:** padrão labels GET+merge+POST confirmado; PATCH de custom_attributes confirmado; endpoints e bodies capturados acima.

---

## 2. MARIANA_Tool_Request_Handoff (`fm9yChgcrPXd95e9`)

- **active:** true · **errorWorkflow:** `Kmdx9C76KtORuOFh` · **availableInMCP:** true
- **description (metadata):** *"Callable de handoff: mapeia outcome→owner_flow, atualiza conversa, aplica label+private_note+team via Chatwoot_Sync, loga handoff_complete."*
  → ⚠️ **`owner_flow` aqui é STALE.** É a ÚNICA ocorrência de `owner_flow` no workflow inteiro, e está **só na string de description (metadata)**. A lógica viva NÃO referencia `owner_flow` em lugar nenhum (grep confirma: 1 match, e ele é o `.description`). O código escreve `current_team_id` + `leads.status` — modelo team-based. **Description precisa ser corrigida** ("mapeia outcome→team+label").
- **Credenciais:** `Persist Lead State` e `Log Handoff Event` = postgres `supabase`.

### Input (Execute Workflow Trigger — `On Handoff Call`)
`conversation_id` (string=uuid interno), `outcome` (string), `reason` (string), `summary` (string).

### Topologia (linear)
`On Handoff Call → Build Plan → Persist Lead State → Call Chatwoot Sync → Log Handoff Event → Done`

### Build Plan (code) — VERBATIM (mapa outcome→team/label/ação)
```js
const t = $('On Handoff Call').first().json;
const outcome = t.outcome || 'lead_request';
const TEAM_MARCO = 7;      // atendimento marco
const TEAM_DESQUALIF = 9;  // Desqualificados
const map = {
  qualified:        { team: TEAM_MARCO,     label: 'qualified',        lead_status: 'qualified',   event: 'handoff_complete' },
  escalation_price: { team: TEAM_MARCO,     label: 'escalation_price', lead_status: null,          event: 'handoff_complete' },
  compliance:       { team: TEAM_MARCO,     label: 'compliance_hold',  lead_status: null,          event: 'handoff_complete' },
  lead_request:     { team: TEAM_MARCO,     label: 'lead_request',     lead_status: null,          event: 'handoff_complete' },
  unqualified:      { team: TEAM_DESQUALIF, label: 'unqualified',      lead_status: 'unqualified', event: 'disqualified' }
};
const m = map[outcome] || map.lead_request;
return [{ json: { conversation_id: t.conversation_id, outcome: outcome, reason: t.reason || '', summary: t.summary || '', team_id: m.team, label: m.label, lead_status: m.lead_status, event_type: m.event } }];
```

### Mapa outcome → (team, label, lead_status, event) — VERBATIM
| outcome | team_id | label | leads.status | event_type |
|---|---|---|---|---|
| `qualified` | **7** (Marco) | `qualified` | `qualified` | `handoff_complete` |
| `escalation_price` | **7** (Marco) | `escalation_price` | *(null — não toca)* | `handoff_complete` |
| `compliance` | **7** (Marco) | `compliance_hold` | *(null)* | `handoff_complete` |
| `lead_request` | **7** (Marco) | `lead_request` | *(null)* | `handoff_complete` |
| `unqualified` | **9** (Desqualificados) | `unqualified` | `unqualified` | `disqualified` |
| *(fallback / outcome desconhecido)* | **7** | `lead_request` | null | `handoff_complete` |

→ Confere com o doc: `unqualified` → **team 9** + `leads.status='unqualified'`; demais outcomes → team 7 (Marco). `lead_status` só é setado em `qualified` e `unqualified` (os outros mantêm via COALESCE).

### Persist Lead State (postgres) — VERBATIM
```sql
UPDATE public.leads SET status = COALESCE($3::text, status), updated_at = now() WHERE conversation_id = $1::uuid;
UPDATE public.conversations SET current_team_id = $2::int WHERE id = $1::uuid RETURNING chatwoot_conversation_id;
```
queryReplacement (array): `={{ [ $('Build Plan').first().json.conversation_id, $('Build Plan').first().json.team_id, $('Build Plan').first().json.lead_status ] }}`
→ `$1`=conversation_id(uuid), `$2`=team_id, `$3`=lead_status. Escreve `leads.status` E `conversations.current_team_id` (o estado que o gate lê). RETURNa `chatwoot_conversation_id` pro próximo nó.

### Call Chatwoot Sync (executeWorkflow → `IEwWtUlgZb98zZnQ`, waitForSubWorkflow:true) — VERBATIM inputs
```
conversation_id: ={{ $json.chatwoot_conversation_id }}            (text, vindo do RETURNING acima)
labels_add:      ={{ ['handoff_done', $('Build Plan').first().json.label] }}
private_note:    ={{ 'HANDOFF (' + $('Build Plan').first().json.outcome + '): ' + $('Build Plan').first().json.reason + '\n\n' + $('Build Plan').first().json.summary }}
team_id:         ={{ $('Build Plan').first().json.team_id }}
```
→ Aplica label `handoff_done` + label do outcome, nota privada pro Marco (outcome+reason+summary) e move o team — tudo via Chatwoot_Sync (único caminho de escrita). **Sem `team_id:0`** (passa o team real 7/9).

### Log Handoff Event (postgres) — VERBATIM
```sql
INSERT INTO public.events (event_type, conversation_id, payload) VALUES ($3, $1::uuid, $2::jsonb);
```
queryReplacement (array): `={{ [ $('Build Plan').first().json.conversation_id, JSON.stringify({ outcome: ..., reason: ..., lead_status: ... }), $('Build Plan').first().json.event_type ] }}`
→ `$1`=conversation_id, `$2`=payload jsonb (JSON.stringify dentro do array = 1 bind, vírgula segura), `$3`=event_type (`handoff_complete` ou `disqualified`).

**Done** (set): `{ ok: true, outcome: <Build Plan.outcome> }`.

### Origem dos inputs (rastreio)
- `Build Plan` ← `$('On Handoff Call')` (input). OK.
- `Persist Lead State` ← `$('Build Plan')`. OK.
- `Call Chatwoot Sync.conversation_id` ← `$json.chatwoot_conversation_id` = saída do `Persist Lead State` (RETURNING), seu alimentador direto. **Rastreio correto** ($json = nó anterior).
- `Log Handoff Event` ← `$('Build Plan')` (não depende do RETURNING). OK.
Sem nós mortos/pulados.

**Verificação atendida:** reescrito outcome→team+label+nota privada+log confirmado; `unqualified`→team 9 + `leads.status` confirmado; sem `team_id:0`; `owner_flow` = só description stale (zero na lógica).

---

## 3. MARIANA_Tool_DB (`OXuKcweyFmoKLN6v`)

- **active:** true · **errorWorkflow:** `Kmdx9C76KtORuOFh` · **availableInMCP:** true
- **description (metadata):** *"Callable de persistência: action set_fact/update_summary/mark_qualified/enrich. Switch → query Postgres correspondente."*
  → ⚠️ **STALE em 2 pontos:** (a) lista `set_fact` que **NÃO existe** no Switch vivo; (b) **omite** o action `seed_followup` que EXISTE. (`set_fact` aparece 1× no JSON, só no `.description`.)
- **Credenciais:** todos os 4 Postgres = `supabase`.

### Input (Execute Workflow Trigger — `On DB Tool Call`)
`action`, `contact_id`, `lead_id`, `conversation_id`, `key`, `value`, `confidence`, `summary`, `score`, `observations`
(campos `key`/`confidence`/`lead_id`/`conversation_id` são legado do extinto `set_fact` — declarados no trigger mas não consumidos por nenhuma query viva).

### Topologia (Switch fan-out, reconverge no Done)
`On DB Tool Call → Route by action → { Update Summary | Mark Qualified | Enrich Stub | Seed Followup } → Done`

### Route by action (switch) — 4 saídas, VERBATIM (`$json.action` equals, caseSensitive, strict)
| saída | rightValue (action) | nó destino |
|---|---|---|
| 0 | `update_summary` | Update Summary |
| 1 | `mark_qualified` | Mark Qualified |
| 2 | `enrich` | Enrich Stub |
| 3 | `seed_followup` | Seed Followup |

→ **`set_fact` NÃO está no Switch.** Sem fallback/extra output.

### Actions vivas — query por action, VERBATIM

**Update Summary** (action `update_summary`):
```sql
INSERT INTO public.conversation_summaries (contact_id, summary, updated_at) VALUES ($1::uuid, $2, now()) ON CONFLICT (contact_id) DO UPDATE SET summary = EXCLUDED.summary, updated_at = now();
```
queryReplacement: `={{ [ $('On DB Tool Call').first().json.contact_id, $('On DB Tool Call').first().json.summary ] }}`

**Mark Qualified** (action `mark_qualified`):
```sql
UPDATE public.leads SET qualification_score = COALESCE(NULLIF($2,'')::int, qualification_score), status = 'qualified', observations = COALESCE(NULLIF($3,''), observations), updated_at = now() WHERE contact_id = $1::uuid;
```
queryReplacement: `={{ [ $('On DB Tool Call').first().json.contact_id, $('On DB Tool Call').first().json.score, $('On DB Tool Call').first().json.observations ] }}`

**Enrich Stub** (action `enrich`):
```sql
INSERT INTO public.enriquecimento (contact_id, sources_attempted, last_run_at) VALUES ($1::uuid, jsonb_build_object('query', $2::text, 'pending', true), now()) ON CONFLICT (contact_id) DO UPDATE SET sources_attempted = jsonb_build_object('query', $2::text, 'pending', true), last_run_at = now();
```
queryReplacement: `={{ [ $('On DB Tool Call').first().json.contact_id, $('On DB Tool Call').first().json.value ] }}`

**Seed Followup** (action `seed_followup`):
```sql
INSERT INTO public.follow_ups (lead_id, conversation_id, tipo, due_at, status, template_key) SELECT l.id, l.conversation_id, 'd1', now() + COALESCE((SELECT (value->>'d1')::int FROM public.settings WHERE key='followup_cadence'), 86400) * interval '1 second', 'scheduled', 'followup_d1' FROM public.leads l WHERE l.contact_id = $1::uuid AND NOT EXISTS (SELECT 1 FROM public.follow_ups f WHERE f.conversation_id = l.conversation_id AND f.tipo IN ('d1','d3','d7','monthly') AND f.status = 'scheduled') ORDER BY l.created_at DESC LIMIT 1;
```
queryReplacement: `={{ [ $('On DB Tool Call').first().json.contact_id ] }}`
→ Cria follow_up D+1 (cadência de `settings.followup_cadence.d1`, default 86400s) só se não houver follow_up `scheduled` ativo (idempotente via NOT EXISTS).

**Done** (set): `{ ok: true, action: <On DB Tool Call.action> }`.

### Mapa action → tool do Agent (cross-check)
| action (Switch) | tool do Agent que envia | descrição do tool |
|---|---|---|
| `update_summary` | `update_summary` | "Atualiza o resumo evolutivo… a cada ~8 turnos" |
| `mark_qualified` | `mark_qualified` | "Marca lead como qualificado… score 0-100 + observações" |
| `enrich` | `enrich_async` | "Registra lead p/ enriquecimento (fire-and-forget)… `value`=nome/@instagram" |
| `seed_followup` | `schedule_followup` | "Inicia cadência D+1/D+3/D+7/mensal… cria follow_up D+1" |
| *(set_fact)* | **— nenhum —** | (removido; escrita de facts é do extrator determinístico) |

### queryReplacement — todos array-form ✓
Os 4 nós usam `={{ [ ... ] }}` (array → `$1,$2,$3`). Sem risco do gotcha "vírgula vira split". `Enrich Stub` usa `$2` 2× na mesma query (`jsonb_build_object('query', $2…)` em INSERT e no DO UPDATE) — n8n reusa o bind, OK.

### Origem dos inputs (rastreio)
Todas as 4 queries leem `$('On DB Tool Call').first().json.*` (input do trigger), não `$json` do Switch — correto, porque o Switch só roteia (não transforma). Sem nós mortos.

**Verificação atendida:** Switch + cada query capturados verbatim; `set_fact` **removido** do Switch (vivo); `mark_qualified` e `update_summary` **ainda existem** (o doc os "quer aposentar" mas seguem vivos e com tool no Agent); `seed_followup` é action viva nova não documentada; queryReplacement array-form OK.

---

## 4. Divergências vs doc (consolidado)

| # | Workflow | Divergência | Evidência | Gravidade |
|---|---|---|---|---|
| D1 | Request_Handoff | `.description` diz "mapeia outcome→**owner_flow**". **owner_flow está MORTO** na lógica — única ocorrência é a própria string de description. Código real escreve `current_team_id`+`leads.status` (team-based). | grep `owner_flow` = 1 match → path `.description`; Build Plan/SQL sem qualquer ref. | Cosmética (doc). Corrigir description. |
| D2 | Tool_DB | `.description` lista `**set_fact**` como action. **NÃO existe no Switch vivo** (4 rotas: update_summary/mark_qualified/enrich/seed_followup). Confirma "Tool_DB sem o set_fact morto". | Switch rules verbatim; grep `set_fact`=1 match → `.description`. Agent sem tool set_fact. | Cosmética (doc) + confirma remoção real. |
| D3 | Tool_DB | `.description` **omite** o action `**seed_followup**` (vivo, com tool `schedule_followup` no Agent). | Switch saída 3 = `seed_followup`; nó `Seed Followup`. | Cosmética (doc desatualizada p/ menos). |
| D4 | Tool_DB | Doc "quer aposentar" `mark_qualified` e `update_summary` — **ambos seguem VIVOS** no Switch e expostos como tools do Agent. Aposentadoria NÃO aconteceu. | Switch saídas 0,1; tools `update_summary`/`mark_qualified`. | Informativa (estado ≠ intenção do doc). |
| D5 | Tool_DB | Trigger declara campos `key`/`confidence`/`lead_id`/`conversation_id` (legado set_fact) que **nenhuma query viva consome**. | `On DB Tool Call` inputs vs 4 queryReplacements. | Baixa (campos órfãos no trigger). |
| D6 | Chatwoot_Sync | Description **coerente** — sem divergência. | — | — |

**Pontos confirmados SEM divergência (sanidade):**
- Chatwoot_Sync = padrão labels GET+merge+POST (não sobrescreve) + PATCH custom_attributes ✓; único caminho de escrita Chatwoot ✓.
- Handoff: `unqualified`→team 9 + `leads.status='unqualified'` ✓; demais→team 7; sem `team_id:0` ✓; nota privada pro Marco ✓; log de evento ✓.
- Todos os `queryReplacement` (Handoff + Tool_DB) em array-form ✓ (gotcha vírgula evitado).
- Disciplina uuid (interno) vs chatwoot_conversation_id (text) respeitada em todos os callers ✓.
- `set_fact` morto tanto no Tool_DB (Switch) quanto no Agent (sem tool) ✓ — escrita de `lead_facts` é 100% do extrator determinístico.

---

## 5. Observações de fiação cross-workflow (estado compartilhado)
- **Handoff escreve `conversations.current_team_id`** (+ `leads.status`) → é o estado que o gate de IA lê fresco por mensagem. Handoff é o produtor; Inbound/gate é o consumidor.
- **Calendar_Booker escreve team via Chatwoot_Sync:** booking → `Apply Label + Team` move pra `team_acompanhamento_id` (default **8**) + label `agendado`; cancelamento → `Cancel Remove Label` volta pra **team 6** (Mariana) + remove `agendado`. (Calendar move team → Followup gateia.)
- **Inbound_Chatwoot → Chatwoot_Sync:** `Apply Opt-out Label` (label `opt_out`) e `Mirror Profile to Chatwoot` (espelha `lead_facts`/profile como custom_attributes pro Marco).
- Todos escrevem Chatwoot **exclusivamente via Chatwoot_Sync** — princípio "fonte única de escrita" honrado.
