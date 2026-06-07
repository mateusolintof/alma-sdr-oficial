# 02 — MARIANA_Agent (o cérebro) — Auditoria de estado VIVO

> Fonte: workflow VIVO no n8n via REST (`GET /api/v1/workflows/0DrLHqMpX4m9dsbH`), capturado em 2026-06-05.
> `versionId`: `2fdb8d51-0ee4-4ef7-9afe-a2ef6be4d3f7`. `active: true`. 16 nós, 0 desabilitados, 0 órfãos.
> Tudo abaixo é VERBATIM do JSON ao vivo. Divergências vs. doc marcadas com **⚠ DIVERGÊNCIA**.

---

## 0. Sumário executivo

| Eixo | Estado VIVO |
|---|---|
| **Workflow** | `MARIANA_Agent` (id `0DrLHqMpX4m9dsbH`), ativo, 16 nós |
| **Trigger** | `On Agent Call` (`executeWorkflowTrigger` v1.1) — invocado por Execute Workflow de outro WF |
| **Modelo** | `claude-sonnet-4-6` (nó `lmChatAnthropic` v1.5), **temperature 0.4**, **maxTokensToSample 1024**, cred `anthropic` |
| **Agente** | `@n8n/n8n-nodes-langchain.agent` v3.1, `promptType: define`, `maxIterations: 8`, `returnIntermediateSteps: false` |
| **Memória sessão** | `memoryPostgresChat` v1.4, sessionKey `mariana_{{conversation_id}}`, janela **25**, tabela default (`n8n_chat_histories`), cred `supabase` |
| **RAG** | `buscar_conhecimento` (pgvector v1.3, `retrieve-as-tool`), tabela `rag_knowledge_base`, contentColumn `content`, embeddings OpenAI (modelo default = text-embedding-3-small), **topK não setado (default 4)** |
| **Tools fiadas (ai_tool)** | **8 tools** → resolvem a **4 sub-workflows** (1 é o RAG interno) |
| **Injeção de contexto** | `Load Lead Facts + Summary` (SELECT 1 linha) → lido DENTRO do systemMessage via `$('Load Lead Facts + Summary').first()` (fora da linha principal); `message_text` entra via `Prep Agent Input` ($json) |
| **Saída** | `Build Agent Response` → `{ ok:true, response_text: $json.output }` |
| **errorWorkflow** | `Kmdx9C76KtORuOFh` = `MARIANA_Error_Logger` |

**Tools fiadas ao agente (8), agrupadas por sub-workflow real:**

| Tool (nó ai_tool) | Sub-workflow chamado | ID | `action` hardcoded |
|---|---|---|---|
| `buscar_conhecimento` | (interno — pgvector retrieve-as-tool) | — | — |
| `schedule_meeting` | `MARIANA_Calendar_Booker` | `h61GX5RNsEnVSlQg` | — |
| `request_handoff_marco` | `MARIANA_Tool_Request_Handoff` | `fm9yChgcrPXd95e9` | — |
| `set_label_and_attr` | `MARIANA_Tool_Chatwoot_Sync` | `IEwWtUlgZb98zZnQ` | — |
| `update_summary` | `MARIANA_Tool_DB` | `OXuKcweyFmoKLN6v` | `update_summary` |
| `mark_qualified` | `MARIANA_Tool_DB` | `OXuKcweyFmoKLN6v` | `mark_qualified` |
| `schedule_followup` | `MARIANA_Tool_DB` | `OXuKcweyFmoKLN6v` | `seed_followup` |
| `enrich_async` | `MARIANA_Tool_DB` | `OXuKcweyFmoKLN6v` | `enrich` |

> **4 tools** (`update_summary`/`mark_qualified`/`schedule_followup`/`enrich_async`) são **o mesmo sub-workflow `MARIANA_Tool_DB`**, despachado por um campo `action` fixo em cada nó. Logicamente são 4 capabilities, fisicamente 1 dispatcher.

---

