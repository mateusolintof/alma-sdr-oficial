# Exploração Completa do Projeto ASX — Mapeamento Técnico × Negócio

> Documento descritivo gerado a partir de leitura node-by-node de TODOS os workflows (06, 07, 02, 02A–D, 03, 04, 05, 08) e de TODAS as 11 tabelas do Supabase (CSV exports). Objetivo: descrever **como o fluxo funciona** — variáveis que passam, papel de cada node, como o estado anda entre serviços e tabelas. Cada afirmação tem evidência no JSON/CSV.
>
> **Nota arquitetural:** o ASX usa **Evolution API** para enviar/receber WhatsApp. O Chatwoot é usado como destino de roteamento humano (team/inbox) e como fonte do webhook de espelhamento (WF04). Na Mariana o transport é o Chatwoot — é a principal diferença mecânica entre os dois ao comparar os fluxos.

---

## 0. Visão de 1 parágrafo

ASX é uma esteira **Facebook Lead Ads → validação/enriquecimento de CNPJ → classificação em Path 1/2/3 → primeira mensagem proativa → conversa com agente IA (João) → handoff para vendedor humano**. A "inteligência de destino comercial" é determinística e vive em SQL/Code; a IA conduz a conversa dentro do path já decidido. O estado do lead é carregado **entre serviços** por 3 chaves: `telefone` (normalizado 13 dígitos BR), `fb_leads.id` (uuid interno) e `chatwoot_conversation_id`. O desligamento da IA após handoff é feito por uma flag no Supabase (`leads.qualified_at`), não pelo team do Chatwoot.

---

## 1. Os dois workflows principais e os serviços

| Serviço | Papel no ASX |
|---|---|
| **Meta Graph API** | Origem do lead (form do FB). WF06 busca o lead completo por `leadgen_id`. |
| **Evolution API** (`api.agenciaprospect.space`, instância `ASX_SDR`) | Transport de WhatsApp: envia 1ª msg (WF06), recebe inbound (WF07 webhook), envia respostas do agente e notifica vendedor (WF03/WF07). |
| **Supabase Postgres** | Persistência + memória + máquina de estado + observabilidade. |
| **Chatwoot** | (a) recebe contato/conversa criados por WF06; (b) destino do handoff humano (team + inbox); (c) emite webhook `message_created` que WF04 espelha. |
| **Redis** (`Redis ASX`) | Batching/debounce de mensagens fragmentadas por telefone (janela 10s). |
| **OpenAI** | Whisper (transcrição de áudio), GPT-4o-mini (visão/OCR de imagem), GPT-4.1-mini (cérebro dos agentes João P2/P3). |
| **CNPJá** (`api.cnpja.com`) | Enriquecimento de CNPJ (Receita). Cacheado em `companies`. |

---

## 2. WF06 — Outbound (intake + classificação + 1ª mensagem)

**ID `7LvmLJIL7CdbWpbt`.** Webhook `meta-leads` com 2 saídas: handshake GET (verify_token `asx_fb_leads_2026`) e ingestão POST.

### 2.1 Pipeline de decisão (ordem real)
1. **Acknowledge FB Event** → 200 imediato (Meta exige ack rápido).
2. **HTTP Request** → `GET graph.facebook.com/v25.0/{{leadgen_id}}?access_token=…` (o webhook só traz o id; as respostas do form vêm aqui).
3. **Extract Form Fields** (Code) → fuzzy-match dos campos do form, normaliza para canônicos: `nome, email, telefone_raw, perfil, volume_faixa, cnpj_raw, estado_envio`. `facebook_lead_id` é a **chave de idempotência** (ON CONFLICT em todo INSERT em `fb_leads`).
4. **Normalize Phone** (Code) → `telefone` = `55+DDD+9dígitos` (13). É o alvo do WhatsApp E a chave de busca de contato no Chatwoot. `phone_valid` faz o gate.
5. **Clean CNPJ** → `cnpj` (só dígitos) + `cnpj_length`. Gate "CNPJ 14 Dígitos?".
6. **02A Company Enrich** (sub-workflow) → valida/enriquece CNPJ. Gate "CNPJ Valid?" usa `$json.valid`.
7. **Classify Lead** (Code) → **o motor de classificação** (ver 2.2).
8. **Save fb_lead** (Postgres) → INSERT … `ON CONFLICT (facebook_lead_id) DO UPDATE … RETURNING id`. Esse `id` (uuid) é a cola que WF07/WF03 usam.
9. **Search/Create Chatwoot Contact** → por telefone; cria com `custom_attributes` (`fb_form_perfil/volume/estado/cnpj`, **`lead_path`**) e `phone_number=+telefone`.
10. **Create Conversation** → `POST /conversations {inbox_id:1, contact_id, status:open}` → `conversation_id`.
11. **IF Path == 3** → ramo qualificado vs ramo distribuidor.

