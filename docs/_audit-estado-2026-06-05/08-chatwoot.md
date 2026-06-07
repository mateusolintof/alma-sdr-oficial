# Auditoria de Estado — Chatwoot (vivo)

**Data:** 2026-06-05
**Fonte:** Chatwoot vivo via REST API, account 1 (`https://chat.almaconvert.com.br`)
**Token usado:** `u15XYNs7…` — **role = `agent`** (confirmado em `/profile`). Isto limita endpoints admin (ver §6).
**Método:** Apenas GET. Retornos capturados verbatim e resumidos com fidelidade.

---

## 0. Limitação de acesso (ler primeiro)

O token de API disponível (`CHATWOOT_API_KEY` em `.claude/CREDENCIAIS.md`) pertence ao usuário **id 4 "Mariana"**, e-mail `mateusolintof@gmail.com`, com **`role: agent`** (não administrator). Confirmado:

```json
// GET /api/v1/profile
{"access_token":"u15XYNs7…","account_id":1,"available_name":"Mariana ","email":"mateusolintof@gmail.com","id":4,
 "role":"agent","accounts":[{"id":1,"name":"ALMA Convert","role":"agent","permissions":["agent"]}]}
```

**Consequência:** os endpoints `/webhooks` e `/automation_rules` exigem role administrator e retornam **HTTP 401 `"You are not authorized to do this action"`**. Não há token admin do Chatwoot nas credenciais do projeto. Onde o dado admin não pôde ser lido diretamente, foi feito cross-check pela ponta n8n (workflow vivo) — ver §6.

---

## 1. Teams — `GET /accounts/1/teams` → HTTP 200

| id | name | description | allow_auto_assign | is_member (do token) |
|----|------|-------------|-------------------|----------------------|
| 6 | `mariana sdr` | (vazia) | true | **true** |
| 7 | `atendimento marco` | (vazia) | true | false |
| 8 | `acompanhamento` | `leads em follow-up passivo / pós-call / agendados` | true | false |
| 9 | `desqualificados` | (vazia) | true | false |

Confirma o mapa de gate da IA: **6 = Mariana atua**; 7 / 8 / 9 = IA desliga. Apenas o team 6 tem o usuário-token como membro (coerente com a Mariana operar via team 6).

> `/teams/{id}/members` não foi coletado por ser opcional e não impactar o gate; pode ser puxado depois se necessário.

---

## 2. Inboxes — `GET /accounts/1/inboxes` → HTTP 200

**Há exatamente 1 inbox configurada.**

| id | name | channel_type | provider | phone | callback_webhook_url |
|----|------|--------------|----------|-------|----------------------|
| 4 | `Whatsapp api` | `Channel::Whatsapp` | `whatsapp_cloud` | `+5571927480458` | `https://chat.almaconvert.com.br/webhooks/whatsapp/+5571927480458` |

- Confirma **WhatsApp Cloud nativo** (`provider: whatsapp_cloud`) no inbox **4** — bate com o doc e com `CHATWOOT_INBOX_ID=4`.
- **NÃO existe inbox Instagram** no momento (só a do WhatsApp). O canal DM Instagram previsto na visão macro ainda não está provisionado no Chatwoot.
- `enable_auto_assignment: true`; `working_hours` seg–sex 09:00–17:00 (mas `working_hours_enabled: false`); `timezone: UTC`; `allow_messages_after_resolved: true`; `lock_to_single_conversation: false`.
- `hmac_mandatory: null` → coerente com "Chatwoot não assina webhooks / HMAC removido".

### 2.1 Templates HSM aprovados no inbox (vêm junto no payload do inbox)

Todos `status: APPROVED`, `language: pt_BR` (exceto `hello_world` en_US), `parameter_format: POSITIONAL`:

| HSM id | name | category | params |
|--------|------|----------|--------|
| 1021090430262126 | `confirmacao_agendamento` | UTILITY | {{1}}nome {{2}}data {{3}}horário {{4}}link |
| 1543291784120934 | `lembrete_call` | UTILITY | {{1}}nome {{2}}horário {{3}}link |
| 2135787387272688 | `followup_d1` | MARKETING | {{1}}nome |
| 984388491003809 | `followup_d3` | MARKETING | {{1}}nome |
| 1365858078937609 | `followup_d7` | MARKETING | {{1}}nome |
| 1763814034601932 | `followup_mensal` | MARKETING | {{1}}nome |
| 2087024198879687 | `boas_vindas_inbound` | MARKETING | {{1}}nome |
| 1933217163931954 | `hello_world` | UTILITY (en_US) | sample Meta |

