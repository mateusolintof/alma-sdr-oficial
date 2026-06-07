# Auditoria — MARIANA_Inbound_Chatwoot (estado VIVO)

- **Workflow ID:** `LscWE6oIDXmHEByT`
- **Nome:** `MARIANA_Inbound_Chatwoot`
- **active:** `true`
- **nodeCount:** 52 (0 sticky notes)
- **Fonte:** `GET /api/v1/workflows/LscWE6oIDXmHEByT` (REST n8n, captura verbatim em 2026-06-05)
- **settings:** `executionOrder=v1`, `errorWorkflow=Kmdx9C76KtORuOFh`, `binaryMode=separate`, `timeSavedMode=fixed`, `callerPolicy=workflowsFromSameOwner`, `availableInMCP=true`
- **description (workflow-level, STALE):** `Único receptor de mensagens Chatwoot. Webhook → ack 200 + validate HMAC → route (message_created/conversation_updated) → 3 camadas defesa → upsert + call Agent → send Chatwoot reply`
  - ⚠️ A frase **"validate HMAC"** é a ÚNICA ocorrência de "HMAC" no workflow inteiro e vive APENAS neste campo `description`. **Nenhum nó tem lógica HMAC/signature/sha256/crypto.** Confirmado: é texto stale, não lógica.

---

## 1. TOPOLOGIA COMPLETA (source → [output#] → target)

```
Webhook Chatwoot ──main#0──> Parse Webhook
Parse Webhook    ──main#0──> Route by Event

Route by Event ──main#0 (message_created)──────> Is Audio?
Route by Event ──main#1 (conversation_updated)─> Handle conversation_updated
Route by Event ──main#2 (message_updated)──────> Delivery Failed?
Route by Event ──main#3 (conversation_created)─> Claim Team 6 on Create   [DEAD-END]

# --- RAMO MESSAGE_CREATED (principal) ---
Is Audio? ──main#0 (true)──>  Download Audio ──> Transcribe Audio ──> Compute Gates
Is Audio? ──main#1 (false)──> Compute Gates
Compute Gates ──> Batch Push ──> Batch Set Token ──> Wait 10s ──> Batch Get Token ──> Is Last Msg?
Is Last Msg? ──main#0 (true)──> Batch Get List ──> Batch Delete ──> Batch Aggregate ──> Load Kill Switch
   (Is Last Msg? main#1 (false) = SEM conexão → execução morre = mensagem não-final é descartada do processamento; ver §6)
Load Kill Switch ──> Load Conv State (Supabase) ──> Final Gate Decision ──> Block or Proceed?
Block or Proceed? ──main#0 (true=proceed)──> Needs Claim?
Block or Proceed? ──main#1 (false=block)───> Log Inbound Blocked   [DEAD-END]
Needs Claim? ──main#0 (true)──> Claim Team 6 ──> Upsert Contact + Conv
Needs Claim? ──main#1 (false)─> Upsert Contact + Conv
Upsert Contact + Conv ──> To Process?
To Process? ──main#0 (true)──> Opt-out?
To Process? ──main#1 (false)─> Log Duplicate Skipped   [DEAD-END]
Opt-out? ──main#0 (true)──> Handle Opt-out ──> Apply Opt-out Label ──> Confirm Opt-out   [DEAD-END]
Opt-out? ──main#1 (false)─> Call MARIANA_Agent

Call MARIANA_Agent ──main#0 (success)──> Has Response?        (fork A)
Call MARIANA_Agent ──main#0 (success)──> Load Last Agent Msg  (fork B - paralelo)
Call MARIANA_Agent ──main#1 (error)────> Fallback Reply ──> Log Silent Error   [DEAD-END]
   (onError=continueErrorOutput → output#1 é a saída de ERRO do Execute Workflow)

# fork A — entrega da resposta
Has Response? ──main#0 (notEmpty)──> Split Bubbles ──> Loop Bubbles
Has Response? ──main#1 (empty)─────> Fallback Reply ──> Log Silent Error
Loop Bubbles ──main#0 (done)──> Persist Assistant Message ──> Update last_outbound_at ──> Mark Processed ──> Heartbeat   [DEAD-END]
Loop Bubbles ──main#1 (loop)──> Send Bubble ──> Wait Bubble ──> Loop Bubbles   (volta ao loop)

# fork B — extração de perfil (lead_facts) - paralelo, NÃO bloqueia entrega
Load Last Agent Msg ──> Extract Profile ──> Upsert Profile ──> Load Profile ──> Mirror Profile to Chatwoot   [DEAD-END]
Haiku Extractor ──ai_languageModel#0──> Extract Profile   (sub-nó LLM; órfão no fluxo main, esperado)

# --- RAMO CONVERSATION_UPDATED ---
Handle conversation_updated ──> Conv Update Side-effects   [DEAD-END]

# --- RAMO MESSAGE_UPDATED (delivery status) ---
Delivery Failed? ──main#0 (external_error notEmpty)──> Log Delivery Failed   [DEAD-END]
   (Delivery Failed? main#1 (false) = SEM conexão → status de entrega OK é ignorado)

# --- RAMO CONVERSATION_CREATED ---
Claim Team 6 on Create   [DEAD-END — só claim, nenhum processamento após]
```

**Entry points (sem conexão de entrada):** `Webhook Chatwoot` (trigger real) e `Haiku Extractor` (sub-nó `ai_languageModel`, esperado).

**Dead-ends terminais (alvo sem saída):** `Claim Team 6 on Create`, `Confirm Opt-out`, `Conv Update Side-effects`, `Heartbeat`, `Log Delivery Failed`, `Log Duplicate Skipped`, `Log Inbound Blocked`, `Log Silent Error`, `Mirror Profile to Chatwoot`. Todos são finais legítimos de ramo.

