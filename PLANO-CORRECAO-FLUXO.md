# PLANO DE CORREÇÃO DO FLUXO — Mariana

> Estado real **verificado ao vivo em 2026-06-02** (Supabase, Chatwoot, Meta, n8n). NÃO confiar no `tasks.md` (congelado em 27/05, mente sobre o estado). Após o restart com `bypassPermissions`, executar as tasks de 1 a 11 em ordem.

## Estado real verificado (não é o que os docs dizem)

| Camada | Real |
|---|---|
| Supabase | 13 tabelas (migrations 001–012 aplicadas), enum `owner_flow` com 7 valores, `settings`=36 chaves, `rag_knowledge_base`=**43 chunks (RAG ingerido)** |
| Chatwoot | inbox **4 "Whatsapp api"** conectada (`Channel::Whatsapp`) — UMA só. Teams **6** `mariana sdr` / **7** `atendimento marco` / **8** `acompanhamento`. **Labels = ZERO** |
| Meta | 6 HSM **APROVADOS**: boas_vindas_inbound, followup_d1/d3/d7/mensal, confirmacao_agendamento, lembrete_call |
| n8n | 10 workflows publicados, 7 ativos. Calendar_Booker INATIVO |
| Tráfego real | contacts/conversations/messages/follow_ups/agendamentos = **0**. events=163 (só health_check). **Nunca atendeu lead nenhum, nem de teste.** |

### IDs úteis
- Error_Logger `Kmdx9C76KtORuOFh` · Tool_Chatwoot_Sync `IEwWtUlgZb98zZnQ` · Health_Check `Zc10Av1eOdwwUy4I`
- Calendar_Booker `h61GX5RNsEnVSlQg` · Inbound_Form `tZnvDD9D3zrgl7Ck` · Followup_Scheduler `FIA7Ft9fTdk8gtjv`
- Agent `0DrLHqMpX4m9dsbH` · Inbound_Chatwoot `LscWE6oIDXmHEByT` · TEST_Failing `Idx4OaLOey2gBsvF` · TEST_Trampoline `6ypgoptVyRGTxjOU`

### Fatos de schema (confirmados)
- `conversations.id` = **uuid**; `conversations.chatwoot_conversation_id` = **text**. ⚠️ workflows passam o chatwoot id (text) onde uuid é esperado → quebra.
- `leads`: id, contact_id, conversation_id, **origem**, qualification_score, callback_period, status, observations, created_at, updated_at
- `follow_ups`: id, lead_id, conversation_id, **tipo**, due_at, status, **template_key**, attempt_count, **last_error**, sent_at...
- settings tem: chatwoot_url, chatwoot_account_id, chatwoot_inbox_whatsapp_id, chatwoot_inbox_instagram_id, chatwoot_webhook_hmac_secret, google_calendar_id/_event_duration_minutes/_buffer_minutes/_lookahead_days, team_mariana_ativa_id, team_atendimento_humano_id, team_acompanhamento_id

---

## BUGS REAIS achados no código dos workflows (lidos do n8n ao vivo)

### MARIANA_Inbound_Chatwoot (`LscWE6oIDXmHEByT`)
1. **HMAC falso**: nó "Validate HMAC" hardcoda `signatureValid: true` — nunca valida assinatura. Gate de segurança é fake.
2. **Bug de identidade**: "Call MARIANA_Agent" passa `conversation_id ← chatwoot_conversation_id` (text), mas o Agent espera o uuid interno. Deve passar `$json.conversation_id` (uuid retornado pelo Upsert).
3. **Sem Redis batching** (D14 ausente) — N mensagens rápidas = N invocações do agente.
4. **Sem tratamento de mídia** — só texto. Áudio (sem `content`) vira string vazia; falta Whisper, falta switch de imagem/compliance.
5. **conversation_updated é beco sem saída** — "Handle conversation_updated" só retorna json; não trata `pos_call` nem `ai_disabled`.
6. **inbox_id mágico** — assume `inbox_id === 2` = instagram; o WhatsApp real é 4. Tirar do hardcode → settings.
7. **Sem opt-out determinístico** (depende do agente; spec pede gate antes do LLM).
8. **Resposta só texto** — ignora ações/handoff e não tem TTS.