Cobre a cadência D+1/D+3/D+7/mensal + confirmação/lembrete de call + boas-vindas inbound (formulário). Todos aprovados.

---

## 3. Labels — `GET /accounts/1/labels` → HTTP 200

15 labels (todas `show_on_sidebar: true`):

| id | title | description | color |
|----|-------|-------------|-------|
| 42 | `mariana_ativa` | Mariana qualificando | #1f93ff |
| 43 | `qualificado` | ICP qualificacao completa | #6bac1b |
| 44 | `agendado` | Call agendada | #6bac1b |
| 45 | `handoff_done` | Pos-handoff Marco | #e8a700 |
| 46 | `ai_disabled` | Forcar Mariana NAO responder | #ff6e2c |
| 47 | `atendimento_humano` | Marco assumiu manualmente | #ff6e2c |
| 48 | `opt_out` | Lead pediu parar | #c0392b |
| 49 | `compliance_hold` | Conteudo sensivel | #c0392b |
| 50 | `unqualified` | Nao e ICP | #8c8c8c |
| 51 | `pos_call` | Pos-call trigger NPS | #9c4afa |
| 52 | `nurture` | Lead frio cadencia longa | #00a0b0 |
| 53 | `escalation_price` | Pediu condicao fora alcada | #e8a700 |
| 54 | `handoff_marco` | Handoff aguardando Marco | #e8a700 |
| 55 | `lead_request` | Lead pediu humano | #e8a700 |
| 56 | `proposta_enviada` | Proposta enviada | #9c4afa |

Notas de coerência com o gate-por-team: as labels `ai_disabled` (46) e `agendado` (44) são exatamente as citadas no handler `conversation_updated` do workflow vivo (side-effects de label). As labels são **observabilidade/CRM**, não o gate (o gate é o team) — mas o fluxo aplica/lê algumas delas no handoff.

---

## 4. Custom Attribute Definitions (CRÍTICO) — `GET /accounts/1/custom_attribute_definitions` → HTTP 200

**Total: 11 definições. TODAS são `attribute_model: conversation_attribute`. Há ZERO `contact_attribute` definidos.**

Todas com `attribute_display_type: text`, `attribute_description: "Perfil do lead (Mariana)"`, criadas em 2026-06-05T01:41.

| id | attribute_key | display_name | model | type |
|----|---------------|--------------|-------|------|
| 18 | `negocio` | Negócio | conversation_attribute | text |
| 19 | `objetivo` | Objetivo | conversation_attribute | text |
| 20 | `dor` | Dor / problema | conversation_attribute | text |
| 21 | `situacao_atual` | Situação atual | conversation_attribute | text |
| 22 | `faturamento` | Faturamento | conversation_attribute | text |
| 23 | `timeline` | Timeline | conversation_attribute | text |
| 24 | `decisor` | Decisor | conversation_attribute | text |
| 25 | `objecoes` | Objeções | conversation_attribute | text |
| 26 | `nivel_marketing` | Nível de marketing | conversation_attribute | text |
| 27 | `instagram` | Instagram | conversation_attribute | text |
| 28 | `cidade` | Cidade | conversation_attribute | text |

**Implicação de arquitetura (importante):** o canal pelo qual `lead_facts` aflora pro Marco é **custom attribute de CONVERSA**, não de contato. Ou seja, os dados do lead vivem por conversa, não persistem no contato entre conversas distintas. Se o extrator/sync escreve em escopo de contato (`contact_attribute`), **não há definição correspondente** e o dado não apareceria nesses campos. Vale auditar o `MARIANA_Tool_Chatwoot_Sync` para confirmar que ele faz PATCH em `conversations/{id}/custom_attributes` (e não no contato). O conjunto de 11 chaves bate exatamente com o lead_facts descrito no CLAUDE.md (negócio, objetivo, dor, faturamento, decisor, instagram, cidade + situacao_atual, timeline, objecoes, nivel_marketing).

---

## 5. Automation Rules / Macros / Agent Bots