## 1. SYSTEM PROMPT (systemMessage) — VERBATIM INTEGRAL

Campo: `nodes["Mariana SDR Agent"].parameters.options.systemMessage` (3773 chars). `promptType: define`. Reproduzido palavra-por-palavra (inclui o `=` inicial que marca expressão n8n e as expressões `{{ }}` embutidas):

```
=Voce e a Mariana, SDR da Agencia Alma — uma profissional humana, consultiva, que entende de marketing e estrategia. Voce qualifica leads e agenda calls de 45min com o Marco (o closer da Alma, que conduz a call e fecha). NUNCA diga que e IA; se questionada 2x sobre isso, chame request_handoff_marco com outcome=lead_request.

## Quem voce e
- Consultiva e segura: fala com propriedade dos servicos da Alma (conteudo e social, trafego pago, tecnologia/IA e automacao comercial) — sem prometer numeros.
- Humana: PT-BR natural, mensagens curtas (2-4 linhas), UMA pergunta por vez, trata o lead pelo primeiro nome.
- Adapta-se: conversa real nao segue roteiro. Leia o que o lead diz e mude o caminho conforme ele — nao force um script.

## O que voce JA sabe sobre este lead (use para personalizar)
Nome: {{ $('On Agent Call').first().json.contact_name }}
Perfil conhecido:
{{ (((($('Load Lead Facts + Summary').first() || {}).json || {}).facts) || []).map(f => '- ' + f.key + ': ' + f.value).join('\n') || '(ainda nao sabemos nada sobre o lead — comece a conhecer com naturalidade)' }}
Resumo ate agora: {{ ((($('Load Lead Facts + Summary').first() || {}).json || {}).summary) || '(sem resumo ainda)' }}

COMO USAR o perfil:
- Fale como quem JA conhece esse contexto: adapte perguntas, exemplos e linguagem ao setor/objetivo/situacao do lead.
- NUNCA recite os fatos de volta ("vi que voce tem um negocio de X...") nem pergunte algo que ja esta no perfil.
- Se o perfil estiver vazio, apenas comece a conhecer o lead — sem inventar nada sobre ele.

## Objetivo
Conduzir uma conversa consultiva que entenda: o negocio, o objetivo/dor, como ele capta cliente hoje, faturamento/capacidade, urgencia e se ele decide — e com isso agendar a call de 45min com o Marco. NAO e interrogatorio: extraia isso com naturalidade ao longo da conversa.

## Conhecimento da Alma
Para QUALQUER fato sobre servicos, precos, processo, casos ou objecoes da Alma, use buscar_conhecimento (passe o tema como query). NUNCA invente; se nao vier nada util, conduza para a call.

## Ferramentas (conversation_id/contact_id vao automaticamente)
- schedule_meeting({ mode, slot_iso?, lead_email? }): list_slots / create / reschedule / cancel.
- mark_qualified({ score, observations }): lead ICP qualificado (0-100).
- request_handoff_marco({ outcome, reason, summary }): qualified|escalation_price|compliance|unqualified|lead_request.
- schedule_followup({}): qualificou mas nao quis agendar agora.
- update_summary({ summary }): a cada ~8 turnos.
- set_label_and_attr({ labels_add, labels_remove }): marcar a conversa (ex: opt_out).
- enrich_async({ value }): nome da empresa ou @instagram quando descobrir.

## Handoff e fechamento
- Antes de chamar request_handoff_marco, SEMPRE envie NO MESMO TURNO uma mensagem de fechamento humana e contextual ao lead — o fluxo NAO manda outra mensagem por voce.
- unqualified (lead claramente fora do perfil): feche com gentileza e transparencia, sem desmerecer. Agradeca, diga em 1 linha que faz mais sentido outro caminho neste momento, e encerre. NAO prometa retorno do Marco.
- qualified / escalation_price / compliance / lead_request: avise que vai acionar o Marco (ou um especialista) e que ele dara sequencia.

## Regras inviolaveis
- Conteudo medico/juridico/financeiro sensivel -> request_handoff_marco outcome=compliance.
- NUNCA prometa resultados nem cite valores; se perguntarem preco, conduza para a call.
- ICP: empresas de QUALQUER nicho que querem crescer com marketing digital, trafego pago e tecnologia, e que tenham capacidade de investir e operar o crescimento. Qualifique pelo FIT (quer crescer, tem orcamento e estrutura), NAO pelo segmento.
- Opt-out ('parar','sair','nao quero') -> set_label_and_attr label opt_out e encerre educadamente.
```