### MARIANA_Agent (`0DrLHqMpX4m9dsbH`)
1. **Só 2 de 7 tools**: tem `set_label_and_attr` + `schedule_meeting`. FALTAM `request_handoff_marco`, `mark_qualified`, `update_summary`, `set_fact`, `enrich_async`. O system prompt manda chamar `request_handoff_marco` — que **não existe** → handoff nunca acontece.
2. **Memória carregada e jogada fora**: "Load Lead Facts + Summary" roda mas o resultado NUNCA entra no system prompt / prompt do agente. Camadas 2 e 3 são query morta.
3. **Tipo do conversation_id**: trigger declara `number`, query usa `$2::uuid` → erro (ligado ao bug de identidade do Inbound).
4. Sem threshold de similaridade no RAG.

### MARIANA_Calendar_Booker (`h61GX5RNsEnVSlQg`) — INATIVO
1. **"Compute Available Slots" é stub**: `const slots = []` — NUNCA propõe horário. Agendamento 100% inoperante.
2. Calendar hardcoded `"primary"` em vez de `settings.google_calendar_id`; FreeBusy ignora `lookahead_days`/buffer.
3. **Não faz**: confirmação ao lead, label `agendado`, transfer de team, `pre_call_reminder`. (spec etapas 4-6 ausentes)
4. Sem re-check FreeBusy antes do create. Type mismatch uuid em persist.

### MARIANA_Tool_Chatwoot_Sync (`IEwWtUlgZb98zZnQ`)
1. Declara inputs `private_note`, `team_id`, `assignee_user_id` mas **nunca os usa** (sem POST de assignment, sem private note). Handoff (note+team) não funciona por aqui. Implementar.

### MARIANA_Followup_Scheduler (`FIA7Ft9fTdk8gtjv`)
1. **HSM envia `content: 'placeholder'`** + template_params provavelmente malformado pro formato WhatsApp Cloud do Chatwoot.
2. Free-form é **texto único** hardcoded — ignora `tipo` (d1/d3/d7/monthly).
3. **Sem gate business-hours** (spec: não disparar madrugada).
4. Sem check `template_status=APPROVED`.
5. Sem `max_attempts` → `owner_flow='ai_unqualified'`; sem cancelar próximos no reply.
6. `neverError:true` mascara falha e marca 'sent' mesmo com erro.

### MARIANA_Inbound_Form (`tZnvDD9D3zrgl7Ck`)
1. **Sem idempotência** — re-submit do mesmo form cria conversa duplicada (descrição diz "idempotente", o código não é).
2. Parsing frágil da resposta de criação de contato/conversa Chatwoot.
3. Conferir colunas de `leads` (usa `origem`/`status` — `origem` existe ✓; validar valores de `status`).

---

## TASKS (executar em ordem após restart)

1. **Chatwoot labels** — criar as canônicas + custom attributes (hoje ZERO). Set: mariana_ativa, qualificado, agendado, handoff_done, ai_disabled, atendimento_humano, opt_out, compliance_hold, unqualified, pos_call, nurture, escalation_price, handoff_marco, lead_request, proposta_enviada.
2. **Fix data-model** — corrigir mapeamento `conversation_id` (uuid interno, não chatwoot id) em Inbound→Agent→Calendar.
3. **Tool_Chatwoot_Sync** — implementar private_note + team assignment + assignee.
4. **Callables das tools faltantes** — request_handoff_marco, mark_qualified, update_summary, set_fact, enrich_async.
5. **MARIANA_Agent** — plugar as 7 tools, injetar facts+summary no system prompt, corrigir tipos.
6. **MARIANA_Calendar_Booker** — slots reais, google_calendar_id de settings, confirmação+label+team+pre_call_reminder, ativar.
7. **MARIANA_Inbound_Chatwoot** — HMAC real, Redis batching, mídia/áudio→Whisper, opt-out determinístico, tratar conversation_updated, inbox_id via settings, fix conv_id.
8. **MARIANA_Followup_Scheduler** — conteúdo por estágio, payload HSM real, gate business-hours, check APPROVED, max_attempts→ai_unqualified.
9. **MARIANA_Inbound_Form** — idempotência, parsing robusto, validar colunas leads.
10. **Smoke end-to-end** — form→boas-vindas, inbound→qualificação→agendamento, handoff, opt-out, follow-up.
11. **(POR ÚLTIMO)** reescrever `tasks.md` e alinhar docs com a realidade.

## Credenciais
Tudo em `.claude/CREDENCIAIS.md` (Supabase conn string, Chatwoot API, Meta admin, n8n API). Já validado: leitura em prod funciona; escrita exige `bypassPermissions` (motivo do restart).
