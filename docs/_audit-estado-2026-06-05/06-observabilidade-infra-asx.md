# Auditoria 06 — Observabilidade & Infra (Error_Logger, Health_Check, referência ASX)

> **Data:** 2026-06-05 · **Fonte:** sistema VIVO (n8n REST + Supabase Postgres ao vivo), não os `*.sdk.ts`/migrations do repo.
> **Escopo:** `MARIANA_Error_Logger`, `MARIANA_Health_Check`, `referencia-asx`, 2 fixtures de teste, e o padrão ASX de referência.
> **Pergunta crítica respondida:** a função `health_snapshot()` referencia `owner_flow`? → **SIM** (ver §2.4 e §2.6).

---

## TL;DR (resposta direta às perguntas do brief)

1. **`owner_flow` ainda é referenciado?** **SIM.** A função `public.health_snapshot()` (versão VIVA) lê `conversations.owner_flow` na chave `conversations_by_owner_flow`. Além dela, `public.is_lead_novo(text)` também usa `owner_flow = 'ai_active'`. **Dropar a coluna/enum HOJE quebra as duas funções.** Sequência segura de DROP em §2.6.
2. **Cobertura de errorWorkflow:** 10 de 15 workflows apontam para o Error_Logger. Os 5 que NÃO apontam: `MARIANA_Pesquisador`, os 2 fixtures de teste, `referencia-asx` (inativo) e `teste` (inativo). Só **1 gap real em produção**: `MARIANA_Pesquisador` (§1.3).
3. **Health_Check:** cron `*/10`, 8 pings (não 7 — inclui Google Calendar), todos com `neverError:true`, e chama `SELECT public.health_snapshot()`. Grava `events('health_check')`.
4. **referencia-asx:** é a **captura literal do WF07 (Inbound) do ASX** importada como workflow inativo — 54 nós, transport Evolution. Não roda; serve de referência de lógica.

---

## 1. MARIANA_Error_Logger (`Kmdx9C76KtORuOFh`)

**Ativo:** `true` · **errorWorkflow do próprio:** `Kmdx9C76KtORuOFh` (aponta para si mesmo — captura erros do próprio logger).
**Topologia:** 2 nós, linear.

```
On Error (errorTrigger)  ──main──▶  Insert Infra Error (postgres → supabase)
```

### 1.1 Nó `On Error` — `n8n-nodes-base.errorTrigger`
- `parameters: {}` (sem config). Dispara quando QUALQUER workflow que tenha este como `errorWorkflow` falha. O payload do errorTrigger entrega `$json.workflow.*`, `$json.execution.*`.

### 1.2 Nó `Insert Infra Error` — `n8n-nodes-base.postgres` (cred `supabase`, id `OlL4VlfoQCVs4XZa`)
- **operation:** `executeQuery`
- **Query (VERBATIM):**
```sql
INSERT INTO public.events (event_type, payload)
VALUES (
  'infra_error',
  jsonb_build_object(
    'workflow_id', $1,
    'workflow_name', $2,
    'execution_id', $3,
    'execution_url', $4,
    'last_node', $5,
    'error_message', $6,
    'error_name', $7,
    'error_description', $8,
    'mode', $9
  )
);
```
- **queryReplacement (VERBATIM):**
```
={{ [ $json.workflow.id, $json.workflow.name, $json.execution.id, $json.execution.url, $json.execution.lastNodeExecuted, $json.execution.error?.message, $json.execution.error?.name, $json.execution.error?.description, $json.execution.mode ] }}
```

**O que loga (campos no `events.payload` do tipo `infra_error`):** `workflow_id`, `workflow_name`, `execution_id`, `execution_url` (link direto pra execução no n8n), `last_node` (nó que falhou = `lastNodeExecuted`), `error_message`, `error_name`, **`error_description`**, `mode` (manual/trigger/etc).
**Stack trace:** **NÃO** é gravado. (O ASX/WF05 gravava `error_stack` + `retry_of`; aqui o Mariana grava `error_description`/`error_name`/`mode` no lugar — captura mais campos de identificação mas perde o stack.)