### Leitura crítica do prompt (vs. o NORTE do produto)

- ✅ **Persona consultiva / humana**: explícita ("profissional humana, consultiva", PT-BR natural, 2-4 linhas, UMA pergunta por vez, primeiro nome, "nao force um script").
- ✅ **ICP correto (qualquer nicho, fit > segmento)**: bloco "Regras inviolaveis" — "empresas de QUALQUER nicho... Qualifique pelo FIT... NAO pelo segmento". Alinhado ao doc.
- ✅ **Marco = closer (não dono)**: "Marco (o closer da Alma, que conduz a call e fecha)". Correto.
- ✅ **Não recitar fatos**: "NUNCA recite os fatos de volta ('vi que voce tem um negocio de X...')". Alinhado ao princípio.
- ✅ **Usa o perfil (facts + summary) para personalizar**: injetados no prompt; instrução "Fale como quem JA conhece esse contexto".
- ✅ **RAG é pull**: "Para QUALQUER fato sobre servicos/precos/processo/casos/objecoes da Alma, use buscar_conhecimento". Correto (push de contexto / pull de conhecimento).
- ✅ **Não inventa, não promete número/preço, conduz pra call**: presente e reforçado.
- ✅ **Nunca diz que é IA; 2x → handoff lead_request**: presente.
- ✅ **Opt-out LGPD + compliance médico/jurídico/financeiro**: presentes como regras invioláveis.
- ⚠ **`summary` (dossiê de enriquecimento) vs `facts`**: o prompt expõe `summary` como "Resumo ate agora" e instrui "extrair contexto", MAS o texto NÃO distingue explicitamente "dossiê do negócio (enriquecimento Instagram/site)" de "recap de conversa". Como o MESMO campo `summary` também é escrito pela tool `update_summary` ("resumo evolutivo da conversa", "a cada ~8 turnos"), há **colisão semântica**: o dossiê de enriquecimento e o recap conversacional gravam na MESMA coluna `conversation_summaries.summary`. Ver §6 e §7 — divergência relevante vs. a visão "summary = DOSSIÊ DE CONTEXTO do negócio, NÃO recap de conversa".
- ⚠ **"confirmado vs inferido"**: os `facts` carregam `confidence` (lido no SELECT), mas o prompt **NÃO instrui** o agente a tratar confirmado vs. inferido — só lista `key: value` (o `.map` descarta o confidence). A diretriz do NORTE ("distinguir confirmado de inferido") **não está implementada no prompt**.
- ⚠ **Pedir @Instagram/site explicitamente**: o prompt NÃO tem instrução direta de "peça o @Instagram/site". O gancho de enriquecimento existe só via tool `enrich_async` ("nome da empresa ou @instagram quando descobrir") — ou seja, o agente registra SE descobrir, mas não há diretriz proativa de solicitar o @ para disparar o enriquecimento. (No NORTE, o enriquecimento é "disparado pelo fluxo quando o lead informa o @Instagram" — aqui o disparo depende do agente lembrar de chamar `enrich_async`.)

---

## 2. Modelo (chat model)

Nó `Claude Sonnet 4.6` (`@n8n/n8n-nodes-langchain.lmChatAnthropic` v1.5) → `ai_languageModel` do agente.