**Cross-references `$('Nó')` (contagem) — todas apontam para nós vivos:** `Final Gate Decision`×46, `Compute Gates`×20, `Upsert Contact + Conv`×14, `Call MARIANA_Agent`×4, `Batch Aggregate`×4, `Parse Webhook`×4, e ×2 cada: `Batch Get List`, `Load Conv State`, `Load Kill Switch`, `Load Last Agent Msg`, `Load Profile`, `Send Bubble`, `Transcribe Audio`. **NENHUMA referência a `On Agent Call` nem `Prep Agent Input`** (gotcha #8 = resolvido). **`owner_flow` = 0 ocorrências** (aposentado, confirmado).

---

## 2. CADA NÓ — VERBATIM + ORIGEM DE INPUTS

### 2.1 Webhook Chatwoot  (`n8n-nodes-base.webhook` v2.1)
```json
{ "httpMethod": "POST", "path": "mariana-inbound-chatwoot", "options": {} }
```
- `webhookId`: `ca8a1ec1-ae92-4d10-9f9e-85a683570519`; `credentials`: **null** (sem auth).
- **`responseMode` NÃO está setado** → n8n default = `onReceived` (responde 200 imediato no recebimento). ✔ confirma doc #1.
- Sem HMAC, sem header auth, sem secret. URL completa de produção: `…/webhook/mariana-inbound-chatwoot`.

### 2.2 Parse Webhook  (`n8n-nodes-base.code` v2)
```js
const item = $input.first().json;
const body = item.body || {};
// Sanity: aceita apenas webhooks da nossa account Chatwoot (account_id=1).
// Chatwoot nao assina webhooks; protecao adicional = obscuridade da URL do webhook.
const _evt = body.event; const _mt = body.message_type;
// T1 ECHO-DROP: msg de saida da propria Mariana volta como message_created/outgoing -> ignora (execucao a toa)
if (_evt === 'message_created' && _mt === 'outgoing') { return []; }
const acc = (body.account && body.account.id) || body.account_id;
if (acc != null && String(acc) !== '1') {
  throw new Error('Webhook de account inesperada: ' + acc);
}
return [{
  json: {
    body: body,
    inbox_id: body.conversation && body.conversation.inbox_id,
    event: body.event,
    message_type: body.message_type,
    sender_type: body.sender && body.sender.type,
  },
}];
```
- **Input:** `$input.first().json` (saída do Webhook, payload Chatwoot em `.body`).
- **T1 ECHO-DROP AQUI** (não em nó separado): `message_created` + `outgoing` → `return []` (mata execução). ✔ confirma doc #2.
- Sanity de `account_id`: só lança erro se `acc != null && != '1'` (se ausente, passa). ✔ confirma doc #1.

### 2.3 Route by Event  (`n8n-nodes-base.switch` v3.4)
4 regras sobre `={{ $json.event }}` (string equals, caseSensitive, renameOutput):
- `#0 message_created` → Is Audio?
- `#1 conversation_updated` → Handle conversation_updated
- `#2 message_updated` → Delivery Failed?
- `#3 conversation_created` → Claim Team 6 on Create
- Sem fallback/"extra" → eventos fora dessas 4 chaves morrem aqui silenciosamente.
- **Input:** `$json.event` vem do Parse Webhook (`body.event`). ✔ confirma doc #4 (roteamento por evento, incl. `conversation_created`).

### 2.4 Is Audio?  (`n8n-nodes-base.if` v2, typeValidation=loose)
Condição: `={{ ($json.body.attachments && $json.body.attachments.length && $json.body.attachments[0].file_type) || '' }}` **equals** `audio`.
- **Input:** `$json.body` vem do Parse Webhook (via Route by Event #0). ✔

### 2.5 Download Audio  (`n8n-nodes-base.httpRequest`)
- url: `={{ $('Parse Webhook').first().json.body.attachments[0].data_url }}`; `responseFormat: file`; **sem credencial** (data_url Chatwoot é pública/assinada).
- **Input:** pula para `$('Parse Webhook')` (não usa `$json` do Is Audio?, mas Is Audio? é só IF passthrough — ok).

### 2.6 Transcribe Audio  (`@n8n/n8n-nodes-langchain.openAi` v2.3)
- `resource=audio`, `operation=transcribe`, `language=pt`; cred `openai`.
- **Input:** binário do Download Audio (`$binary`).

### 2.7 Compute Gates  (`n8n-nodes-base.code` v?) — VERBATIM
```js
const item = $input.first().json;
const body = item.body || $('Parse Webhook').first().json.body;
const conv = body.conversation || {};
const labels = (conv.labels || []).map(function(l){ return typeof l === 'string' ? l : l.title; });
let blockReason = null;
if (labels.indexOf('ai_disabled') >= 0 || labels.indexOf('atendimento_humano') >= 0 || labels.indexOf('agendado') >= 0) {
  blockReason = 'label_disabled';
}
let transcript = '';
try { const tr = $('Transcribe Audio').first().json; transcript = (tr && (tr.text || tr.transcription)) || ''; } catch (e) {}
let mediaNote = '';
const att = (body.attachments || [])[0];
if (att && !body.content) {
  const ft = att.file_type;
  if (ft === 'image') mediaNote = '[O lead enviou uma IMAGEM. Se for exame/contrato/conteudo clinico sensivel -> request_handoff_marco outcome=compliance; senao peca contexto sobre a imagem.]';
  else if (ft === 'file') mediaNote = '[O lead enviou um DOCUMENTO -> request_handoff_marco outcome=compliance, sem interpretar.]';
  else if (ft === 'video') mediaNote = '[O lead enviou um VIDEO. Diga que vai pedir pro Marco retornar e chame request_handoff_marco outcome=lead_request.]';
}
const finalText = body.content || transcript || mediaNote || '';
const channelStr = (conv.channel || '').toLowerCase();
const channel = channelStr.indexOf('instagram') >= 0 ? 'instagram' : 'whatsapp';
const t = (body.content || transcript || '').toLowerCase().trim();
const optOutKw = ['parar','sair','remover','não quero','nao quero','cancelar','descadastrar','unsubscribe','stop'];
const isOptOut = t.length > 0 && optOutKw.some(function(k){ return t === k || t.indexOf(k) >= 0; });
return [{ json: {
  body: body, blockReason: blockReason, chatwoot_conversation_id: conv.id, inbox_id: conv.inbox_id,
  contact_phone: body.sender && body.sender.phone_number, contact_name: body.sender && body.sender.name,
  message_text: finalText, labels: labels, channel: channel, isOptOut: isOptOut, transcript: transcript
} }];
```
- **Input:** `$input.first().json` (de Is Audio?#1 OU Transcribe Audio); `body` com fallback `$('Parse Webhook')`; transcript via `$('Transcribe Audio')` (try/catch).
- Calcula `blockReason='label_disabled'` (labels ai_disabled/atendimento_humano/agendado), `message_text` (content > transcript > mediaNote), `channel`, `isOptOut` (1ª vez).
- ⚠️ `isOptOut` aqui é **recalculado depois no Batch Aggregate** sobre o texto agregado — este valor é efêmero.

### 2.8 Batch Push  (`n8n-nodes-base.redis`)
- `operation=push`, `list=mariana:batch:{{ $('Compute Gates').first().json.chatwoot_conversation_id }}`, `messageData={{ $('Compute Gates').first().json.message_text }}`, `tail=true`.

### 2.9 Batch Set Token  (`n8n-nodes-base.redis`)
- `operation=set`, `key=mariana:batch:{conv_id}:token`, `value={{ $('Compute Gates').first().json.body.id }}` (id da msg atual), `keyType=string`, `expire=true`, `ttl=30`s.

### 2.10 Wait 10s  (`n8n-nodes-base.wait` v1.1)  — `amount: 10` (s). `webhookId` presente (resume via webhook).

### 2.11 Batch Get Token  (`n8n-nodes-base.redis`)
- `operation=get`, `propertyName=token`, `key=mariana:batch:{conv_id}:token`, `keyType=string`.

### 2.12 Is Last Msg?  (`n8n-nodes-base.if` v2, loose)
- Condição: `={{ $json.token }}` **equals** `={{ $('Compute Gates').first().json.body.id }}`.
- **Lógica de debounce:** após 10s, se o token Redis ainda é a msg-id desta execução, esta é a última do burst → processa. Se outra msg chegou depois (sobrescreveu o token), esta execução **morre** (output#1 sem conexão).

### 2.13 Batch Get List  (`n8n-nodes-base.redis`) — `operation=get`, `propertyName=msgs`, `key=mariana:batch:{conv_id}`, `keyType=list`.
### 2.14 Batch Delete  (`n8n-nodes-base.redis`) — `operation=delete`, `key=mariana:batch:{conv_id}`.

### 2.15 Batch Aggregate  (`n8n-nodes-base.code`) — VERBATIM
```js
const g = $('Compute Gates').first().json;
const raw = $('Batch Get List').first().json.msgs;
const msgs = Array.isArray(raw) ? raw : (raw ? [raw] : []);
const joined = msgs.filter(Boolean).join('\n') || g.message_text;
const t = (joined || '').toLowerCase().trim();
const optOutKw = ['parar','sair','remover','não quero','nao quero','cancelar','descadastrar','unsubscribe','stop'];
const isOptOut = t.length > 0 && optOutKw.some(function(k){ return t === k || t.indexOf(k) >= 0; });
return [{ json: Object.assign({}, g, { message_text: joined, isOptOut: isOptOut }) }];
```
- Junta as bolhas do burst com `\n`, recalcula `isOptOut` sobre o texto agregado. Carrega tudo de `Compute Gates` + sobrescreve `message_text`/`isOptOut`.

### 2.16 Load Kill Switch  (`n8n-nodes-base.postgres` v2.6) — VERBATIM
```sql
SELECT (SELECT (value)::boolean FROM public.settings WHERE key='ai_enabled_global') AS ai_enabled_global,
       (SELECT (value->>'MARIANA_Inbound_Chatwoot')::boolean FROM public.settings WHERE key='workflows_enabled') AS wf_enabled;
```
- Sem replacements. Cred `supabase`. **Input:** vem de Batch Aggregate (mas só lê settings globais).

### 2.17 Load Conv State (Supabase)  (`n8n-nodes-base.postgres`) — VERBATIM
```sql
SELECT c.id AS conv_id, c.current_team_id, co.id AS contact_id, co.do_not_contact
FROM public.conversations c
LEFT JOIN public.contacts co ON co.id = c.contact_id
WHERE c.chatwoot_conversation_id = $1::text
LIMIT 1;
```
- `queryReplacement`: `={{ [ $('Batch Aggregate').first().json.chatwoot_conversation_id ] }}`
- **Fonte do fallback de team** (`current_team_id`) + `do_not_contact`. Se conversa nova, retorna 0 linhas (mas IF/gate à frente trata via `needsClaim`).

### 2.18 Final Gate Decision  (`n8n-nodes-base.code`) — VERBATIM ★ NÓ-CHAVE
```js
const gates = $('Batch Aggregate').first().json;
const ks = ($('Load Kill Switch').first() || {}).json || {};
const csr = $('Load Conv State (Supabase)').all();
const convState = csr.length > 0 ? csr[0].json : null;
const _team = gates.body && gates.body.conversation && gates.body.conversation.meta && gates.body.conversation.meta.team;
const _payloadTeamId = (_team && _team.id != null) ? Number(_team.id) : null;
const _dbTeamId = (convState && convState.current_team_id != null) ? Number(convState.current_team_id) : null;
// PAYLOAD manda (team real, fresco em toda msg); banco e' fallback se o payload nao trouxer team.
const teamId = (_payloadTeamId != null) ? _payloadTeamId : _dbTeamId;
const MARIANA_TEAM = 6;
const needsClaim = (teamId == null);
let blockReason = (gates.blockReason === 'label_disabled') ? 'label_disabled' : null;
if (!blockReason && (!gates.message_text || String(gates.message_text).trim() === '')) blockReason = 'empty_or_sticker';
else if (ks.ai_enabled_global === false) blockReason = 'killswitch_global';
else if (ks.wf_enabled === false) blockReason = 'workflow_disabled';
else if (teamId != null && teamId !== MARIANA_TEAM) blockReason = 'team_not_mariana';
else if (convState && convState.do_not_contact) blockReason = 'opt_out';
return [{ json: Object.assign({}, gates, { convState: convState, teamId: teamId, needsClaim: needsClaim, blockReason: blockReason, shouldProceed: blockReason == null }) }];
```
- **Gate por team:** `payload.conversation.meta.team.id` PRIMÁRIO; `convState.current_team_id` (banco) FALLBACK. team 6 = Mariana. ✔ confirma doc #3 exatamente.
- **needsClaim** = team null em ambos (payload e banco).
- **Ordem de blockReason (precedência):** `label_disabled` (de Compute Gates) > `empty_or_sticker` > `killswitch_global` > `workflow_disabled` > `team_not_mariana` > `opt_out`. ⚠️ É `if/else if` encadeado: se `label_disabled` já setado, NÃO checa killswitch/team (label vence). E `empty_or_sticker` vence killswitch/team/opt_out (msg vazia bloqueia antes de tudo o resto).
- `shouldProceed = blockReason == null`.

### 2.19 Block or Proceed?  (`n8n-nodes-base.if` v2, strict) — `={{ $json.shouldProceed }}` is **true**. #0=proceed, #1=block.

### 2.20 Needs Claim?  (`n8n-nodes-base.if` v2, loose) — `={{ $json.needsClaim }}` is **true**. #0=Claim Team 6, #1=Upsert direto.

### 2.21 Claim Team 6  (`n8n-nodes-base.httpRequest`) — cred `chatwoot`
- `POST https://chat.almaconvert.com.br/api/v1/accounts/1/conversations/{{ $('Compute Gates').first().json.chatwoot_conversation_id }}/assignments`
- body: `={{ JSON.stringify({ team_id: 6 }) }}`; `neverError: true`.

### 2.22 Upsert Contact + Conv  (`n8n-nodes-base.postgres`) — VERBATIM ★ IDEMPOTÊNCIA
```sql
WITH co AS (
  INSERT INTO public.contacts (phone, name)
  VALUES ($1, $2)
  ON CONFLICT (phone) DO UPDATE SET name = COALESCE(EXCLUDED.name, public.contacts.name)
  RETURNING id
), conv AS (
  INSERT INTO public.conversations (contact_id, chatwoot_conversation_id, chatwoot_inbox_id, channel, state, current_team_id, journey_started_at, last_inbound_at)
  SELECT co.id, $3::text, NULLIF($4::text,'')::integer, $5, 'active', 6, now(), now()
  FROM co
  ON CONFLICT (chatwoot_conversation_id) DO UPDATE
    SET last_inbound_at = now(),
        turn_count = public.conversations.turn_count + 1,
        current_team_id = COALESCE(public.conversations.current_team_id, 6)
  RETURNING id, contact_id
), lead AS (
  INSERT INTO public.leads (contact_id, conversation_id, origem, status)
  SELECT conv.contact_id, conv.id, CASE WHEN $5 = 'instagram' THEN 'instagram_dm' ELSE 'whatsapp_inbound' END, 'in_qualification'
  FROM conv
  WHERE NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.conversation_id = conv.id)
  RETURNING id
), claim AS (
  INSERT INTO public.messages (conversation_id, chatwoot_message_id, role, content, metadata)
  SELECT conv.id, $6::text, 'user', $7, jsonb_build_object('claimed_at', now()::text)
  FROM conv
  ON CONFLICT (chatwoot_message_id) WHERE chatwoot_message_id IS NOT NULL
  DO UPDATE SET metadata = public.messages.metadata || jsonb_build_object('claimed_at', now()::text)
    WHERE (public.messages.metadata->>'processed_at') IS NULL
      AND COALESCE((public.messages.metadata->>'claimed_at')::timestamptz, 'epoch'::timestamptz) < now() - interval '90 seconds'
  RETURNING id
)
SELECT conv.id AS conversation_id, conv.contact_id AS contact_id,
       (SELECT id FROM claim) AS message_id,
       ((SELECT id FROM claim) IS NOT NULL) AS to_process
FROM conv;
```
- `queryReplacement`: `={{ [ $('Final Gate Decision').first().json.contact_phone, …contact_name, …chatwoot_conversation_id, …inbox_id, …channel, …body.id, …message_text ] }}` → `$1..$7`. (array form, ✔ padrão correto).
- **CLAIM (1ª fase) está DENTRO deste upsert** (CTE `claim`), não em INSERT separado. Grava `claimed_at` no metadata; em conflito, re-claima só se `processed_at IS NULL` **E** `claimed_at < now()-90s`. `to_process` = a CTE claim retornou linha. ✔ confirma doc #5 (mecânica), **divergência menor:** o claim é parte do upsert, não um INSERT isolado.
- Cria também `contacts`, `conversations` (com `current_team_id=6` hardcoded no insert), `leads` (se não existir). **Input downstream:** todos os nós seguintes leem `$('Final Gate Decision')` ou `$('Upsert Contact + Conv')` — Claim Team 6 NÃO passa json adiante (Upsert relê de Final Gate Decision). Fiação coerente.

### 2.23 To Process?  (`n8n-nodes-base.if` v2, loose) — `={{ $json.to_process }}` is **true**. #0=Opt-out?, #1=Log Duplicate Skipped.

### 2.24 Opt-out?  (`n8n-nodes-base.if` v2, loose) — `={{ $('Final Gate Decision').first().json.isOptOut }}` is **true**. #0=Handle Opt-out, #1=Call MARIANA_Agent.

### 2.25 Handle Opt-out  (`n8n-nodes-base.postgres`) — VERBATIM (2 statements)
```sql
UPDATE public.contacts SET do_not_contact = true WHERE id = $1::uuid;
INSERT INTO public.events (event_type, conversation_id, payload) VALUES ('opt_out', $2::uuid, '{}'::jsonb);
```
- replacements: `[ $('Upsert Contact + Conv').first().json.contact_id, …conversation_id ]`.

### 2.26 Apply Opt-out Label  (`executeWorkflow` v1.3) — chama `IEwWtUlgZb98zZnQ` (MARIANA_Tool_Chatwoot_Sync), inputs `conversation_id=$('Final Gate Decision')…chatwoot_conversation_id`, `labels_add=['opt_out']`, **waitForSubWorkflow=true**.

### 2.27 Confirm Opt-out  (`httpRequest`, cred chatwoot) — POST `/conversations/{chatwoot_conversation_id}/messages`, content fixo `"Pronto, não te envio mais mensagens 🙏 …"`, `neverError:true`. [DEAD-END]

### 2.28 Call MARIANA_Agent  (`executeWorkflow` v1.3) — ★ AGENT CALL
- `workflowId=0DrLHqMpX4m9dsbH`; **`waitForSubWorkflow: true`** ✔ confirma doc #7.
- `onError: continueErrorOutput` → cria output#1 (erro) → Fallback Reply.
- **workflowInputs (defineBelow):**
  - `conversation_id = {{ $json.conversation_id }}` (do Upsert, via To Process→Opt-out passthrough)
  - `contact_id = {{ $json.contact_id }}`
  - `message_text = {{ $('Final Gate Decision').first().json.message_text }}` ← **texto agregado do burst** (Final Gate herda de Batch Aggregate)
  - `channel`, `contact_phone`, `contact_name`, `chatwoot_conversation_id` = todos de `$('Final Gate Decision')`.
- ✔ confirma doc #8: o agente é alimentado por **Opt-out?#1** (que vem da cadeia Upsert→To Process→Opt-out) e consome `$json.conversation_id`/`contact_id` desse fluxo + contexto lateral via `$('Final Gate Decision')`. **Nenhum `On Agent Call`/`Prep Agent Input`** — gotcha histórico resolvido.

### 2.29 Has Response?  (`n8n-nodes-base.if` v2, loose) — `={{ $json.response_text }}` **notEmpty**. (`$json` = saída do Call MARIANA_Agent). #0=Split Bubbles, #1=Fallback Reply.

### 2.30 Split Bubbles  (`n8n-nodes-base.code`) — VERBATIM
```js
const t = ($('Call MARIANA_Agent').first().json.response_text || '').trim();
const b = t.split(/\n\n+/).map(s=>s.trim()).filter(Boolean);
return (b.length ? b : [t]).map(x => ({ json: { bubble: x } }));
```
- Quebra `response_text` por linha-em-branco em N itens `{bubble}`.

### 2.31 Loop Bubbles  (`n8n-nodes-base.splitInBatches` v3, options vazio) — output#0=done, output#1=loop.
### 2.32 Send Bubble  (`httpRequest`, cred chatwoot) — POST `/conversations/{{ $('Final Gate Decision')…chatwoot_conversation_id }}/messages`, body `={{ JSON.stringify({ content: $json.bubble, message_type: 'outgoing' }) }}`. **Sem neverError** (erro de envio cai pra saída de erro padrão? não há onError → falha aborta o loop).
### 2.33 Wait Bubble  (`wait` v1.1) — `amount: 2`s entre bolhas; webhookId presente.

### 2.34 Persist Assistant Message  (`n8n-nodes-base.postgres`) — VERBATIM (após Loop done)
```sql
INSERT INTO public.messages (conversation_id, chatwoot_message_id, role, content)
SELECT (SELECT id FROM public.conversations WHERE chatwoot_conversation_id = $1::text LIMIT 1), $2::text, 'assistant', $3
WHERE NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.chatwoot_message_id = $2::text);
```
- replacements: `[ $('Final Gate Decision')…chatwoot_conversation_id, $('Send Bubble').first().json.id, $('Call MARIANA_Agent')…response_text ]`.
- ⚠️ `chatwoot_message_id = $('Send Bubble').first().json.id` = id da **PRIMEIRA** bolha; `content` = **response_text inteiro**. Com múltiplas bolhas, só a 1ª id é registrada e o conteúdo é o texto completo (não por-bolha). Ver §6.

### 2.35 Update last_outbound_at  (`postgres`) — `UPDATE public.conversations SET last_outbound_at = now() WHERE chatwoot_conversation_id = $1::text;` | repl: `[ $('Final Gate Decision')…chatwoot_conversation_id ]`.

### 2.36 Mark Processed  (`postgres`) — VERBATIM ★ IDEMPOTÊNCIA 2ª FASE
```sql
UPDATE public.messages SET metadata = metadata || jsonb_build_object('processed_at', now()::text) WHERE chatwoot_message_id = $1::text;
```
- repl: `[ $('Final Gate Decision').first().json.body.id ]` (id da msg INBOUND do lead). ✔ confirma doc #5 (grava `processed_at` no fim).

### 2.37 Heartbeat  (`postgres`) — `INSERT INTO public.events (event_type, payload) VALUES ('workflow_success', jsonb_build_object('workflow','MARIANA_Inbound_Chatwoot','at',now()::text));` [DEAD-END, sucesso].

### 2.38 Fallback Reply  (`httpRequest`, cred chatwoot) — POST `/messages`, content fixo `"Oi! Recebi sua mensagem 😊 Só um instante que já te respondo certinho."`, `neverError:true`. (Alvo de Has Response?#1 E Call MARIANA_Agent#1-erro).
### 2.39 Log Silent Error  (`postgres`) — `INSERT … events ('silent_error_fallback', $1::uuid, jsonb_build_object('reason','agent_failed_or_empty','at',now()::text));` | repl `[ $('Upsert Contact + Conv')…conversation_id ]`. [DEAD-END].

### 2.40 Log Duplicate Skipped  (`postgres`) — `INSERT … events ('duplicate_webhook_skipped', $1::uuid, jsonb_build_object('chatwoot_message_id', $2::text, 'at', now()::text));` | repl `[ $json.conversation_id, $('Final Gate Decision')…body.id ]`. [DEAD-END].

### 2.41 Log Inbound Blocked  (`postgres`) — `INSERT … events ('inbound_blocked', (SELECT id FROM conversations WHERE chatwoot_conversation_id=$1 LIMIT 1), $2::jsonb);` | repl `[ $json.chatwoot_conversation_id, JSON.stringify({ block_reason: $json.blockReason, contact_phone: $json.contact_phone }) ]`. (`$json` = Final Gate Decision via Block or Proceed#1). [DEAD-END].

### 2.42 — RAMO conversation_updated —
**Handle conversation_updated** (`code`):
```js
const body = $input.first().json.body || {};
const conv = body.conversation || body;
const labels = (conv.labels || []).map(function(l){ return typeof l === 'string' ? l : (l.title || l); });
const convId = conv.id || body.id;
return [{ json: {
  chatwoot_conversation_id: convId,
  hasAiDisabled: labels.indexOf('ai_disabled') >= 0 || labels.indexOf('atendimento_humano') >= 0,
  hasPosCall: labels.indexOf('pos_call') >= 0,
  labels: labels
} }];
```
**Conv Update Side-effects** (`postgres`) — VERBATIM (2 statements):
```sql
UPDATE public.conversations SET current_team_id = 7 WHERE chatwoot_conversation_id = $1::text AND $2::boolean = true;
INSERT INTO public.follow_ups (lead_id, conversation_id, tipo, due_at, status, template_key)
SELECT l.id, c.id, 'nps_followup', now() + interval '24 hours', 'scheduled', 'nps_pos_call'
FROM public.conversations c JOIN public.leads l ON l.conversation_id = c.id
WHERE c.chatwoot_conversation_id = $1::text AND $3::boolean = true
  AND NOT EXISTS (SELECT 1 FROM public.follow_ups f WHERE f.conversation_id = c.id AND f.tipo = 'nps_followup') LIMIT 1;
```
- repl: `[ $json.chatwoot_conversation_id, $json.hasAiDisabled, $json.hasPosCall ]`.
- ⚠️ **Escreve `current_team_id=7` no banco quando label `ai_disabled`/`atendimento_humano` aparece** (move posse pro Marco). Agenda follow-up NPS se label `pos_call`. Este é um ponto onde o WF **escreve estado de team** que o gate (e Followup) lê depois — auditar cross-WF.

### 2.43 — RAMO message_updated (delivery) —
**Delivery Failed?** (`if` v2, loose): `={{ $json.body.content_attributes.external_error }}` **notEmpty**. #0=Log Delivery Failed; #1 sem conexão.
**Log Delivery Failed** (`postgres`): `INSERT … events ('delivery_failed', (SELECT id FROM conversations WHERE chatwoot_conversation_id=$1 LIMIT 1), $2::jsonb);` | repl `[ String(($json.body.conversation && $json.body.conversation.id) || ''), JSON.stringify({ message_id: $json.body.id, external_error: $json.body.content_attributes.external_error, message_type: $json.body.message_type }) ]`. [DEAD-END].

### 2.44 — RAMO conversation_created —
**Claim Team 6 on Create** (`httpRequest`, cred chatwoot): `POST …/conversations/{{ ($json.body.conversation && $json.body.conversation.id) || $json.body.id }}/assignments`, body `{team_id:6}`, `neverError:true`. ✔ confirma doc #4 (handler conversation_created existe e está conectado). **MAS é DEAD-END** — só faz o claim, sem processamento posterior.

### 2.45 — RAMO extração de perfil (fork B, paralelo ao envio) —
**Load Last Agent Msg** (`postgres`): `SELECT content FROM public.messages WHERE conversation_id = $1::uuid AND role = 'assistant' ORDER BY created_at DESC LIMIT 1;` | repl `[ $('Upsert Contact + Conv')…conversation_id ]`.
**Haiku Extractor** (`lmChatAnthropic` v1.5): model `claude-haiku-4-5`, `maxTokensToSample=700`, `temperature=0`, cred `anthropic`. (sub-nó de Extract Profile).
**Extract Profile** (`informationExtractor` v1.2):
- text: `=Contexto — ultima pergunta/fala do agente …: {{ (($('Load Last Agent Msg').first() || {}).json || {}).content || '(inicio da conversa, sem pergunta anterior)' }}\nMensagem do lead agora: {{ $('Final Gate Decision').first().json.message_text }}`
- 11 atributos: `negocio, objetivo, dor, situacao_atual, faturamento, timeline, decisor, objecoes, nivel_marketing, instagram, cidade`.
**Upsert Profile** (`postgres`) — VERBATIM:
```sql
INSERT INTO public.lead_facts (contact_id, key, value, confidence, source_message_id)
SELECT $1::uuid, kv.key, kv.value, 0.9, NULLIF($3,'')::uuid FROM jsonb_each_text($2::jsonb) AS kv(key, value)
WHERE kv.value IS NOT NULL AND btrim(kv.value) <> '' AND lower(btrim(kv.value)) NOT IN ('n/a','na','nao informado','nao','none','null','vazio','desconhecido')
ON CONFLICT (contact_id, key) DO UPDATE SET value=EXCLUDED.value, confidence=EXCLUDED.confidence, source_message_id=EXCLUDED.source_message_id, updated_at=now();
```
- repl: `[ $('Upsert Contact + Conv')…contact_id, JSON.stringify({negocio:$json.output.negocio, …11 chaves…}), $('Upsert Contact + Conv')…message_id ]`.
**Load Profile** (`postgres`): `SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb) AS profile FROM public.lead_facts WHERE contact_id = $1::uuid;` | repl `[ $('Upsert Contact + Conv')…contact_id ]`.
**Mirror Profile to Chatwoot** (`executeWorkflow` v1.3): chama `IEwWtUlgZb98zZnQ` (MARIANA_Tool_Chatwoot_Sync), inputs `conversation_id=$('Final Gate Decision')…chatwoot_conversation_id`, `custom_attributes=$('Load Profile')…profile`, **waitForSubWorkflow=false** (fire-and-forget). [DEAD-END].

---

## 3. ESTADOS QUE O WF LÊ / ESCREVE (state-machine cross-WF)

| Estado / campo | Lê | Escreve |
|---|---|---|
| `conversation.meta.team.id` (payload Chatwoot) | Final Gate Decision (gate primário) | — |
| `conversations.current_team_id` (banco) | Load Conv State (fallback de gate) | Upsert Contact+Conv (`=6` no insert; `COALESCE(...,6)` no update); **Conv Update Side-effects (`=7` se ai_disabled)** |
| Chatwoot team assignment (API) | — | Claim Team 6, Claim Team 6 on Create (POST /assignments `{team_id:6}`) |
| `settings.ai_enabled_global` / `workflows_enabled` | Load Kill Switch → Final Gate | — |
| `contacts.do_not_contact` | Load Conv State → Final Gate (`opt_out`) | Handle Opt-out (`=true`) |
| labels Chatwoot (`ai_disabled`/`atendimento_humano`/`agendado`/`pos_call`) | Compute Gates, Handle conversation_updated | Apply Opt-out Label (add `opt_out`) |
| `messages.metadata.claimed_at`/`processed_at` (idempotência) | Upsert (ON CONFLICT) | Upsert (claimed_at), Mark Processed (processed_at) |
| `conversations.last_inbound_at`/`last_outbound_at`/`turn_count` | — | Upsert (inbound, turn_count++), Update last_outbound_at |
| `lead_facts` (perfil) | Load Profile | Upsert Profile |
| Chatwoot custom_attributes | — | Mirror Profile to Chatwoot |
| `leads` (origem/status) | — | Upsert Contact+Conv (cria `in_qualification`) |
| `follow_ups` (NPS) | — | Conv Update Side-effects (`nps_followup` +24h se `pos_call`) |
| `events` (observabilidade) | — | Heartbeat, Log Inbound Blocked, Log Duplicate Skipped, Log Silent Error, Log Delivery Failed, Handle Opt-out |
| Redis `mariana:batch:{conv}` + `:token` | Batch Get List/Token | Batch Push/Set Token/Delete |

---

## 4. VERIFICAÇÃO DAS AFIRMAÇÕES DO DOC

| # | Afirmação | Veredito | Evidência |
|---|---|---|---|
| 1 | Webhook `responseMode:onReceived`; "Parse Webhook" só sanity de account_id; **HMAC removido** | **CONFIRMADO** | Webhook sem `responseMode` (= default onReceived) e sem credencial; Parse Webhook só checa `account_id != '1'`; "HMAC" existe APENAS na `description` stale do workflow, zero lógica HMAC em nós. |
| 2 | T1 dropa `message_created`+`outgoing` | **CONFIRMADO** | Parse Webhook: `if (_evt==='message_created' && _mt==='outgoing') return [];` |
| 3 | "Final Gate Decision" lê `body.conversation.meta.team.id`, fallback `current_team_id`, team≠6 desliga | **CONFIRMADO (exato)** | Ver §2.18. Payload primário, banco fallback, `MARIANA_TEAM=6`, `team_not_mariana` se ≠6. |
| 4 | T5 handler "Claim Team 6 on Create" p/ `conversation_created`, conectado; roteamento por evento | **CONFIRMADO** | Route by Event #3 → Claim Team 6 on Create (conectado). Switch roteia message_created/conversation_updated/message_updated/conversation_created. ⚠️ Claim on Create é DEAD-END (só claim). |
| 5 | Idempotência two-phase claim em `messages.metadata`: claimed_at no INSERT; ON CONFLICT re-claima se processed_at NULL & claimed_at>90s; "Mark Processed" no fim | **CONFIRMADO (mecânica)** | Ver §2.22 (CTE `claim`) + §2.36. **Nuance:** o claim está DENTRO do `Upsert Contact + Conv` (CTE), não num INSERT standalone separado. |
| 6 | Batching via Redis (janela) | **CONFIRMADO** | Push em lista + token TTL 30s; Wait 10s (debounce); Is Last Msg compara token == msg-id atual; agrega lista com `\n`. |
| 7 | Chama Agent via Execute Workflow (wait for finish) + reply via POST Chatwoot /messages | **CONFIRMADO** | Call MARIANA_Agent `waitForSubWorkflow:true`; Send Bubble/Fallback/Confirm = POST `/conversations/{id}/messages`. |
| 8 | Gotcha `On Agent Call`/`Prep Agent Input` (nó alimentador pulado) | **RESOLVIDO** | Esses nós NÃO existem. Agent alimentado por Opt-out?#1; consome `$json.conversation_id/contact_id` (cadeia Upsert) + `$('Final Gate Decision')` p/ contexto. |

---

## 5. DIVERGÊNCIAS vs DOC (numeradas)

1. **`description` do workflow é STALE** — diz `ack 200 + validate HMAC` e `route (message_created/conversation_updated)`. Não há HMAC (removido) e o route tem **4** saídas (inclui message_updated e conversation_created), não 2. Recomenda atualizar/limpar a descrição (é a origem do mito "validate HMAC").
2. **Echo-drop (T1) e sanity de account vivem no MESMO nó "Parse Webhook"** — o doc descreve "Parse Webhook faz só sanity de account_id". Na prática faz sanity **+ echo-drop**. (Não é bug; é detalhe a registrar.)
3. **Claim de idempotência NÃO é um INSERT isolado** — está embutido como CTE `claim` dentro de `Upsert Contact + Conv`. O doc descreve "`claimed_at` no INSERT" como se fosse passo separado. Mecânica idêntica, localização diferente.
4. **"Claim Team 6 on Create" é DEAD-END** — o doc confirma que existe/conectado, mas não menciona que ele apenas atribui o team e **não dispara nenhum processamento** (nem persiste, nem chama agente). É intencional (o agente roda no message_created seguinte), mas vale registrar.
5. **Existe lógica de team que o doc/north não detalha aqui:** `Conv Update Side-effects` **grava `current_team_id=7`** no banco quando label `ai_disabled`/`atendimento_humano` chega via `conversation_updated`. Ou seja, este WF também **muda posse de team** (não só lê) — fonte de escrita de estado compartilhado a auditar contra os outros WFs.
6. **`current_team_id=6` é hardcoded no INSERT do Upsert** (e `COALESCE(...,6)` no update) — toda conversa nova nasce no team 6 no banco, independente do team real no Chatwoot naquele instante. Em teoria pode divergir do Chatwoot se a conversa nasceu já atribuída a outro team (raro inbound, mas possível).

---

## 6. RISCOS / BUGS NOTADOS

1. **`Persist Assistant Message` registra só a 1ª bolha** — `chatwoot_message_id = $('Send Bubble').first().json.id` pega a id da PRIMEIRA bolha enviada, mas grava `content = response_text` (texto inteiro). Se a resposta tem N bolhas: (a) só 1 id de mensagem Chatwoot é persistida; (b) as ids das bolhas 2..N ficam órfãs no banco. Impacto: `Load Last Agent Msg` ainda funciona (lê `content`), mas o mapeamento msg↔chatwoot_id fica incompleto, e dedup de assistant message por `chatwoot_message_id` cobre só a 1ª. Risco médio (observabilidade/reconciliação), baixo p/ conversa.
2. **Send Bubble sem `neverError` e sem onError** — se o POST de uma bolha falhar, o loop aborta no meio; bolhas seguintes não são enviadas, `Persist`/`Update last_outbound_at`/`Mark Processed`/`Heartbeat` não rodam → mensagem **fica sem `processed_at`** → na próxima entrega do mesmo webhook (Chatwoot at-least-once após 90s), reprocessa e **pode reenviar bolhas já entregues** (resposta duplicada parcial). Risco médio.
3. **Janela de batching (10s) vs janela de claim (90s) podem interagir:** se o lead manda 2 msgs com >90s de intervalo mas a 2ª chega enquanto a 1ª ainda processa, o token é sobrescrito e a 1ª execução morre em Is Last Msg (ok). Mas a idempotência usa `body.id` da msg individual; o agregado processa sob a id da ÚLTIMA msg do burst. As msgs anteriores do burst **nunca recebem `processed_at`** (só a última, via Mark Processed com `body.id` = id da última). Se o webhook de uma msg intermediária for reentregue isolado >90s depois, ele re-claima e **reprocessa** (poderá rodar o agente de novo sobre o texto já respondido). Risco médio — depende do comportamento real de reentrega do Chatwoot.
4. **`Is Last Msg?` e `Batch Get List` em execuções concorrentes:** o vencedor do token deleta a lista (Batch Delete) e agrega. Se duas execuções passarem o token check por corrida (TTL/relógio), ambas podem agregar/chamar agente. Mitigado em parte pelo claim no Upsert (só uma ganha `to_process=true`), mas o **agente pode ser chamado 2×** antes do claim (Upsert vem DEPOIS do Call? não — Upsert vem ANTES de Call MARIANA_Agent na cadeia, então o claim protege a chamada do agente). ✔ ok, o claim está a montante do agente. Risco baixo.
5. **`empty_or_sticker` tem precedência sobre `killswitch_global`/`workflow_disabled`** no `if/else if` — uma msg vazia com killswitch ligado é logada como `empty_or_sticker`, mascarando o motivo real (killswitch). Só afeta rótulo de observabilidade, não comportamento. Risco baixo.
6. **`label_disabled` (Compute Gates) vence killswitch e team** — se a conversa tem label `agendado`/`ai_disabled` E o killswitch global está off, o blockReason vira `label_disabled` (não `killswitch_global`). Idem #5: só rótulo. Risco baixo.
7. **Download Audio sem credencial nem `neverError`** — se `data_url` do Chatwoot exigir auth ou expirar, o download falha e mata o ramo de áudio (lead que mandou áudio fica sem resposta, sem fallback). Não há saída de erro. Risco médio para áudios.
8. **`conversation_created` → Claim Team 6 on Create é fire-and-forget e dead-end** — se a 1ª mensagem vier no mesmo webhook/instante e o claim do `conversation_created` ainda não tiver propagado no Chatwoot, o `message_created` pode chegar com `meta.team` ainda null → cai em `needsClaim` e reclama (redundante, mas inofensivo via `neverError`). Risco baixo.
9. **Mensagens intermediárias do burst não persistem como `messages`** — só a última msg (cujo `body.id` entra no Upsert via Final Gate) vira linha em `messages`. O TEXTO das intermediárias entra no agregado (`message_text`), mas as ids/linhas individuais não existem no banco. Impacto em auditoria/replay. Risco baixo-médio.

---

## 7. CREDENCIAIS REFERENCIADAS (por id)
- `chatwoot` (httpHeaderAuth, id `HKjQnZUMFIs77tK7`) — Claim Team 6, Claim Team 6 on Create, Send Bubble, Fallback Reply, Confirm Opt-out.
- `supabase` (postgres, id `OlL4VlfoQCVs4XZa`) — todos os nós Postgres.
- `openai` (openAiApi, id `HetgYgmjuGiu5WMU`) — Transcribe Audio.
- `anthropic` (anthropicApi, id `BEJJve3Q6xPSO3hI`) — Haiku Extractor.
- Sub-workflows chamados: `0DrLHqMpX4m9dsbH` (MARIANA_Agent), `IEwWtUlgZb98zZnQ` (MARIANA_Tool_Chatwoot_Sync — usado por Apply Opt-out Label e Mirror Profile).
- errorWorkflow do settings: `Kmdx9C76KtORuOFh`.