**Data-flow (origem dos inputs — checado):** todos os inputs vêm de `$json` do próprio `On Error` (o errorTrigger é o único nó alimentador). Coerente — não há salto `$('...')`. O `queryReplacement` está corretamente em **forma array** `={{ [a,b,c,...] }}` (respeita o gotcha do projeto: vírgula em texto livre não desalinha o bind).

### 1.3 Tabela de cobertura — `settings.errorWorkflow` por workflow (15 workflows na instância)

| Workflow | ID | Ativo | errorWorkflow | Coberto? |
|---|---|---|---|---|
| MARIANA_Agent | `0DrLHqMpX4m9dsbH` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| MARIANA_Calendar_Booker | `h61GX5RNsEnVSlQg` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| MARIANA_Error_Logger | `Kmdx9C76KtORuOFh` | ✅ | `Kmdx9C76KtORuOFh` (self) | ✅ |
| MARIANA_Followup_Scheduler | `FIA7Ft9fTdk8gtjv` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| MARIANA_Health_Check | `Zc10Av1eOdwwUy4I` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| MARIANA_Inbound_Chatwoot | `LscWE6oIDXmHEByT` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| MARIANA_Inbound_Form | `tZnvDD9D3zrgl7Ck` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| MARIANA_Tool_Chatwoot_Sync | `IEwWtUlgZb98zZnQ` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| MARIANA_Tool_DB | `OXuKcweyFmoKLN6v` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| MARIANA_Tool_Request_Handoff | `fm9yChgcrPXd95e9` | ✅ | `Kmdx9C76KtORuOFh` | ✅ |
| **MARIANA_Pesquisador** | `AWIOpghz2rEgg1Y9` | ✅ | **NONE** | ❌ **GAP REAL** |
| MARIANA_TEST_Failing_Workflow | `Idx4OaLOey2gBsvF` | ⬜ inativo | NONE | ❌ (by design, §4) |
| MARIANA_TEST_Trampoline | `6ypgoptVyRGTxjOU` | ⬜ inativo | NONE | ❌ (by design, §4) |
| referencia-asx | `PRBBzfyL1sILMG3O` | ⬜ inativo | NONE | ❌ (import morto, §3) |
| teste | `mF4FKGOgL9S4dc8g` | ⬜ inativo | NONE | ❌ (scratch) |

**Resumo de cobertura:** 10/15 cobertos. Dos 5 descobertos, **4 são esperados** (2 fixtures, 1 import de referência inativo, 1 scratch "teste"). **O único gap de produção é `MARIANA_Pesquisador`** (ativo, sem errorWorkflow) — se ele falhar, o erro não vira `infra_error` no `events` e fica silencioso. **Recomendação:** setar `settings.errorWorkflow = Kmdx9C76KtORuOFh` no `MARIANA_Pesquisador` (alinha com o princípio do dono "sem erros silenciosos").

---

## 2. MARIANA_Health_Check (`Zc10Av1eOdwwUy4I`)

**Ativo:** `true` · **errorWorkflow:** `Kmdx9C76KtORuOFh` (coberto).
**Topologia:** schedule → 8 pings em paralelo → merge (combineByPosition, 8 inputs) → SQL Snapshot → Write Health Event.

```
Every 10 minutes (schedule */10)
   ├─▶ Ping Chatwoot ───────────┐
   ├─▶ Ping Meta Graph ─────────┤
   ├─▶ Ping Supabase ───────────┤
   ├─▶ Ping OpenAI ─────────────┤  (combineByPosition,
   ├─▶ Ping Anthropic ──────────┼── numberInputs:8)
   ├─▶ Ping ElevenLabs ─────────┤        │
   ├─▶ Ping Redis ──────────────┤        ▼
   └─▶ Ping Google Calendar ────┘   Consolidate Pings ─▶ SQL Snapshot ─▶ Write Health Event
```

### 2.1 Trigger — `Every 10 minutes` (`scheduleTrigger`)
- **VERBATIM:** `rule.interval[0] = { field: "cronExpression", expression: "*/10 * * * *" }` → a cada 10 minutos. ✅ confirma o `*/10` esperado.

### 2.2 Os pings — são **8**, não 7 (o brief listou 7; existe também **Google Calendar**)