### 2.2 Regra de classificação (verbatim do Code `Classify Lead`)
```
volume_numerico: Abaixo de 2.000→1500 · Entre 2.000 e 4.000→3000 · Entre 4.000 e 10.000→7000 · Acima de 10.000→12000 · else 0
N/NE = AC AM AP PA RO RR TO  +  AL BA CE MA PB PE PI RN SE

if volume_numerico < 4000            → path=2  reason='Volume < R$4000 - distribuidor'
else if isNNE                        → path=3  reason='Qualificado: volume >= 4k + N/NE'
else                                 → path=2  reason='Volume >= 4k mas fora N/NE - distribuidor'
```
Path 1 (desqualificado) nunca sai do Classify — só dos gates de telefone/CNPJ a montante (`status='disqualified_cnpj'`).

### 2.3 Onde o estado é gravado (essencial para o WF07 reencontrar o lead)
- **`fb_leads`**: `path, path_reason, volume_numerico, cnpj_valido, razao_social, nome_fantasia, cnae, cnpj_city, cnpj_state, status('contacted'/'disqualified_cnpj'), agent_type('distributor_agent'|'qualified_agent'), chatwoot_contact_id, chatwoot_conversation_id, first_message_sent_at, distributors_recommended (só P2)`.
- **Chatwoot contact custom_attributes**: `lead_path` (`distributor`/`qualified`) + os `fb_form_*`. Gravados na criação do contato.
- **Chatwoot labels**: `["fb_lead","path_distributor"]` ou `["fb_lead","path_qualified"]`.
- **Supabase `events`**: `workflow_success` (heartbeat), `invalid_phone`.

A 1ª mensagem do WF06 sai pela Evolution (`sendText`), com o `number` = telefone normalizado e `text` = mensagem composta no Code.

---

## 3. WF07 — Inbound (cérebro conversacional + roteamento de agente)

**ID `hGsfyVT8TPWau6RH`.** Webhook `asx-sdr` recebe da **Evolution**.

### 3.1 Pipeline
1. **Extrair Campos / Normaliza Payload** → `phone` (re-normaliza para 13 díg.), `msgId`, `fromMe`, `conversation`, `messageType`, `chatwootConversationId`/`chatwootInboxId` (carregados como metadado p/ o handoff), `data` (carrega base64 de mídia).
2. **IF Lead Message** → `!fromMe` (não responde às próprias mensagens).
3. **Switch Message Type** → texto / imagem / áudio / documento, convergindo em `Extract Text`.
   - **Áudio**: base64 → `audio.ogg` → **Whisper** (`Transcribe Audio`) → vira texto.
   - **Imagem**: base64 → `Analyze Image` (gpt-4o-mini, prompt de visão devolve `{tipo, descricao, campos:{cnpj,razao_social,…}}`) → vira texto. (Serve para NF/cartão CNPJ que o P3 pede.)
4. **Redis batching (debounce 10s)** — ver 3.5.
5. **Lookup Lead Path** (Postgres) — **o roteador-cérebro**, ver 3.2/3.3.
6. **Switch Lead Type** → `Notify Vendor` | `João P2` | `João P3` | (fallback vazio).
7. Resposta do agente → `Format AI Output` (quebra em bolhas por `\n\n`) → loop com `Presence Composing` (typing) → `Send WhatsApp` (Evolution) com pacing de 2s.

### 3.2 Como o WF07 sabe se o lead já foi qualificado / já teve handoff
O nó **`Lookup Lead Path`** roda UMA query com 2 CTEs:

```sql
WITH qualified_check AS (             -- lead JÁ entregue a vendedor?
  SELECT l.id AS lead_id, l.qualified_at, a.name AS vendedor_nome, a.phone AS vendedor_whatsapp
  FROM contacts c
  JOIN leads l        ON l.contact_id = c.id
  JOIN assignments asn ON asn.lead_id = l.id
  JOIN agents a       ON a.id = asn.assignee_id
  WHERE (c.phone = $1 OR <variantes 12/13 díg>) AND l.qualified_at IS NOT NULL
  ORDER BY l.qualified_at DESC LIMIT 1
),
fb_check AS (                         -- lead conhecido do fluxo?
  SELECT id AS fb_lead_id, path, agent_type, status, nome, cnpj, perfil,
         volume_faixa, volume_numerico, estado_envio, …, chatwoot_conversation_id, telefone
  FROM fb_leads
  WHERE (telefone = $1 OR <variantes>) AND status NOT IN ('disqualified_cnpj','disqualified_policy')
  ORDER BY created_at DESC LIMIT 1
)
-- lead_type:
CASE
  WHEN qualified_check.lead_id IS NOT NULL THEN 'already_qualified'
  WHEN fb_check.fb_lead_id   IS NOT NULL THEN COALESCE(fb_check.agent_type,'unknown')
  ELSE 'unknown'
END
```
- **"Já qualificado" = existe `leads.qualified_at IS NOT NULL` + linha em `assignments` ligada a `agents`.** Isso vence tudo → `lead_type='already_qualified'`.
- **"Lead conhecido do fluxo" = existe `fb_leads` com `status` não-desqualificado.** O `agent_type` desse fb_lead diz qual agente roda.
- `$1` é o telefone. O match é fuzzy p/ resolver o "9º dígito" brasileiro (compara o nº cru, o 12→13 e o 13→12).

### 3.3 Roteamento P2 vs P3
**`Switch Lead Type`** sobre `lead_type` (= `fb_leads.agent_type`):

| Saída | Condição | Destino |
|---|---|---|
| 0 | `already_qualified` | **Notify Vendor** (Evolution → WhatsApp do vendedor; IA não roda) |
| 1 | `distributor_agent` | **João P2** (agente distribuidor) |
| 2 | `qualified_agent` | **João P3** (agente qualificador/venda direta) |
| 3 (fallback) | `unknown` / qualquer outro | nada (dead-end) |

**Lead desconhecido** (número que não veio do fluxo): cai no fallback vazio → mensagem não é respondida (fica só `Log User Message`). É a "Exceção 5" do negócio (número focado no universo dos leads captados).

### 3.4 Como a IA para de responder após o handoff
- Não há checagem de team do Chatwoot, status da conversa, assignee, label ou custom attribute no WF07.
- O gate é o Supabase: quando `leads.qualified_at` está preenchido (escrito pelo WF03 no handoff) + existe `assignments→agents`, toda mensagem futura daquele telefone bate em `qualified_check`, vira `already_qualified`, e o `Switch` desvia para **Notify Vendor** em vez de João P2/P3.
- O team/inbox do Chatwoot serve para o humano ver a conversa na fila certa. O texto "Continue o atendimento no Chatwoot" enviado ao vendedor é instrução para o humano.
- O bloqueio estrutural via `qualified_at` age a partir da próxima mensagem inbound; no mesmo turno em que `finalize` roda, o agente segue a instrução do prompt ("NÃO RESPONDER MAIS").

### 3.5 Batching no Redis
`Redis Push (RPUSH lista=telefone)` → `Wait 10s` → `Redis Get` → `Parse Redis Batch` (junta todos os `.message` com `\n`, OR de has_image/has_document) → `IF Last Message` (só a execução cujo `msgId` é o **último** da lista segue; as anteriores param em No Op) → `Redis Delete`. Chave = o próprio telefone. Limpeza pelo Delete. Razão: lead manda 3 bolhas → 1 resposta consolidada.

### 3.6 Memória
- **LangChain Postgres Chat Memory** (`n8n_chat_histories`, `contextWindowLength:25`), **sessão por path+telefone**: `distributor_<phone>` (P2) e `qualified_<phone>` (P3). P2 e P3 têm sessões separadas.
- **Audit paralelo** em `ia_messages` (`Log User Message`/`Log Assistant Message`), `session_id = phone`.
- O **contexto de negócio** (nome, empresa, CNPJ, perfil, volume, região, distribuidores recomendados) é injetado direto no systemMessage de cada agente a partir do `Lookup Lead Path`.