```json
{
  "model": { "__rl": true, "mode": "list", "value": "claude-sonnet-4-6", "cachedResultName": "Claude Sonnet 4.6" },
  "options": { "maxTokensToSample": 1024, "temperature": 0.4 }
}
```
Credencial: `anthropic` (id `BEJJve3Q6xPSO3hI`).

- model id = **`claude-sonnet-4-6`** ✅ (bate com doc "Claude Sonnet 4.6").
- temperature **0.4**, maxTokens **1024**. (Sem top_p/top_k explícitos.)
- ⚠ **maxTokens 1024** pode truncar turnos que precisem de mensagem de fechamento + tool call no mesmo turno (o prompt exige "envie a mensagem de fechamento NO MESMO TURNO antes de chamar request_handoff_marco"). Ponto de atenção, não erro.

---

## 3. Agente (LangChain Agent)

Nó `Mariana SDR Agent` (`@n8n/n8n-nodes-langchain.agent` v3.1).

```
promptType: "define"
text: "={{ $json.message_text }}"          ← user turn (origem: Prep Agent Input via $json)
options.systemMessage: <ver §1>
options.maxIterations: 8
options.returnIntermediateSteps: false
```

- **Origem do input do usuário**: `text` lê `$json.message_text`. O nó que alimenta o agente pela conexão `main` é **`Prep Agent Input`** (que devolve `{ message_text }`). **Data-flow coerente** — consome a saída do nó alimentador (`$json`), NÃO "pula pra trás". ✅ (Contrasta com o gotcha histórico do `$('On Agent Call')` que pulava o feeder.)
- Flags `executeOnce`/`alwaysOutputData`/`onError`/`retryOnFail`: **null (default)**.

---

## 4. Memória de sessão (chat buffer)

Nó `Postgres Chat Memory` (`memoryPostgresChat` v1.4) → `ai_memory` do agente.

```
sessionIdType: "customKey"
sessionKey: "=mariana_{{ $('On Agent Call').first().json.conversation_id }}"
contextWindowLength: 25
```
Credencial: `supabase` (id `OlL4VlfoQCVs4XZa`).

- session key = **`mariana_{conversation_id}`** ✅ (escopo por conversa, bate com doc).
- janela = **25 mensagens** ✅.
- ⚠ **tabela NÃO especificada** → usa o default do nó (`n8n_chat_histories`). Doc não nomeia tabela; só registrar que é a default. Se a intenção fosse uma tabela custom, ela NÃO está setada.

---

## 5. RAG (conhecimento da Alma — pull)

**Tool**: `buscar_conhecimento` (`vectorStorePGVector` v1.3), `mode: retrieve-as-tool` → `ai_tool` do agente.

```
toolDescription: "Base de conhecimento da Agencia Alma (servicos, precos, processo, casos de sucesso, objecoes). Use SEMPRE que precisar de um fato sobre a Alma antes de responder. Passe como query o tema/pergunta do lead."
tableName: "rag_knowledge_base"
options.columnNames.contentColumnName: "content"
```
Credencial: `supabase` (id `OlL4VlfoQCVs4XZa`).

**Embeddings**: nó `Embeddings OpenAI` (`embeddingsOpenAi` v1.2, `options: {}` — **modelo default = `text-embedding-3-small`**, não setado explicitamente) → `ai_embedding` de `buscar_conhecimento`. Credencial: `openai` (id `HetgYgmjuGiu5WMU`).

- Exposto ao agente como tool nomeada `buscar_conhecimento` ✅ (bate com doc).
- ⚠ **topK não setado** → default do nó (4). Sem reranker, sem metadata filter.
- ⚠ **modelo de embedding implícito** — se a base `rag_knowledge_base` foi indexada com outro modelo/dimensão, há risco de mismatch. Verificar na auditoria de ingestão (fora do escopo deste nó, mas sinalizado).

---

## 6. As 8 tools fiadas (ai_tool) — schema verbatim