| # | Nó | Tipo | Como pinga | Credencial |
|---|---|---|---|---|
| 1 | Ping Chatwoot | httpRequest | `GET https://chat.almaconvert.com.br/api/v1/accounts/1` | `chatwoot` (httpHeaderAuth) |
| 2 | Ping Meta Graph | httpRequest | `GET https://graph.facebook.com/v20.0/me` | `meta_admin` (httpBearerAuth) |
| 3 | Ping Supabase | postgres | `SELECT 1 AS ok;` | `supabase` (postgres) |
| 4 | Ping OpenAI | httpRequest | `GET https://api.openai.com/v1/models` | `openai` (predefined `openAiApi`) |
| 5 | Ping Anthropic | httpRequest | `GET https://api.anthropic.com/v1/models` + header `anthropic-version: 2023-06-01` | `anthropic` (predefined `anthropicApi`) |
| 6 | Ping ElevenLabs | httpRequest | `GET https://api.elevenlabs.io/v1/voices` | `elevenlabs` (httpHeaderAuth) |
| 7 | Ping Redis | redis | `operation: info` | `redis` |
| 8 | Ping Google Calendar | httpRequest | `GET https://www.googleapis.com/calendar/v3/calendars/primary` | `google_calendar` (predefined `googleCalendarOAuth2Api`) |

**Padrão comum dos 6 pings HTTP:** `options.timeout = 5000` + `response.fullResponse = true` + **`response.neverError = true`**. O `neverError:true` é deliberado — um serviço fora do ar NÃO derruba o workflow; o status vira dado (statusCode no output) consolidado no snapshot, em vez de virar `infra_error`. (Padrão ASX: health check observa, não falha.)

### 2.3 `Consolidate Pings` — `n8n-nodes-base.merge`
- **VERBATIM:** `mode: "combine"`, `combineBy: "combineByPosition"`, `numberInputs: 8`. Junta os 8 resultados de ping numa linha única (por posição) para o snapshot.

### 2.4 `SQL Snapshot` — `n8n-nodes-base.postgres` (cred `supabase`) — **⚠️ NÓ CRÍTICO p/ owner_flow**
- **operation:** `executeQuery` · **queryReplacement:** `null`
- **Query (VERBATIM):**
```sql
SELECT public.health_snapshot() AS snapshot;
```

**⚠️ O workflow NÃO inlina o SQL** — chama a função armazenada `public.health_snapshot()`. A resposta ao "referencia owner_flow?" depende do **corpo da função no banco**, não do n8n. Função viva extraída via `pg_get_functiondef` (§2.6).

### 2.5 `Write Health Event` — `n8n-nodes-base.postgres` (cred `supabase`)
- **operation:** `executeQuery`
- **Query (VERBATIM):**
```sql
INSERT INTO public.events (event_type, payload) VALUES ('health_check', $1::jsonb);
```
- **queryReplacement (VERBATIM):**
```
={{ [JSON.stringify({ snapshot: $json.snapshot, ts: $now.toISO() })] }}
```
Grava `events('health_check')` com payload `{ snapshot: <retorno de health_snapshot()>, ts: <ISO agora> }`. queryReplacement em forma array ✅ (e `JSON.stringify` com vírgulas é seguro por estar no array — respeita o gotcha).

**Data-flow (checado):** `SQL Snapshot` produz `$json.snapshot`; `Write Health Event` consome `$json.snapshot` do nó imediatamente anterior. Coerente.

### 2.6 ⭐ `health_snapshot()` — DEFINIÇÃO VIVA (extraída do Postgres em 2026-06-05) — **referencia owner_flow: SIM**

> Extraída com `pg_get_functiondef()` direto no banco `gaytbrlojmhqedwrpkml`. **É a versão "reconcile" da migration `007`** (NÃO a versão simples da `012` — confirmado: o snapshot vivo tem `overall_status` e NÃO tem `errors_last_hour`). A `012`, apesar do número maior, foi sobrescrita pela 007 reaplicada depois.

