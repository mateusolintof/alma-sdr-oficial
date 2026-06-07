# Flowtrace — MARIANA_Tool_DB (`OXuKcweyFmoKLN6v`)

Auditoria de **coerência de fluxo** (origem → escrita), não inventário. Lente: cada parâmetro
rastreado do tool (no `MARIANA_Agent`) até a query final. Estado lido ao vivo do n8n REST +
schema real do Supabase em 2026-06-06.

---

## 1. Propósito + ações vivas

**Propósito (2 linhas):** dispatcher de persistência chamado pelo agente como sub-workflow. Um
`executeWorkflowTrigger` recebe um envelope com `action` + payload, um `Switch` roteia por `action`,
e cada ramo executa **exatamente 1 query Postgres** (supabase). Retorna `{ok:true, action}` ao agente.

**Topologia:** `On DB Tool Call` → `Route by action` (4 saídas) → {`Update Summary` | `Mark Qualified`
| `Enrich Stub` | `Seed Followup`} → `Done`. Fiação 1:1 verificada — out0→Update, out1→Qualified,
out2→Enrich, out3→Seed. **Sem ramo errado.**

| Switch (rightValue) | Nó | Query (resumo) | Tabela.coluna escritas |
|---|---|---|---|
| `update_summary` | Update Summary | `INSERT … conversation_summaries (contact_id, summary, updated_at) … ON CONFLICT (contact_id) DO UPDATE` | `conversation_summaries.summary` (upsert por contato) |
| `mark_qualified` | Mark Qualified | `UPDATE leads SET qualification_score=COALESCE(NULLIF($2,'')::int,…), status='qualified', observations=COALESCE(NULLIF($3,''),…) WHERE contact_id=$1` | `leads.qualification_score / status / observations` |
| `enrich` | Enrich Stub | `INSERT … enriquecimento (contact_id, sources_attempted, last_run_at) VALUES ($1, jsonb_build_object('query',$2,'pending',true), now()) ON CONFLICT (contact_id) DO UPDATE` | `enriquecimento.sources_attempted (jsonb)` + `last_run_at` |
| `seed_followup` | Seed Followup | `INSERT … follow_ups (lead_id, conversation_id, tipo, due_at, status, template_key) SELECT l.id, l.conversation_id, 'd1', now()+cadence, 'scheduled', 'followup_d1' FROM leads l WHERE l.contact_id=$1 AND NOT EXISTS(…dup guard…) ORDER BY l.created_at DESC LIMIT 1` | `follow_ups` (1 linha D+1, idempotente) |

---

## 2. Mapa tool → action → params → query (origem→escrita, com status de cada param)

Os 4 tools no `MARIANA_Agent` (`0DrLHqMpX4m9dsbH`) apontam todos para `workflowId=OXuKcweyFmoKLN6v`.
Todos derivam `contact_id` de `$('On Agent Call').first().json.contact_id`. **Confirmado que `contact_id`
é o uuid interno de `contacts.id`** — o próprio `Load Lead Facts + Summary` do Agent usa
`contacts WHERE id=$1::uuid` com esse mesmo campo, e todas as 4 queries do Tool_DB castam `$1::uuid`.
Coerência de tipo de id: **OK em toda a cadeia.**

### tool `update_summary` → action `update_summary` → nó **Update Summary**
| param enviado | origem | bind | usado? |
|---|---|---|---|
| `action="update_summary"` | hardcoded | (Switch) | ✓ casa rightValue |
| `contact_id` | `On Agent Call.contact_id` (uuid) | `$1::uuid` | ✓ |
| `summary` | `$fromAI('summary',…)` | `$2` | ✓ |

`queryReplacement = [contact_id, summary]` → 2 binds para `$1,$2`. **Alinhado.** `ON CONFLICT (contact_id)`
válido — PK de `conversation_summaries` é `contact_id`. **COERENTE.**

### tool `mark_qualified` → action `mark_qualified` → nó **Mark Qualified**
| param enviado | origem | bind | usado? |
|---|---|---|---|
| `action="mark_qualified"` | hardcoded | (Switch) | ✓ |
| `contact_id` | `On Agent Call.contact_id` (uuid) | `$1::uuid` | ✓ |
| `score` | `$fromAI('score',…,'string')` | `$2` (→ `NULLIF($2,'')::int`) | ✓ |
| `observations` | `$fromAI('observations',…)` | `$3` (→ `NULLIF($3,'')`) | ✓ |

`queryReplacement = [contact_id, score, observations]` → 3 binds para `$1,$2,$3`. **Alinhado.**
`status='qualified'` ∈ check constraint de `leads.status` ✓; `qualification_score` tem check 0–100 ✓.
Escreve nas colunas certas. **COERENTE** (com 1 fragilidade menor — ver §3.3).