### 5.1 Automation rules — `GET /accounts/1/automation_rules` → **HTTP 401** (não autorizado; role agent)
Não foi possível ler diretamente. **Cross-check indireto:** o painel de integrações (`/integrations/apps`, legível) e a ausência de qualquer agent bot (§5.3) sugerem que o roteamento é feito pelo n8n + team, não por automation rules nativas. **Não confirmado** se existe alguma automation rule oculta — requer token admin. Registrado como gap.

### 5.2 Macros — `GET /accounts/1/macros` → HTTP 200 → `{"payload":[]}`
**Nenhuma macro configurada.**

### 5.3 Agent Bots
- `GET /accounts/1/agent_bots` → HTTP 200 → `[]` (**nenhum agent bot na conta**).
- `GET /accounts/1/inboxes/4/agent_bot` → HTTP 200 → `{}` (**nenhum agent bot ligado ao inbox WhatsApp**).
- `GET /accounts/1/integrations/apps` → HTTP 200: lista os apps disponíveis; o app `dialogflow` está `enabled: false, hooks: []`. **Nenhum bot Dialogflow ativo.**

**Conclusão:** a IA (Mariana) **não** é um Chatwoot Agent Bot. Ela roda 100% via n8n, recebendo webhook e respondendo via API Chatwoot, gateada por team. Não há agent bot concorrente que pudesse interferir.

---

## 6. Webhooks (CRÍTICO p/ H2) — VEREDITO

### 6.1 Leitura direta da subscription Chatwoot — bloqueada
- `GET /accounts/1/webhooks` → **HTTP 401** "You are not authorized to do this action" (exige admin).
- `GET /accounts/1/integrations/webhooks` → HTTP 404 (rota não existe nessa versão).
- `GET /accounts/1/integrations/apps` → HTTP 200: o app `webhook` aparece **`enabled: true`** porém com **`hooks: []`**.
  - **Atenção à interpretação:** esse `hooks: []` é o conjunto de hooks do *integration-app* (estilo Dialogflow/app), **não** a coleção de webhooks de saída (`/webhooks`) que dispara `message_created`/`conversation_created` pro n8n. Portanto `hooks: []` **não prova** que não há webhook de saída — a coleção real está atrás do 401. **A lista exata de `subscriptions` da subscription Chatwoot NÃO pôde ser lida com este token.**

### 6.2 Cross-check pela ponta n8n (fonte de verdade do receptor) — workflow VIVO
Workflow `MARIANA_Inbound_Chatwoot` (id `LscWE6oIDXmHEByT`), **`active: true`**, `updatedAt: 2026-06-05T12:35:28Z`, via `get_workflow_details`:

- **Webhook receptor:** node `Webhook Chatwoot`, `POST`, path `mariana-inbound-chatwoot`, response imediato (onReceived).
  URL de produção: `https://alma.hook.n8n.almaconvert.com.br/webhook/mariana-inbound-chatwoot`.
- **Node "Route by Event" (switch)** roteia explicitamente **4 eventos** (campo `$json.event`):
  1. `message_created`  → `Is Audio?` (pipeline principal do agente)
  2. `conversation_updated` → `Handle conversation_updated` (side-effects de label)
  3. `message_updated` → `Delivery Failed?` (detecção de falha de entrega)
  4. **`conversation_created`** → **`Claim Team 6 on Create`** (reivindica o team 6 = põe a Mariana em posse ao criar a conversa)

**Portanto, do lado do n8n, o handler de `conversation_created` JÁ EXISTE, está fiado e ATIVO** — e seu efeito é exatamente "Claim Team 6 on Create" (o comportamento que H2 precisa).

### 6.3 Veredito explícito (H2)

| Evento | n8n está pronto p/ receber? | Chatwoot está assinando (envia)? |
|--------|------------------------------|----------------------------------|
| `message_created` | **SIM** (roteado) | **NÃO VERIFICÁVEL com token agent** — mas o fluxo opera em produção hoje recebendo mensagens, então de fato deve estar assinado (evidência operacional indireta) |
| `conversation_updated` | **SIM** (roteado) | **NÃO VERIFICÁVEL com token agent** |
| `message_updated` | **SIM** (roteado) | **NÃO VERIFICÁVEL com token agent** |
| **`conversation_created`** | **SIM** (roteado → "Claim Team 6 on Create") | **❓ NÃO VERIFICÁVEL com token agent — É EXATAMENTE O QUE PRECISA SER CONFIRMADO** |