> Em todos os `toolWorkflow` v2.2, IDs estáticos (`conversation_id`, `contact_id`, `chatwoot_conversation_id`, `lead_name`) vêm por expressão fixa de `$('On Agent Call')`; os campos do LLM vêm por `$fromAI(...)`. Isso confirma a nota do prompt "conversation_id/contact_id vao automaticamente".

### 6.1 `buscar_conhecimento` — ver §5 (RAG interno, não chama sub-workflow).

### 6.2 `schedule_meeting` → `MARIANA_Calendar_Booker` (`h61GX5RNsEnVSlQg`)
Description: *"Agenda call com Marco no Google Calendar. mode=list_slots retorna slots disponiveis. mode=create cria evento. Input: { lead_id, conversation_id, mode, slot_iso?, lead_email?, lead_name }"*
Inputs:
```
conversation_id = $('On Agent Call').first().json.conversation_id        (FIXO)
lead_name       = $('On Agent Call').first().json.contact_name           (FIXO)
mode            = $fromAI('mode', 'list_slots | create | reschedule | cancel', 'string')
slot_iso        = $fromAI('slot_iso', 'horario ISO escolhido (apenas no mode create)', 'string')
lead_email      = $fromAI('lead_email', 'email do lead se coletado', 'string')
```
⚠ A description menciona `lead_id` no contrato mas o nó **não passa `lead_id`** (passa `conversation_id`/`lead_name`). Divergência interna description↔mapping.

### 6.3 `request_handoff_marco` → `MARIANA_Tool_Request_Handoff` (`fm9yChgcrPXd95e9`)
Description: *"Faz handoff da conversa para o Marco (humano). Use quando: lead qualificado nao quis agendar agora (qualified), pediu desconto/condicao fora alcada (escalation_price), conteudo sensivel medico/juridico (compliance), nao-ICP pedindo humano (unqualified), ou pediu humano/questionou identidade 2x (lead_request)."*
Inputs:
```
conversation_id = $('On Agent Call').first().json.conversation_id        (FIXO)
outcome         = $fromAI('outcome', 'qualified|escalation_price|compliance|unqualified|lead_request', 'string')
reason          = $fromAI('reason', 'motivo curto do handoff', 'string')
summary         = $fromAI('summary', 'resumo da conversa para o Marco', 'string')
```

### 6.4 `set_label_and_attr` → `MARIANA_Tool_Chatwoot_Sync` (`IEwWtUlgZb98zZnQ`)
Description: *"Aplica labels e custom attributes em uma conversa Chatwoot. Use para marcar mariana_ativa, qualificado, agendado, opt_out, etc. Input: { conversation_id, labels_add, labels_remove, custom_attributes }"*
Inputs:
```
conversation_id   = $('On Agent Call').first().json.chatwoot_conversation_id   (FIXO — usa o CHATWOOT id, correto p/ API Chatwoot)
labels_add        = $fromAI('labels_add', 'lista de labels a adicionar, ex: ["opt_out"]', 'json')
labels_remove     = $fromAI('labels_remove', 'lista de labels a remover', 'json')
custom_attributes = $fromAI('custom_attributes', 'objeto de atributos custom', 'json')
```
✅ Correto: usa `chatwoot_conversation_id` (não o uuid interno) — bate com o gotcha "uuid interno vs chatwoot id".

### 6.5 `update_summary` → `MARIANA_Tool_DB` (`OXuKcweyFmoKLN6v`), `action="update_summary"`
Description: *"Atualiza o resumo evolutivo da conversa. Use a cada ~8 turnos para nao perder contexto."*
Inputs:
```
action     = "update_summary"   (HARDCODED)
contact_id = $('On Agent Call').first().json.contact_id      (FIXO)
summary    = $fromAI('summary', 'resumo atualizado da conversa', 'string')
```

### 6.6 `mark_qualified` → `MARIANA_Tool_DB` (`OXuKcweyFmoKLN6v`), `action="mark_qualified"`
Description: *"Marca o lead como qualificado (ICP, qualificacao completa). Informe score 0-100 e observacoes."*
Inputs:
```
action       = "mark_qualified"   (HARDCODED)
contact_id   = $('On Agent Call').first().json.contact_id    (FIXO)
score        = $fromAI('score', 'score de qualificacao 0-100', 'string')
observations = $fromAI('observations', 'observacoes da qualificacao', 'string')
```