```sql
CREATE OR REPLACE FUNCTION public.health_snapshot()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
  silent_no_reply int; silent_list jsonb;
  stuck_qualifying int; followups_failing int;
  infra_errors_24h int; last_infra_error timestamptz;
  wf_heartbeat jsonb; degraded text[] := ARRAY[]::text[]; vstatus text; result jsonb;
BEGIN
  -- 1. SILÊNCIO: última msg é do lead, >10min sem resposta da IA, em team 6, sem opt-out
  WITH last_msg AS (
    SELECT DISTINCT ON (m.conversation_id) m.conversation_id, m.role, m.created_at
    FROM public.messages m ORDER BY m.conversation_id, m.created_at DESC
  ), stuck AS (
    SELECT c.id, c.chatwoot_conversation_id, lm.created_at AS last_user_at
    FROM last_msg lm
    JOIN public.conversations c ON c.id = lm.conversation_id
    JOIN public.contacts co ON co.id = c.contact_id
    WHERE lm.role = 'user' AND lm.created_at <= now() - interval '10 minutes'
      AND c.current_team_id = 6 AND COALESCE(co.do_not_contact,false) = false
  )
  SELECT count(*), COALESCE(jsonb_agg(jsonb_build_object('conversation_id', id,
           'chatwoot_conversation_id', chatwoot_conversation_id, 'last_user_at', last_user_at)
         ORDER BY last_user_at) FILTER (WHERE id IS NOT NULL), '[]'::jsonb)
    INTO silent_no_reply, silent_list FROM stuck;

  -- 2. TRAVADO qualificando: team 6, journey >2h, turn_count>=12, sem lead qualificado
  SELECT count(*) INTO stuck_qualifying
  FROM public.conversations c
  LEFT JOIN public.leads l ON l.conversation_id = c.id AND l.status = 'qualified'
  WHERE c.current_team_id = 6 AND c.journey_started_at <= now() - interval '2 hours'
    AND COALESCE(c.turn_count,0) >= 12 AND l.id IS NULL;

  -- 3. FOLLOW-UPS falhando
  SELECT count(*) INTO followups_failing FROM public.follow_ups
  WHERE (last_error IS NOT NULL OR COALESCE(attempt_count,0) >= 3)
    AND updated_at >= now() - interval '24 hours';

  -- 4. INFRA errors
  SELECT count(*), max(created_at) INTO infra_errors_24h, last_infra_error
  FROM public.events WHERE event_type='infra_error' AND created_at >= now() - interval '24 hours';

  -- 5. HEARTBEAT de workflows (último sucesso por workflow)
  SELECT COALESCE(jsonb_object_agg(wf, last_at), '{}'::jsonb) INTO wf_heartbeat FROM (
    SELECT payload->>'workflow' AS wf, max(created_at) AS last_at
    FROM public.events WHERE event_type='workflow_success' AND payload ? 'workflow'
    GROUP BY payload->>'workflow'
  ) h;

  IF silent_no_reply > 0 THEN degraded := degraded || ('silent_no_reply:'||silent_no_reply); END IF;
  IF stuck_qualifying > 0 THEN degraded := degraded || ('stuck_qualifying:'||stuck_qualifying); END IF;
  IF followups_failing > 0 THEN degraded := degraded || ('followups_failing:'||followups_failing); END IF;
  vstatus := CASE WHEN array_length(degraded,1) > 0 THEN 'degraded' ELSE 'ok' END;

  result := jsonb_build_object(
    'overall_status', vstatus,
    'degraded_reasons', to_jsonb(degraded),
    'silent_no_reply_count', silent_no_reply,
    'silent_no_reply', silent_list,
    'stuck_qualifying_count', stuck_qualifying,
    'followups_failing_count', followups_failing,
    'infra_errors_24h', infra_errors_24h,
    'last_infra_error_at', last_infra_error,
    'workflow_heartbeat', wf_heartbeat,
    'conversations_by_team', (SELECT jsonb_object_agg(COALESCE(current_team_id::text,'null'), c) FROM (SELECT current_team_id, count(*) c FROM public.conversations GROUP BY current_team_id) s),
    'conversations_by_owner_flow', (SELECT jsonb_object_agg(owner_flow::text, c) FROM (SELECT owner_flow, count(*) c FROM public.conversations GROUP BY owner_flow) s),
    'follow_ups_by_status', (SELECT jsonb_object_agg(status, c) FROM (SELECT status, count(*) c FROM public.follow_ups GROUP BY status) s),
    'upcoming_agendamentos', (SELECT count(*) FROM public.agendamentos WHERE scheduled_at > now() AND scheduled_at < now()+interval '7 days' AND status IN ('agendado','realizado')),
    'messages_last_hour', (SELECT count(*) FROM public.messages WHERE created_at > now()-interval '1 hour'),
    'rag_chunks_count', (SELECT count(*) FROM public.rag_knowledge_base),
    'snapshot_at', now()
  );
  RETURN result;
END;
$function$
```