### 3.7 Os agentes e suas tools
- **João P2 (distributor_agent)** — gpt-4.1-mini, temp 0.3. Papel: tirar dúvidas sobre distribuidores já recomendados. Tools: `set_label_p2` (→ WF02), `log_event_p2` (→ WF02C), `find_distributors_p2` (→ WF02D).
- **João P3 (qualified_agent)** — gpt-4.1-mini, temp 0.3. Fluxo de 3 etapas: confirmar dados → "já compra ASX na região?" → pedir 2 NFs → handoff. Tools: `score_lead_p3` (→ WF02B), `finalize_p3` (→ **WF03**), `set_label_p3`, `log_event_p3`.
- **`finalize_p3`**: campos **pré-preenchidos** do contexto (`phone, nome, empresa, cnpj, perfil, uf_atuacao, volume, chatwoot_conversation_id, source='facebook_form'`) + **inferidos via `$fromAI`** (`score, class, priority, ja_compra_asx_regiao, fornecedor_asx_regiao, nfs_enviadas, empresa_recente`).

---

## 4. WF03 — Finalize-Handoff (a transferência da conversa)

**ID `OvvMcnq571vIb9bK`.** Chamado pela tool `finalize` do João P3. Execução linear de 10 nós.

### 4.1 Como a conversa é transferida no Chatwoot (em termos de variáveis)
São **dois mecanismos distintos**, em sequência:

**(a) API — atribuição de TEAM** (nó `Transfer Conversation`):
```
POST /api/v1/accounts/1/conversations/{{chatwoot_conversation_id}}/assignments
body: { "team_id": {{ Pick Agent.team_id }} }
```
- `chatwoot_conversation_id` vem do payload da tool (carregado lá do WF06 → fb_leads → Lookup → finalize).
- `team_id` vem da coluna `agents.team_id` do vendedor escolhido.
- Não envia `assignee_id` — atribui ao *team*.

**(b) SQL — MOVE de INBOX** (nó `Move to Vendor Inbox`, credencial **Chatwoot Postgres**):
```sql
UPDATE conversations SET inbox_id = $1 WHERE id = $2
-- $1 = agents.inbox_id (Pick Agent) ; $2 = chatwoot_conversation_id
```
- Escreve no banco do Chatwoot (a troca de inbox de uma conversa é feita por UPDATE direto na tabela `conversations`).

**Diferença:** (a) coloca a conversa na fila do *team* do vendedor; (b) reparenteia a conversa para a *inbox* daquele vendedor. Ambos definem **onde o humano vê** a conversa.

### 4.2 O que silencia a IA (escrito aqui, lido no WF07)
Dois INSERTs no Supabase:
- **`Persist Lead`** grava `leads … qualified_at = NOW()`.
- **`Create Assignment`** grava `assignments(lead_id, assignee_id = agents.id, assigned_at=NOW())`.

Esses dois fatos são exatamente o que o `qualified_check` do WF07 lê → na próxima mensagem o lead vira `already_qualified` e a IA não roda.

### 4.3 Round-robin (escolha do vendedor) — nó `Pick Agent`
```sql
SELECT a.id AS agent_id, a.name, a.phone, a.inbox_id, a.team_id
FROM agents a
LEFT JOIN assignments asn ON asn.assignee_id = a.id
GROUP BY a.id, …
ORDER BY COUNT(asn.lead_id) ASC, a.id ASC
LIMIT 1
```
Menos-carregado vence: ordena por `COUNT(asn.lead_id) ASC`, desempate `a.id ASC`. Conta assignments do histórico. Todo `agents` é candidato.

### 4.4 Persistência em `leads`
Colunas gravadas: `contact_id`(upsert contacts.phone), `company_id`(upsert companies.cnpj), `perfil, regiao, volume, score::INT, class, priority, qualified_at=NOW(), source, ja_compra_asx_regiao, fornecedor_asx_regiao, nfs_enviadas(bool), empresa_recente(bool)`.
- `fb_lead_id` não está entre as colunas do INSERT.
- `customer_relation` e `motivo_handoff` não estão no INSERT; `ja_compra_asx`/`fornecedor_atual` chegam no payload e vão para o texto de notificação do vendedor.

### 4.5 Notificação do vendedor (`Notify Vendor`)
`POST` Evolution `sendText` para `agents.phone` do vendedor escolhido. Texto inclui: flag de origem (form FB), `nome, empresa, regiao, +phone, class` (rótulo "Score:" mostra a classe), linha de relação ASX (`ja_compra_asx`/`fornecedor_atual`), status de NF.

### 4.6 Contrato de retorno ao agente
`{ status:"success", lead_id, assigned_to, conversation_id }`. Erro de node vai para o errorWorkflow (WF05).