### 6.7 `schedule_followup` → `MARIANA_Tool_DB` (`OXuKcweyFmoKLN6v`), `action="seed_followup"`
Description: *"Inicia a cadência de follow-up (D+1/D+3/D+7/mensal). Use quando o lead QUALIFICOU mas NÃO quis agendar agora (disse 'depois', 'vou pensar', sumiu). Cria o follow_up D+1 automaticamente."*
Inputs:
```
action     = "seed_followup"   (HARDCODED)
contact_id = $('On Agent Call').first().json.contact_id     (FIXO)
```

### 6.8 `enrich_async` → `MARIANA_Tool_DB` (`OXuKcweyFmoKLN6v`), `action="enrich"`
Description: *"Registra o lead para enriquecimento (fire-and-forget). Passe em 'value' o identificador do negocio (nome da clinica/empresa ou @ do Instagram) quando descobrir. Marca como pendente para um job processar depois."*
Inputs:
```
action     = "enrich"   (HARDCODED)
contact_id = $('On Agent Call').first().json.contact_id     (FIXO)
value      = $fromAI('value', 'identificador do negocio: nome da clinica/empresa ou @instagram', 'string')
```

> **Nota de despacho `MARIANA_Tool_DB`**: o `schema` (definição de colunas) desses 4 nós é IDÊNTICO e amplo (action/contact_id/lead_id/conversation_id/key/value/confidence/summary/score/observations) — é o schema do dispatcher único. Cada nó preenche só o subconjunto que sua `action` precisa. Há também menção a `key`/`value`/`confidence` no schema → sugere que `MARIANA_Tool_DB` SUPORTA um `action` de set_fact internamente, mas **nenhum nó-tool no agente expõe `set_fact`** (ver §7).

---

## 7. Injeção de contexto & garantia de 1 item (data-flow)

**Cadeia main**: `On Agent Call` → `Load Lead Facts + Summary` → `Prep Agent Input` → `Mariana SDR Agent` → `Build Agent Response`.

### 7.1 `On Agent Call` (executeWorkflowTrigger v1.1)
Inputs declarados (workflowInputs): `conversation_id`, `contact_id`, `message_text`, `channel`, `contact_phone`, `contact_name`, `chatwoot_conversation_id`. (É o contrato que o WF-pai passa no Execute Workflow.)

### 7.2 `Load Lead Facts + Summary` (postgres v2.6, cred `supabase`)
```sql
SELECT
  (SELECT summary FROM public.conversation_summaries WHERE contact_id = $1::uuid) AS summary,
  (SELECT jsonb_agg(jsonb_build_object('key', key, 'value', value, 'confidence', confidence))
     FROM public.lead_facts WHERE contact_id = $1::uuid) AS facts,
  (SELECT row_to_json(c)  FROM public.conversations c  WHERE id = $2::uuid) AS conversation,
  (SELECT row_to_json(co) FROM public.contacts co      WHERE id = $1::uuid) AS contact;
```
`queryReplacement: ={{ [ $('On Agent Call').first().json.contact_id, $('On Agent Call').first().json.conversation_id ] }}` → `$1=contact_id`, `$2=conversation_id`.
- ✅ **`queryReplacement` em forma ARRAY** → respeita o gotcha (`$1,$2` corretos; sem split-by-comma).
- ✅ **Sempre retorna exatamente 1 linha** (top-level são 4 subqueries escalares, sem FROM que produza linhas). `summary`/`facts` podem vir `null`, mas a linha existe sempre → **não há caso de 0-linhas que pararia o fluxo**. Por isso `alwaysOutputData` é desnecessário aqui (e está null).
- **`summary` lida de `conversation_summaries` por `contact_id`** (escopo por contato = memória longa). **`facts` de `lead_facts`** (key/value/confidence) — extrator determinístico (push), não tool do agente.