**➡️ owner_flow: SIM, referenciado.** Linha exata (a única ocorrência dentro da função):
```sql
'conversations_by_owner_flow', (SELECT jsonb_object_agg(owner_flow::text, c)
   FROM (SELECT owner_flow, count(*) c FROM public.conversations GROUP BY owner_flow) s),
```
É uma **métrica de distribuição** (conta conversas agrupadas por `owner_flow`) — herança da época em que `owner_flow` gateava a IA. Como o gate hoje é `current_team_id` (a chave `conversations_by_team` ao lado faz exatamente o papel equivalente), essa chave `conversations_by_owner_flow` é **redundante/legada**, mas ainda executa.

**Estado vivo do `owner_flow` no banco (confirmado por consulta):**
- `conversations.owner_flow` **existe**, tipo enum `owner_flow` (`USER-DEFINED`), `NOT NULL`, default `'ai_active'::owner_flow`.
- É a **única coluna** de todo o schema com o tipo enum `owner_flow`.
- Enum `owner_flow` tem 7 labels: `ai_active`, `human_daytime`, `handoff_marco`, `ai_unqualified`, `opt_out`, `agendado`, `compliance_hold`.
- **Funções que referenciam `owner_flow` (varredura `pg_proc.prosrc` no schema public — lista completa):**
  1. **`health_snapshot()`** — chave `conversations_by_owner_flow` (acima).
  2. **`is_lead_novo(p_chatwoot_conversation_id text)`** — `RETURN (owner_flow = 'ai_active' AND journey_started_at IS NULL)`.
- **Nenhuma view** referencia `owner_flow`. **Nenhum trigger** referencia `owner_flow`.
- `health_snapshot()` **roda OK hoje** (testado: `overall_status = 'ok'`).

**⚠️ IMPACTO PARA O DROP DA COLUNA (responde à decisão aberta do projeto):**
Um `ALTER TABLE conversations DROP COLUMN owner_flow` (e depois `DROP TYPE owner_flow`) **HOJE quebra duas funções** — ambas dão erro em runtime na primeira chamada após o DROP:
- `health_snapshot()` → falha → **TODO ciclo do Health_Check passa a logar `infra_error`** a cada 10 min (e o `SQL Snapshot` derruba o workflow).
- `is_lead_novo()` → falha se ainda for chamada por algum WF (checar Inbound).

**Sequência segura de DROP (pré-requisito antes de qualquer DDL):**
1. Editar `health_snapshot()`: remover a chave `conversations_by_owner_flow` (o `conversations_by_team` já cobre a métrica equivalente).
2. Reescrever/retirar `is_lead_novo()`: trocar a regra `owner_flow='ai_active'` por equivalente em `current_team_id` (ou confirmar que nenhum WF vivo chama mais essa função e dropá-la).
3. Confirmar (já confirmado aqui): zero views/triggers dependentes.
4. Só então `ALTER TABLE ... DROP COLUMN owner_flow` + `DROP TYPE owner_flow`.

> Nota cruzada com o estado do projeto: o CLAUDE.md diz "coluna morta aguarda DROP opcional". Isto está **parcialmente correto** — a coluna não gateia mais nada (gate = team), mas **ainda é lida por 2 funções**, então não é "solta". O DROP exige os passos 1–2 acima primeiro.

---

## 3. referencia-asx (`PRBBzfyL1sILMG3O`) — inativo

**O que é:** a **cópia literal do WF07 (Inbound / cérebro conversacional) do projeto ASX**, importada para a instância do Mariana como workflow **inativo** (`triggerCount: 0`, sem tags). Serve de **referência de lógica** (team/estado/roteamento de agente) — não roda em produção. Transport = **Evolution API** (não Chatwoot), confirmando que é o ASX original.