### tool `schedule_followup` → action **`seed_followup`** → nó **Seed Followup**
| param enviado | origem | bind | usado? |
|---|---|---|---|
| `action="seed_followup"` | hardcoded | (Switch) | ✓ casa rightValue `seed_followup` |
| `contact_id` | `On Agent Call.contact_id` (uuid) | `$1::uuid` | ✓ |

`queryReplacement = [contact_id]` → 1 bind para `$1`. **Alinhado.** Nome do tool (`schedule_followup`)
≠ action (`seed_followup`), mas a action string casa o Switch — **sem quebra**. `tipo='d1'` e
`status='scheduled'` ∈ checks de `follow_ups` ✓; `lead_id`/`conversation_id` vêm de `l.id`/`l.conversation_id`
(FKs corretas, não do payload); cadência lida de `settings.followup_cadence` (`{"d1":86400,…}` → `value->>'d1'`
funciona) ✓; dedup `NOT EXISTS` correto. **A AÇÃO MAIS COERENTE DO WF.**

### tool `enrich_async` → action **`enrich`** → nó **Enrich Stub**
| param enviado | origem | bind | usado? |
|---|---|---|---|
| `action="enrich"` | hardcoded | (Switch) | ✓ casa rightValue `enrich` |
| `contact_id` | `On Agent Call.contact_id` (uuid) | `$1::uuid` | ✓ |
| `value` | `$fromAI('value',…)` (@ig / nome) | `$2::text` (×2) | ✓ |

`queryReplacement = [contact_id, value]` → 2 binds; `$2` referenciado 2× na query (no INSERT e no
DO UPDATE) — n8n reusa o mesmo placeholder, **OK**. `ON CONFLICT (contact_id)` válido (PK). Grava em
`enriquecimento`. **Funciona, mas é stub com smell semântico — ver §3.2.**

---

## 3. Incoerências priorizadas (com evidência)

### 3.1 — [MÉDIA / "olhou nó-a-nó"] Trigger declara 4 inputs órfãos que NENHUMA query lê e NENHUM tool envia
Evidência (trigger `On DB Tool Call` declara 10): `action, contact_id, lead_id, conversation_id, key,
value, confidence, summary, score, observations`.
Campos efetivamente consumidos por algum `queryReplacement` (varredura exata de
`$('On DB Tool Call').first().json.<campo>`): **`action, contact_id, observations, score, summary, value`**.
→ **Órfãos: `lead_id`, `conversation_id`, `key`, `confidence`** — declarados no schema do trigger, nunca
lidos por query alguma, e nenhum dos 4 tools os mapeia (sentKeys confirmam).
**Diagnóstico:** `key`/`value`/`confidence` é a *assinatura do `lead_facts`* (extrator determinístico
key-value). Alguém modelou o trigger como se este WF fosse persistir facts individuais, depois trocou
o escopo para summary/qualified/enrich/seed **e deixou os campos legados no contrato**. `lead_id` idem —
o follow-up resolve o lead_id por subquery (`l.id`), não pelo payload, então o campo do trigger é morto.
Sintoma clássico de "construiu olhando o nó, não o fluxo". Inofensivo em runtime (campos vazios ignorados),
mas é ruído de contrato que engana quem lê.

### 3.2 — [MÉDIA] Enrich Stub grava o flag de pendência DENTRO de `sources_attempted` (jsonb), ignorando a coluna `status` dedicada
Evidência: a tabela `enriquecimento` tem colunas próprias **`status text`, `claimed_at`, `done_at`,
`dossier`, `dossier_text`** desenhadas para um pipeline de enriquecimento. O stub escreve
`sources_attempted = jsonb_build_object('query', $2, 'pending', true)` e **não toca `status`**.
→ Um job consumidor que filtrasse `WHERE status='pending'` (o caminho natural, dado o schema) **não
acharia nada** — teria que saber olhar `sources_attempted->>'pending'='true'`. Além disso `sources_attempted`
semanticamente significa "fontes já tentadas", e está sendo usado como "fila de pedido" — desvio de
propósito da coluna. É stub (assumido), mas se algo ler isso achando que é o contrato de enriquecimento,
quebra silenciosamente. Como `enrich` vai SAIR no redesenho, é dano contido — registrar e não construir em cima.

### 3.3 — [BAIXA] `mark_qualified`: `score` chega como string livre do LLM; cast `::int` pode estourar
Evidência: tool mapeia `score` via `$fromAI('score','score de qualificacao 0-100','string')`; query faz
`COALESCE(NULLIF($2,'')::int, qualification_score)`. `NULLIF` cobre string vazia (vira `qualification_score`
atual), mas um valor não-numérico que o LLM eventualmente emita (ex.: `"alto"`, `"85/100"`) faz
`::int` lançar e **a query inteira falha** (e, sem `onError`/`continueOnFail` no nó, a tool retorna erro
ao agente). Robustez, não quebra estrutural. Mitigação trivial: `regexp_replace`/validação ou pedir int no $fromAI.