---

## 5. Sub-workflows callable (tools dos agentes)

| WF | Tool | Input | O que faz | Output |
|---|---|---|---|---|
| **02** | `set_label` | `phone, labels` | busca contato Chatwoot por telefone → `POST /contacts/{id}/labels` (define o set de labels) → grava `events('label_added')` | `{success, labels, contact_id}` ou `{success:false, error:'contact_not_found'}` |
| **02A** | `company_enrich` | `cnpj` | **cache-first**: SELECT `companies` → se miss, `GET api.cnpja.com/office/{cnpj}` → UPSERT `companies` | `{cnpj, razao_social, nome_fantasia, cnae, city, state, valid, source}` |
| **02B** | `score_lead` | `cnpj, perfil, uf_atuacao, volume` | pura computação (sem DB/API) | `{qualified, reason, score, class, priority}` |
| **02C** | `agent_log` | `phone, event_type, data` | INSERT `events('agent_log')` | `{success:true}` |
| **02D** | `find_distributors` | `estado_uf, cidade` | SELECT `distributors` WHERE uf+ATIVADO+Brasil, prioriza cidade igual, LIMIT 3 | `{distributors[], count, message, found}` |

### 5.1 Fórmula do `score_lead` (02B) — verbatim
- Parse volume BR: pega 1º número, remove `.` (milhar), `,`→`.`.
- Gates (TODOS): `cnpj.length==14` **E** UF em N/NE **E** `volume>=4000`. Falhou qualquer um → `{qualified:false, score:0, class:'desqualificado', priority:'none'}`.
- Qualificado: base 50; +20 se vol≥8000 / +10 se ≥5000; +10 perfil revenda|loja; +10 CNAE em `[4530,4541,4542,4661,4673,4674,4742,4754]`; +5 empresa ≥5 anos. `min(100)`.
- `≥80`→quente/urgent · `≥60`→morno/high · else frio/medium.

### 5.2 02D — retorno de zero resultado
`distributors[]` vazio (`count:0, found:false`) e `message` preenchida: `'Nenhum distribuidor encontrado neste estado. Estamos expandindo nossa rede!'`.

---

## 6. Workflows auxiliares

### 6.1 WF04 — Chatwoot Message Logger (espelha conversa do vendedor)
- Webhook `chatwoot/messages`, filtra **só `message_created`**.
- `Normalize Message` define `direction` (`incoming`→inbound, else outbound) e **`role`** (`incoming`→`user`; outgoing com `sender.type==='user'`→**`vendor`**; senão→`assistant`). É assim que distingue humano-vendedor de bot.
- **Filtro de lead qualificado** = `Check Lead Qualified`: JOIN `contacts→leads→assignments→agents` com `leads.qualified_at IS NOT NULL`. Sem linha → No Op.
- Grava em **`messages`** (tabela diferente de `ia_messages`) com `inbox='VENDEDOR'`. Ou seja: `ia_messages`=conversa do bot; `messages`=thread do vendedor humano pós-handoff.

### 6.2 WF05 — Error Logger
- `Error Trigger` (global). INSERT `events('infra_error', {workflow_id, workflow_name, execution_id, last_node, error_message, error_stack, retry_of})`. É o `errorWorkflow` dos demais.

### 6.3 WF08 — Health Check (cron 50min)
Pinga Evolution (`fetchInstances`, espera `ASX_SDR` `connectionStatus:'open'`) + Chatwoot (`contacts/search?q=healthcheck`), lê execuções de WF06/WF07 via API n8n, e roda 4 snapshots SQL:
- **Lead Health**: `stale_pending` (>10min em pending) e `stale_missing_first_message` (path 2/3 sem `first_message_sent_at`).
- **Message Health**: latência user→assistant em fb_leads ainda abertos (`overdue_reply` 10–60min; `stale_unreplied` >60min). Normaliza 9º dígito p/ casar `fb_leads.telefone`×`ia_messages.phone`.
- **Workflow Signal**: heartbeat de `workflow_success` WF06/WF07 + `infra_error` 24h.
- **Handoff Health**: escada `issue` p/ Path 3 — `sem_lead` → `sem_assignment` → `sem_evento_handoff` → `sem_resposta_assistente`, cada um cruzando `fb_leads` com `leads`/`assignments`/`events`.

---

## 7. As 11 tabelas do Supabase (modelo de dados)