**54 nós.** Blocos funcionais (mapeiam 1:1 ao §3 do `EXPLORACAO-COMPLETA-ASX.md`):
- **Ingestão/normalização:** `Webhook` (Evolution) → `Extrair Campos` → `Normaliza Payload` → `IF Lead Message` (`!fromMe`).
- **Multimodal:** `Switch Message Type` → ramo áudio (`Extrai Base64 Audio` → `Base64 to Audio File` → `Transcribe Audio` Whisper → `Padroniza Saida Audio`) / ramo imagem (`Preparar Imagem` → `Base64 to Image File` → `Analyze Image` gpt-4o-mini → `Normalize Image Result`) → convergem em `Extract Text`.
- **Batching Redis (debounce):** `Prepare for Redis` → `Redis Push` → `Redis Get` → `IF Last Message` → `Merge Messages` / `No Op` → `Parse Redis Batch` → `Redis Delete`.
- **Roteador-cérebro:** `Lookup Lead Path` (postgres, as 2 CTEs `qualified_check`/`fb_check`) → `Switch Lead Type` → `Notify Vendor` | **João P2** | **João P3**.
- **Agente P2 (distribuidor):** `Joao P2 - Distributor Agent` + `OpenAI Model P2` + `Memory P2` + tools `set_label_p2`, `log_event_p2`, `find_distributors_p2`.
- **Agente P3 (qualificador):** `Joao P3 - Qualified Agent` + `OpenAI Model P3` + `Memory P3` + tools `score_lead_p3`, `finalize_p3`, `set_label_p3`, `log_event_p3`.
- **Saída/envio:** `Format AI Output` → `Split Messages` → `Loop Items` → `Presence Composing` (typing) → `Send WhatsApp` (Evolution) → `Wait 2s` (pacing) + `Wait 10s` (debounce). Logs: `Log User Message`, `Log Assistant Message`, `Log Success Send`, `Log Success Notify`. 4 sticky notes (`Sticky Main/P2/P3/Send`).

**Valor de referência:** é o **padrão-ouro de gate-por-estado** que o Mariana adapta — mas atenção à diferença-chave: no ASX o gate da IA é `leads.qualified_at` no Supabase (não team); no Mariana o gate virou `current_team_id` do Chatwoot. A topologia de batching, multimodal, split-em-bolhas e logging é o que serve de molde.

---

## 4. Fixtures de teste (baixa prioridade)

- **`MARIANA_TEST_Failing_Workflow` (`Idx4OaLOey2gBsvF`, inativo):** `Manual Trigger → Throw On Purpose` (Code JS: `throw new Error('MARIANA_TEST_Failing_Workflow — falha proposital para validar Error_Logger');`). Existe só para **disparar uma falha controlada** e validar a captura do Error_Logger.
- **`MARIANA_TEST_Trampoline` (`6ypgoptVyRGTxjOU`, inativo):** `Manual Trigger → Call MARIANA_TEST_Failing_Workflow` (executeWorkflow, `waitForSubWorkflow:true`). Chama o Failing como sub-workflow para **propagar o erro pela cadeia** e testar se o errorWorkflow captura falhas de sub-execução.

> Nota: ambos têm `errorWorkflow: NONE` por design — o teste depende do `errorWorkflow` configurado no momento do disparo (ou da propagação), não de cobertura permanente. São fixtures, não produção.

---

## 5. Resumo do PADRÃO ASX de referência (gate / estado / observabilidade)

> Fonte: `docs/referencias/asx-project/EXPLORACAO-COMPLETA-ASX.md` + `entendimento-do-projeto.md`. É **referência de lógica**, não verdade do Mariana.

**Filosofia central:** a inteligência de **destino comercial é determinística** (SQL/Code decide path e handoff); a **IA conversa dentro do path já decidido**. "O fluxo decide, a IA executa a conversa."

**Estado / gate da IA (o ponto que importa para o Mariana):**
- No ASX o desligamento da IA pós-handoff **NÃO usa team do Chatwoot** — usa uma flag no Supabase: `leads.qualified_at IS NOT NULL` + linha em `assignments→agents`.
- Lido **a cada mensagem inbound** pelo nó `Lookup Lead Path` (query com 2 CTEs: `qualified_check` e `fb_check`). Se `qualified_check` acha linha → `lead_type='already_qualified'` → `Switch` desvia para `Notify Vendor` (IA não roda).
- **Estado = recalculado on-read** (não flag travada na linha que o WF "lembra" de setar) — é o mesmo princípio "estado = posse, recalculado on-read" que o Mariana aplica via `current_team_id`. **Diferença:** ASX lê `leads.qualified_at`; Mariana lê `conversation.meta.team.id` (team 6 = IA atua).
- Chaves de identidade que carregam estado entre serviços no ASX: `telefone` (13 díg BR, com fuzzy-match do 9º dígito), `fb_leads.id` (uuid), `chatwoot_conversation_id`.