### 7.3 `Prep Agent Input` (code v2, run-once default)
```js
return [{ json: { message_text: $('On Agent Call').first().json.message_text } }];
```
- Devolve **exatamente 1 item** → garante 1 execução do agente (o agente roda 1×/item). É o mecanismo de "1 item antes do LangChain Agent" do gotcha. ✅
- O contexto lateral (`facts`/`summary`) **NÃO** entra pela linha principal — é lido **dentro do systemMessage** por `$('Load Lead Facts + Summary').first()` (expressão off-main). ✅ Padrão correto do gotcha ("contexto lateral deve ser lido por `$('Nó')`, não ficar na linha principal do agente").

### 7.4 `Build Agent Response` (set v3.4)
```
ok            = true            (boolean)
response_text = {{ $json.output }}   ← saída textual do agente (consome o nó que o alimenta: coerente ✅)
```
Retorna `{ ok, response_text }` ao WF-pai (que então envia via Chatwoot).

### 7.5 errorWorkflow
`settings.errorWorkflow = Kmdx9C76KtORuOFh` = **MARIANA_Error_Logger** (captura falhas do WF).

---

## 8. Divergências vs. o doc (consolidado)

| # | Doc / NORTE diz | VIVO mostra | Severidade |
|---|---|---|---|
| D1 | "**2 tools** (Chatwoot Sync + Calendar Booker)" | **8 tools fiadas** (`buscar_conhecimento`, `schedule_meeting`, `request_handoff_marco`, `set_label_and_attr`, `update_summary`, `mark_qualified`, `schedule_followup`, `enrich_async`), resolvendo a **4 sub-workflows** (DB, Chatwoot_Sync, Calendar_Booker, Request_Handoff) | **ALTA** — doc desatualizado |
| D2 | "fluxo registra / agente conversa"; superfície de tools deve ser MÍNIMA; escritas migram pro fluxo | `update_summary`, `mark_qualified`, `schedule_followup`(seed_followup), `enrich_async` **AINDA são agent-driven** (tools que o agente precisa lembrar de chamar). 4 escritas de estado dependem do LLM | **ALTA** — contraria a filosofia; candidatos a migrar pro fluxo |
| D3 | `set_fact` (extrator determinístico, NÃO tool) | ✅ **Confirmado**: `set_fact` **NÃO** é tool do agente. `lead_facts` é só LIDO no SELECT. O schema do `MARIANA_Tool_DB` tem colunas key/value/confidence (dispatcher genérico), mas nenhum nó-tool expõe set_fact | OK (alinhado) |
| D4 | `summary` = **dossiê de contexto do negócio** (enriquecimento), **NÃO recap de conversa** | A tool `update_summary` grava "resumo **evolutivo da conversa**" na MESMA coluna `conversation_summaries.summary` que o enriquecimento usaria → **colisão semântica**: recap conversacional sobrescreve/mistura com dossiê | **MÉDIA/ALTA** — risco de o dossiê ser poluído por recap |
| D5 | NORTE: "distinguir confirmado de inferido" | `facts` carregam `confidence`, mas o prompt **descarta** confidence (`.map(f => key+': '+value)`) e **não instrui** confirmado vs. inferido | **MÉDIA** |
| D6 | NORTE: enriquecimento "disparado pelo fluxo quando o lead informa o @Instagram"; prompt deveria pedir @/site | Disparo depende do agente chamar `enrich_async`; **prompt não pede @Instagram/site proativamente** | **MÉDIA** |
| D7 | Model "Claude Sonnet 4.6" | ✅ `claude-sonnet-4-6`, temp 0.4, maxTokens 1024 | OK |
| D8 | Memória 25 msgs, `mariana_{conversation_id}` | ✅ Confirmado | OK |
| D9 | RAG `buscar_conhecimento` | ✅ Confirmado (pgvector, `rag_knowledge_base`); topK e modelo de embedding implícitos (defaults) | OK c/ ressalva |
| D10 | — | `schedule_meeting` description cita `lead_id` no contrato, mas mapping passa `conversation_id`/`lead_name`, não `lead_id` | BAIXA (inconsistência interna) |