**Resposta direta às perguntas do brief:**
- `conversation_created` está assinado no Chatwoot? → **INDETERMINADO por API com o token disponível** (a coleção `/webhooks` exige admin e deu 401). O que é fato: o **n8n está 100% preparado e ativo** para tratá-lo (claim team 6). O bloqueio de H2 é puramente confirmar/ativar a subscription do lado Chatwoot.
- `message_created` está assinado? → **Não confirmável por API**, porém há **evidência operacional** de que sim (o fluxo de mensagens funciona em prod).
- `conversation_updated` está assinado? → **Não confirmável por API** (mesmo motivo).

**Como destravar (recomendação):** obter um **token de administrador** do Chatwoot e rodar `GET /accounts/1/webhooks` para ler o array `subscriptions` de cada webhook cadastrado, confirmando se `conversation_created` consta. Alternativa sem API: abrir Chatwoot UI → Configurações → Integrações → Webhooks (requer login admin). Sem isso, H2 não pode ser fechado só com leitura.

---

## 7. Amostra real de conversas — `GET /accounts/1/conversations?status=all&per_page=5` → HTTP 200

```json
{"data":{"meta":{"mine_count":0,"assigned_count":0,"unassigned_count":0,"all_count":0},"payload":[]}}
```

**`all_count: 0` — nenhuma conversa visível para este token.** Cross-checks:
- `GET /conversations/meta` → todos os contadores 0.
- `GET /conversations?assignee_type=unassigned` → 0.
- `GET /conversations?status=open` → 0.
- `GET /contacts` → `{"meta":{"count":0},"payload":[]}` (**0 contatos**).

**Não foi possível mostrar team-de-posse + custom_attributes na prática**, porque não há conversas/contatos retornados a este token. Duas leituras possíveis (não desambiguáveis sem admin):
1. A conta realmente ainda não tem conversas/contatos persistidos (ambiente novo / recém-configurado — as custom attr defs foram criadas em 2026-06-05).
2. As conversas existem mas não estão atribuídas/visíveis a este agente e o token agent não enxerga o "all" real (em algumas versões o `all` do agente respeita visibilidade por inbox/atribuição).

Dado que `/contacts` também volta 0 e os contadores `meta` (que costumam ser globais por conta) estão zerados, a hipótese (1) — **conta ainda sem tráfego real persistido** — é a mais provável. Registrado como gap a confirmar com token admin.

---

## 8. Resumo executivo / gaps

**Confirmado:**
- Teams 6/7/8/9 exatamente como o gate espera (6 = Mariana; é a única da qual o token é membro).
- 1 inbox: **WhatsApp Cloud nativo (id 4, +5571927480458)**. **Sem inbox Instagram ainda.**
- 8 HSMs aprovados cobrindo agendamento/lembrete/D1-D3-D7-mensal/boas-vindas.
- 15 labels de CRM/observabilidade (incl. `ai_disabled`, `agendado` usadas pelo handler de label).
- **11 custom attributes, TODAS de CONVERSA** (zero de contato) — canal de lead_facts → Marco é escopo de conversa.
- **Sem agent bot, sem macro** — IA é puramente n8n + team gating.
- n8n receptor **ativo** com handler `conversation_created` → "Claim Team 6 on Create" pronto.

**Gaps (exigem token ADMIN do Chatwoot):**
1. **[H2] Lista de `subscriptions` dos webhooks** — confirmar se `conversation_created` (e `message_created`, `conversation_updated`) estão de fato assinados. **401 com token agent.** Este é o item mais importante e ficou em aberto.
2. **Automation rules** — não lidas (401). Confirmar se há alguma regra nativa que possa conflitar com o gate-por-team.
3. **Amostra de conversa real** (team-de-posse + custom_attributes preenchidos) — 0 conversas retornadas ao token agent; provavelmente conta sem tráfego persistido, a confirmar com admin.

**Ações sugeridas:** providenciar token admin Chatwoot → reexecutar `/webhooks` e `/automation_rules` e um `/conversations?status=all` para fechar H2 e validar lead_facts na prática.