### 3.4 — [BAIXA] Switch sem `fallbackOutput` — action desconhecida some sem rastro
Evidência: `Route by action.options = {}`, `fallbackOutput = null`. Se algum dia uma `action` não-mapeada
chegar, o item é **descartado silenciosamente** (sem erro, sem escrita, sem log). Hoje **não é alcançável**
(os 4 tools hardcodam actions válidas), mas é um buraco de observabilidade — qualquer drift de nome
(ex.: tool nova mapeando `seed_followups`) vira no-op invisível. Dado o eixo "observabilidade" do dono,
vale um ramo fallback → Error Logger no futuro contrato.

### Não-achados (verificados e OK — para você calibrar o estrago)
- **Binds:** todos os 4 `queryReplacement` estão **em forma de array** `={{ [ … ] }}` → o gotcha da
  vírgula (texto livre desalinhando `split(',')`) **NÃO ocorre aqui**. `summary`/`observations`/`value`
  com vírgula passam corretos como elemento único do array. ✓
- **Ordem/posição dos binds:** todas as posições `$1..$n` batem com a ordem do array em todas as ações. ✓
- **Tipo de id:** `contact_id` uuid usado consistentemente (`::uuid`) e é o id certo (contacts.id) — nunca
  confundido com `conversation_id`/`chatwoot_conversation_id`. Seed/Qualified usam `WHERE contact_id`
  e resolvem `lead_id`/`conversation_id` por join no `leads` (correto). ✓
- **Pré-condição de linha:** o Inbound (`Upsert Contact + Conv`, `LscWE6oIDXmHEByT`) cria a linha em
  `leads` antes do agente rodar → `UPDATE leads WHERE contact_id` (Qualified) e `SELECT FROM leads`
  (Seed) acham a linha; não viram no-op por ausência. ✓
- **Credenciais:** os 4 nós Postgres têm a credencial `supabase` anexada (não há write-sem-cred virando
  no-op silencioso). ✓
- **ON CONFLICT:** alvos `conversation_summaries` e `enriquecimento` têm PK em `contact_id` → upserts
  válidos. ✓

---

## 4. Veredito

| Ação | Veredito | Onde |
|---|---|---|
| **update_summary** | **COERENTE** | Tabela/coluna/PK/binds/id corretos. Nada a corrigir. |
| **seed_followup** | **COERENTE (melhor do WF)** | Binds, checks, cadência, dedup, FKs por join — tudo certo. |
| **mark_qualified** | **COERENTE** com fragilidade menor | Escrita certa; só o cast `::int` de string-livre do LLM (§3.3). |
| **enrich** | **FUNCIONA mas BAGUNÇADO (stub)** | Escreve `pending` no jsonb errado em vez da coluna `status` (§3.2). |
| **GERAL** | **COERENTE, levemente bagunçado nas bordas — NÃO quebrado** | Núcleo do dispatcher (roteamento, binds em array, ids, upserts, pré-condições) está sólido. A bagunça é **de contrato**, não de runtime: 4 campos órfãos do trigger (§3.1, resíduo do design de `lead_facts`), o stub de enrich semântico-torto (§3.2), e dois buracos de robustez/observabilidade (§3.3, §3.4). |

**Leitura para o dono:** a hipótese "IA construiu olhando nó-a-nó" **se confirma parcialmente, mas o
estrago é cosmético/contratual, não funcional**. As queries que importam (summary, qualified, seed)
acertam tabela, coluna, id e ordem de bind, e respeitam constraints reais do banco. O dedo-no-olho da
construção apressada aparece no **contrato do trigger** (10 campos declarados, 6 usados — `key`/`confidence`/
`lead_id`/`conversation_id` são fósseis de um modelo key-value que nunca foi implementado aqui) e no
**stub de enrich** (ignora as colunas que o próprio schema oferece). Como no redesenho `update_summary`/
`mark_qualified`/`enrich` saem e só `seed_followup` sobrevive — e `seed_followup` é justamente a ação
**impecável** — o custo de "deixar como está até migrar" é baixo. Prioridade real de limpeza, se for tocar
antes da migração: §3.1 (podar o contrato do trigger) e §3.4 (fallback observável).

---

## 5. Caminho
`/Users/mateusolintof/Projetos/Convert/Produção/Alma-SDR-Mariana/docs/_audit-estado-2026-06-05/flowtrace-tool-db.md`