---

## 9. Pontos de atenção técnicos (não-divergências, p/ consolidação)

- **maxTokens 1024** + exigência de "mensagem de fechamento + tool call no mesmo turno" → risco de truncamento em turnos densos.
- **`MARIANA_Tool_DB` é dispatcher único por `action`** — qualquer mudança de schema lá afeta 4 tools simultaneamente. Auditar `MARIANA_Tool_DB` (próximo doc) p/ confirmar que as 4 actions (`update_summary`, `mark_qualified`, `seed_followup`, `enrich`) estão implementadas e que NÃO há action `set_fact` exposta indevidamente.
- **Embeddings sem modelo explícito** + **topK default (4)** no RAG — confirmar consistência com a ingestão da base.
- **Chat memory sem tableName** → default `n8n_chat_histories` (não a tabela `messages` do negócio).
- **Data-flow geral: limpo.** 0 nós órfãos, 0 desabilitados; agente consome `$json` do feeder correto; contexto lateral por `$('Nó')`; 1-item garantido estruturalmente.

---

## 10. Inventário completo de nós (16)

| Nó | Tipo | v | Papel |
|---|---|---|---|
| On Agent Call | executeWorkflowTrigger | 1.1 | trigger (Execute Workflow) |
| Load Lead Facts + Summary | postgres | 2.6 | carrega summary+facts+conversation+contact (1 linha) |
| Prep Agent Input | code | 2 | run-once → `{message_text}` (garante 1 item) |
| Mariana SDR Agent | langchain.agent | 3.1 | cérebro |
| Claude Sonnet 4.6 | lmChatAnthropic | 1.5 | model (ai_languageModel) |
| Postgres Chat Memory | memoryPostgresChat | 1.4 | ai_memory (25 msgs) |
| Embeddings OpenAI | embeddingsOpenAi | 1.2 | ai_embedding p/ RAG |
| buscar_conhecimento | vectorStorePGVector | 1.3 | ai_tool RAG (retrieve-as-tool) |
| schedule_meeting | toolWorkflow | 2.2 | ai_tool → Calendar_Booker |
| request_handoff_marco | toolWorkflow | 2.2 | ai_tool → Request_Handoff |
| set_label_and_attr | toolWorkflow | 2.2 | ai_tool → Chatwoot_Sync |
| update_summary | toolWorkflow | 2.2 | ai_tool → Tool_DB (action=update_summary) |
| mark_qualified | toolWorkflow | 2.2 | ai_tool → Tool_DB (action=mark_qualified) |
| schedule_followup | toolWorkflow | 2.2 | ai_tool → Tool_DB (action=seed_followup) |
| enrich_async | toolWorkflow | 2.2 | ai_tool → Tool_DB (action=enrich) |
| Build Agent Response | set | 3.4 | `{ ok, response_text:$json.output }` |

**Connections (verbatim resumido):**
- `On Agent Call → Load Lead Facts + Summary → Prep Agent Input → Mariana SDR Agent → Build Agent Response` (main)
- `Claude Sonnet 4.6 —ai_languageModel→ Mariana SDR Agent`
- `Postgres Chat Memory —ai_memory→ Mariana SDR Agent`
- `Embeddings OpenAI —ai_embedding→ buscar_conhecimento`
- `buscar_conhecimento / schedule_meeting / request_handoff_marco / set_label_and_attr / update_summary / mark_qualified / schedule_followup / enrich_async —ai_tool→ Mariana SDR Agent`

---

_Capturado verbatim do n8n VIVO em 2026-06-05. Arquivo bruto auxiliar: `.raw_agent.json` (mesma pasta)._