### 7.1 Grafo de relacionamento
```
fb_leads (intake + state machine: path/status/agent_type)
  ├─ id ← distributor_recommendations.fb_lead_id → distributors.id
  ├─ id ← leads.fb_lead_id  (backlink nullable)
  ├─ cnpj  ≈ companies.cnpj (cache CNPJ)
  └─ telefone ≈ contacts.phone ≈ ia_messages.phone ≈ sufixo de n8n_chat_histories.session_id

leads (lead comercial qualificado)
  ├─ contact_id → contacts.id
  ├─ company_id → companies.id
  ├─ score/class/priority/qualified_at   ← qualified_at é o sinal lido pelo WF07 p/ não rodar a IA
  └─ id ← assignments.lead_id → assignments.assignee_id → agents.id (vendedores humanos)

events (append-only): health_check · workflow_success · infra_error · agent_log · handoff_complete · label_added
```

### 7.2 Máquina de estado em `fb_leads` (colunas que codificam o negócio)
- `path`: 1(desqualif) / 2(distribuidor) / 3(qualificado).
- `path_reason`: `Volume < R$4000…` / `Volume >= 4k mas fora N/NE…` / `Qualificado: volume >= 4k + N/NE` / `CNPJ formato invalido…`.
- `agent_type`: `distributor_agent` / `qualified_agent` / null.
- `status`: `contacted` / `pending` / `handoff_done` / `disqualified_cnpj`.
- `estado_envio` é o texto digitado pelo lead; o roteamento usa o `cnpj_state` (autoritativo da Receita).

### 7.3 `ia_messages` vs `n8n_chat_histories`
| | `ia_messages` | `n8n_chat_histories` |
|---|---|---|
| Função | audit log legível | memória de trabalho do LangChain |
| Chave | `session_id = phone` | `session_id = <agent_type>_<phone>` |
| Formato | colunas planas (`direction`,`content`) | `BaseMessage` serializado (`type:human/ai`, `tool_calls`) |
| Papéis | `user`/`assistant` | `human`/`ai` |

### 7.4 `messages` (do WF04)
Thread do vendedor humano pós-handoff, `inbox='VENDEDOR'`. Distinta de `ia_messages` (bot) e `n8n_chat_histories` (memória).

---

## 8. Respostas diretas às perguntas-exemplo

**"Quando é feita a transferência da conversa no Chatwoot, como isso é feito em termos de variáveis?"**
→ Duas operações no WF03: (a) `POST /conversations/{chatwoot_conversation_id}/assignments {team_id: agents.team_id}` e (b) `UPDATE conversations SET inbox_id=agents.inbox_id WHERE id=chatwoot_conversation_id`. Variáveis: `chatwoot_conversation_id` (carregado WF06→fb_leads→Lookup→finalize), `team_id` e `inbox_id` (da linha `agents` escolhida pelo round-robin). `assignee_id` é usado só no Supabase `assignments`.

**"O agente só responde se estiver no team setado a ele? No handoff ele não responde?"**
→ No ASX o que controla isso é o Supabase, não o team. O WF03 grava `leads.qualified_at = NOW()` + `assignments`; na próxima mensagem o `Lookup Lead Path` do WF07 retorna `already_qualified` e o `Switch` desvia para `Notify Vendor` em vez do agente. O team/inbox do Chatwoot é o roteamento visual para o humano.

**"Como é passado para o fluxo se é um lead que já foi qualificado?"**
→ Não é passado na mensagem — é descoberto por query a cada inbound. O `Lookup Lead Path` faz JOIN `contacts→leads→assignments→agents` filtrando `leads.qualified_at IS NOT NULL`. Se achar, `lead_type='already_qualified'`. O estado vive no Supabase (`leads.qualified_at`).

**Lead desconhecido?**
→ `lead_type='unknown'` → fallback do Switch sem conexão → mensagem não respondida (fica só `Log User Message`).

---

## 9. Exemplos de conversa real (transcripts)

> Reconstruídos de `ia_messages` + `n8n_chat_histories`. Mostram o fluxo conversacional acontecendo nas situações que o projeto foi desenhado para tratar. Contexto de cada lead vindo de `fb_leads`.