**Observabilidade ASX (o molde do Health_Check + Error_Logger do Mariana):**
- **WF05 Error Logger:** `Error Trigger` global → INSERT `events('infra_error', {workflow_id, workflow_name, execution_id, last_node, error_message, error_stack, retry_of})`. É o `errorWorkflow` de todos. **(O Mariana copiou o conceito; trocou `error_stack`/`retry_of` por `error_description`/`error_name`/`execution_url`/`mode`.)**
- **WF08 Health Check (cron 50min no ASX; Mariana usa */10):** pinga serviços externos (Evolution, Chatwoot) + lê execuções via API n8n + roda **snapshots SQL de reconciliação** que detectam **erros silenciosos** (não só "serviço up?"): `stale_pending`, `stale_missing_first_message`, latência user→assistant (`overdue_reply`/`stale_unreplied`), heartbeat de `workflow_success`, escada de saúde do handoff (`sem_lead`→`sem_assignment`→`sem_evento_handoff`→`sem_resposta_assistente`). **(O `health_snapshot()` do Mariana é exatamente este espírito de "reconcile, não contar": detecta `silent_no_reply`, `stuck_qualifying`, `followups_failing` e seta `overall_status='degraded'`.)**
- **`events` append-only** como espinha dorsal: `health_check`, `workflow_success` (heartbeat), `infra_error`, `agent_log`, `handoff_complete`, `label_added`.
- **Princípio herdado:** health check **observa, não falha** (no Mariana materializado como `neverError:true` nos pings) + **erro nunca é silencioso** (todo WF aponta para o Error Logger).

**O que o Mariana herdou vs mudou:**
| Aspecto | ASX | Mariana |
|---|---|---|
| Transport | Evolution API | Chatwoot |
| Gate da IA | `leads.qualified_at` + `assignments` | `current_team_id` (team 6) |
| Error Logger | `events('infra_error')` c/ stack | `events('infra_error')` c/ description+url+mode |
| Health reconcile | 4 snapshots SQL (lead/msg/wf/handoff) | `health_snapshot()` (silent_no_reply/stuck/followups + overall_status) |
| Cron health | 50min | */10 |
| `events` append-only | ✅ | ✅ (mesma tabela/conceito) |

---

## 6. Achados acionáveis (para o estado/tasks)

1. **🔴 owner_flow NÃO é "coluna solta":** `health_snapshot()` e `is_lead_novo()` ainda a leem. DROP exige editar essas 2 funções antes (passos em §2.6). Sem isso, o Health_Check vira fonte de `infra_error` a cada 10 min.
2. **🟡 Gap de cobertura:** `MARIANA_Pesquisador` (ativo) está sem `errorWorkflow` → falhas dele são silenciosas. Setar `Kmdx9C76KtORuOFh`.
3. **🟢 Limpeza opcional:** a chave `conversations_by_owner_flow` no `health_snapshot()` é redundante com `conversations_by_team` — candidata a remoção junto do DROP de owner_flow.
4. **🟢 Divergência migration vs vivo:** a migration `012_asserts_rpc.sql` tem uma versão ANTIGA/simples de `health_snapshot()` (com `errors_last_hour`, `do_not_contact_count`) que **NÃO é a que está viva** — a viva é a da `007` (reconcile). Repo desalinhado do banco (esperado; banco é a verdade).
5. **🟢 Error_Logger não grava stack trace** (diferente do ASX). Se quiser paridade total de debug, considerar adicionar `error_stack` ao `jsonb_build_object` (`$json.execution.error?.stack`).

---

**Arquivo:** `/Users/mateusolintof/Projetos/Convert/Produção/Alma-SDR-Mariana/docs/_audit-estado-2026-06-05/06-observabilidade-infra-asx.md`