### 9.1 Path 3 — lead diz que já compra "ASX direto"
**`5594992122069`** (Oficina, PA, volume 4–10k, `qualified_agent`):
```
[08:10] MARIANA: Olá, Magrão Serviços! Confirmei os dados ... oficina em Redenção, PA,
                 com volume entre R$4.000 e R$10.000. Está tudo correto?
[08:27] LEAD:    Sim
[08:27] MARIANA: Ótimo! Você já compra produtos ASX de algum distribuidor na sua região?
[08:28] LEAD:    Sim
[08:28] MARIANA: De quem você costuma comprar os produtos ASX na sua região?
                 E qual o volume mensal aproximado dessas compras?
[08:40] LEAD:    Asx direto
[08:40] MARIANA: Entendi, você compra ASX direto. Como seu volume informado está entre
                 R$4.000 e R$10.000, por política interna, para manter a organização dos
                 nossos parceiros, o ideal é continuar com o fornecedor atual. Agradeço a compreensão!
```
Mostra a Etapa 2 do P3 (pergunta "já compra ASX na região?") e a regra de proteção de canal sendo aplicada à faixa 4–10k.

### 9.2 Path 2 — lead pede para comprar direto
**`5575988247363`** (Lojista, BA, volume 2–4k, `distributor_agent`, recs: Oliveira/J.C./Nuty Som):
```
[14:38] LEAD:    Fala João boa tarde irmão
[14:38] MARIANA: Boa tarde, irmão! ... Tem alguma dúvida sobre os distribuidores que te indiquei?
[14:39] LEAD:    Eu queria comprar direto com vocês ai
[14:39] MARIANA: Entendi! Para a compra direta ... Você conseguiria trabalhar com um
                 volume a partir de R$4.000 por mês?
[14:40] LEAD:    Estou abrindo o ramo de iluminação agora
[14:41] MARIANA: ... para começar, o nosso atendimento via distribuidores parceiros pode ser
                 o melhor caminho. Quer que eu te indique alguns distribuidores próximos de Biritinga, Bahia?
[14:42] LEAD:    Quero sim
[14:42] MARIANA: [lista os 3 distribuidores]
```
Mostra o P2 sondando o mínimo de R$4k e recompondo a recomendação de distribuidores quando o lead ainda não alcança o volume.

### 9.3 Path 2 — estado sem distribuidor na base
**`5595991150341`** (Lojista, RR, volume <2k, `distributor_agent`, recs vazias):
```
[09:43] LEAD:    qual pedido mínimo para revenda direto de fabrica?
[09:43] MARIANA: Para compras diretas da fábrica, trabalhamos com volumes a partir de
                 R$4.000/mês na região Norte/Nordeste. Para o seu perfil e volume, o canal
                 mais rápido e eficiente são nossos distribuidores parceiros...
[11:08] LEAD:    ja tem parceiros em roraima?
[11:08] MARIANA: Parece que tive um problema para consultar os parceiros em Roraima agora.
                 ... me diga sua cidade que verifico com mais detalhe.
[11:08] LEAD:    bo a vista - RR
[11:08] MARIANA: Estou com um problema para consultar os distribuidores em Boa Vista no momento...
```
Mostra o comportamento do `find_distributors` quando a UF não tem distribuidor ativo na base (`distributors_recommended=[]`).

### 9.4 Path 3 — lead envia NFs (caminho até o pedido de handoff)
**`5598981490738`** (Distribuidora, MA, volume 4–10k) e **`5599992191182`** (Lojista, MA, >10k): leads confirmam dados, respondem a pergunta de ASX na região e enviam imagens de notas fiscais quando o agente pede 2 NFs. Os eventos `agent_log` registram `nfs_enviadas` ("Notas fiscais recebidas do cliente ...") e, em um deles, `handoff` ("Lead ... enviou notas fiscais para cadastro."). Mostra a Etapa 3 do P3 (solicitação de NF) e a transição para o handoff.

---

## 10. Diferença mecânica ASX × Mariana (para o port)

- **Transport**: ASX envia/recebe por Evolution API; a Mariana usa o Chatwoot como transport (`POST /conversations/{id}/messages` para enviar, webhook do Chatwoot para receber). Os pontos de envio no ASX são: 1ª msg (WF06), respostas do agente (WF07), notificação do vendedor (WF03).
- **Roteamento humano**: no ASX o handoff usa `team_id` via API + `inbox_id` via UPDATE na tabela `conversations` do Chatwoot.
- **Gate da IA**: em ambos o sinal natural é a flag de qualificação no Supabase (`leads.qualified_at` + `assignments`), lida a cada inbound — não um atributo do Chatwoot.
