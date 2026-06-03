# Análise de Gaps por Jornada — Mariana (2026-06-03)

> Resultado de auditoria multi-agente (28 subagents, 12 jornadas × ACs de 1ª princípios + trace do fluxo n8n VIVO + 3 críticos transversais + síntese). **NÃO** baseada nos docs do repo — baseada no que um fluxo SDR enterprise DEVE fazer vs o que os workflows ao vivo realmente fazem. Distinto dos bugs de sintaxe já corrigidos: aqui é **completude lógica, resiliência e segurança**.

## Veredito: 🔴 NO_GO para start

12/12 jornadas em FAIL. **32 blockers + 56 high + 37 medium.** Três falhas-raiz se repetem em todas as jornadas: lead fica em **silêncio** em dezenas de caminhos; `neverError` mascara 5xx (**entrega-fantasma**); **deadlock** da máquina de estados. Some-se: zero tratamento de erro nos 10 workflows, sem dead-letter, sem alerta ao Marco, 2 callables inativos, webhook de form público.

## Blockers agrupados por causa-raiz

### A. O lead fica em SILÊNCIO (sem garantia de resposta)
- `Send Reply via Chatwoot` é o **único** node que fala com o lead, alcançável por **1 só caminho** (Agent→Send Reply). Zero fallback global.
- Falha/timeout do Claude (529/timeout) → turno morre em silêncio (zero `onError`/`retryOnFail` no Agent e no Call MARIANA_Agent).
- Output vazio do agente → `content:''` → Chatwoot rejeita → `neverError` mascara → silêncio.
- **Opt-out** e **handoff** não enviam NENHUMA mensagem pública ao lead na transição.
- Sticker/mídia-sem-texto/killswitch/`workflow_disabled` → `Log Inbound Blocked` terminal, sem nudge.

### B. Entrega-fantasma (`neverError:true` mascara 5xx)
- Todos os HTTP de envio (Send Reply, HSM, follow-up) com `neverError` → 5xx do Chatwoot/Meta vira "sucesso", persiste `assistant_message` + `last_outbound_at` + marca follow-up `sent` sem o lead receber.
- HSM enviada como `content` free-form (não `template`) → Meta rejeita fora da janela 24h, silenciosamente.

### C. Resiliência ausente
- **Zero** `onError`/`retryOnFail`/`executionTimeout` nos 10 workflows.
- Sem **dead-letter** durável (inbound e outbound) nem worker de reprocessamento.
- Sem **canal de alerta humano** — Marco nunca é notificado; `Error_Logger` depende do mesmo Supabase que pode estar down.

### D. Máquina de estados `owner_flow` quebrada (deadlock)
- 4 de 7 estados (`human_daytime`, `handoff_marco`, `compliance_hold`, `ai_unqualified`) são **prisão permanente** — nenhuma porta de saída de volta a `ai_active`.
- `owner_flow='agendado'` **nunca é escrito** por nenhum workflow (estado-fantasma do enum) → pós-agendamento fica `ai_active` e a cadência de aquisição não é suprimida.
- Lead que responde estando em estado != `ai_active` é **bloqueado em silêncio** no Final Gate — inclusive opt-out e re-qualificação legítima.
- `ai_enabled` e `human_locked` são SELECIONADOS mas **ignorados** no Final Gate (segunda barreira de takeover ausente).

### E. Tools inativas + bugs de handoff
- **`MARIANA_Tool_DB` e `MARIANA_Tool_Request_Handoff` estão `active=false`** (confirmado no n8n vivo; siblings Calendar/Chatwoot_Sync estão `active=true`; doc n8n v2.0 manda ativar sub-workflows). Risco: qualificação não persiste / handoff não dispara. **Ativar exige aprovação humana.**
- BUG: `outcome=unqualified` trava `human_locked=true` + atribui team do Marco → entope fila humana e prende o lead.
- `outcome` inválido/vazio cai em `'qualified'` (default inseguro) → roteia ruído como lead quente.

### F. Segurança / integridade
- Webhook do **form 100% público** (`authentication:none`) → injeção de leads e disparo de **HSM pago**.
- **Double-booking** do Marco: branch `create` do Calendar não revalida FreeBusy (race `list_slots`→`create`); sem unique index.
- Sem **Risk Gate** determinístico (compliance médico/jurídico, desafio de identidade, pedido de preço só na memória do LLM); sem **Output Scrub** (R$/%/ROI/garantia/"vai faturar").
- Inbound não cancela follow-ups ao lead responder; terminal de cadência seta `ai_unqualified` em vez de estado dormente.

## Top nodes/mecanismos FALTANDO
1. **Fallback Reply** determinístico (POST /messages texto fixo) ligado a TODOS os terminais que hoje silenciam — independente do LLM.
2. `onError=continueErrorOutput` + `retryOnFail` (backoff) nos nodes críticos (Agent, Create Event, Persist*, Send Reply, Download/Transcribe Audio) → error-branch → mensagem-ponte + dead-letter.
3. **Ativar** Tool_DB e Tool_Request_Handoff (após corrigir bugs internos).
4. Tabela **`dead_letter`** (direction, conversation_id, payload, step, error_class, attempts, next_retry_at) + worker scheduleTrigger que drena com backoff/idempotência/janela 24h.
5. **Alerta humano resiliente** independente do Supabase (Telegram/email) no Error_Logger e em degraded mode.
6. Handler de **re-habilitação de estado** em `conversation_updated` (remoção de label OU status=resolved → `owner_flow=ai_active`) + watchdog de SLA.
7. **Revalidação FreeBusy** antes de Create Event + `UNIQUE INDEX agendamentos(conversation_id) WHERE status='agendado'`.
8. **Risk Gate** (regex+classificador) entre Batch Aggregate e Final Gate + **Output Scrub** antes do Send Reply.
9. Validação de **shared-secret/idempotency** no webhook do form + gate opt_out/compliance/killswitch antes do HSM proativo.
10. **Lock por conversa** (Redis SETNX) + script Lua atômico (LRANGE+DEL) no batching; cancelamento de follow_ups no inbound.
11. **IF pós-POST** validando 2xx + `message_id` em todos os envios (remover `neverError`); **HSM como template real**.
12. Enum `owner_flow`: adicionar `dormant`; escrever `agendado` no branch create; segunda barreira `ai_enabled`/`human_locked` no gate.

## Matriz (12/12 FAIL) — resumo
Primeiro contato · Qualificação→Agendamento · Qualificado→Follow-up · Desqualificado · Handoff(5 outcomes) · Segurança/compliance · Opt-out+reentrada · Mídia+batching · Horário/janela24h · Resiliência · Form inbound · Máquina de estados — **todas FAIL** (detalhe por jornada no output da run `w5dupcshb`).

## Confronto com o ASX (padrão-ouro) — revisão do plano

Confrontamos A–F contra os arquivos reais do ASX (11 workflows + 11 dumps Supabase). Placar: **5 EXISTE · 7 DIFERENTE · 10 AUSENTE**.

### O maior achado não estava na minha lista A–F
O ASX tem uma **espinha dorsal de observabilidade** que minha análise nem citou: **Error Workflow GLOBAL único** (`settings.errorWorkflow` → `errorTrigger` → INSERT `events(infra_error)`) anexado a todos os callables, + **telemetria por eventos** (`workflow_success` como heartbeat, `handoff_complete`, etc.) + **Health-Check que reconcilia estado de negócio** (detecta `stale_pending`, `missing_first_message`, `replied_without_handoff`). Ironia útil: o próprio ASX **esqueceu** de anexar o error workflow ao fluxo principal (06/07, os que falam com o lead) — a Mariana deve copiar o padrão **e** cobrir esse buraco. → **vira Onda 0.**

### Confirmados pelo ASX (ele TEM, em prod → importam de verdade)
- Callables de persistência/handoff **ativos** (no ASX `03-Finalize` está `active=true` com `handoff_complete` real nos eventos) → confirma o blocker das tools inativas da Mariana.
- **Outcome computado em Code**, nunca defaultando para "qualificado" (`'qualificado' = existência de `leads.qualified_at`, não flag do LLM).
- **Gate de risco determinístico ANTES do LLM** (CNPJ/Receita/região) — identidade não se confia ao modelo.
- **Desqualificado nunca chama finalize** (só log+label, não entope fila humana).
- "Não enviar vazio" (split `\n\n` + filter) e **idempotência `ON CONFLICT`** anti-disparo-pago.

### Adotar o jeito do ASX (DIFERENTE — simplifica)
- **Mídia:** ASX **converte** (Whisper/vision/marcador-doc) em vez de pedir retrabalho ("nudge") — superior.
- **Estado:** ASX **recalcula permissão on-read** (SQL CASE + Switch nomeado; gate por `fromMe` transiente) em vez de flag persistida travada. Se a Mariana derivar "humano falou" do `sender.type` do Chatwoot, a flag `human_locked` vira **redundante** → menos estado = menos deadlock.
- **Retry:** ASX tem **zero** `retryOnFail` — usa Error Workflow global + `neverError` cirúrgico só em infra. Reservar retry só p/ OpenAI/ElevenLabs (429).
- **Webhook:** ASX confia na topologia de rede (sem HMAC) + idempotência → **confirma que remover o HMAC foi correto**.

### Rebaixados (o ASX prova que não precisa para volume SDR)
- **dead_letter + worker** → idempotência-no-ingresso + reconciliação-por-Health-Check bastam. Só construir se surgir call não-idempotente e caro (ex: Create Event com idempotency key).
- **retryOnFail granular node-a-node** → substituído por absorver+logar+reconciliar.

### Dores exclusivas da Mariana (ASX não cobre por CONTEXTO, mantêm prioridade)
HSM real fora da janela 24h (ASX usa Evolution/Baileys, sem janela Meta) · opt-out LGPD (ASX é single-shot, sem cadência) · anti-double-booking (ASX não agenda) · watchdog/SLA de estado humano · cancelar cadência ao responder/agendar · **alerta out-of-band ao Marco** (único ponto em que a Mariana SUPERA o ASX, que é DB-only e fica cego se o Postgres cai).

## Plano de ondas REVISADO (pós-ASX)
- **Onda 0 — espinha dorsal (NOVO, topo):** Error Workflow global em TODOS os workflows (incl. inbound/Agent que enviam ao lead) · disciplina `neverError` só em infra + `alwaysOutputData` nos lookups · idempotência `ON CONFLICT` por message_id nos 3 canais.
- **Onda 1 — anti-silêncio (confirmado crítico):** Fallback Reply determinístico em todo terminal · agente com `retryOnFail`+`onError`→fallback · split+filter do ASX com array-vazio→fallback · conversão de mídia + `fallbackOutput` no Switch · validar 2xx+message_id antes de marcar enviado.
- **Onda 2 — máquina de estados ENXUTA (adotar on-read p/ REMOVER complexidade):** gate recalculado derivando de `qualified_at`/`status` · eliminar `human_locked` se `sender.type` for confiável · estado não-ativo → notifica/loga, nunca silêncio · estados negativos explícitos · reconciliação no Health-Check.
- **Onda 3 — dores exclusivas (construir do zero):** HSM template real · opt-out + confirmação · anti-double-booking (FreeBusy + exclusion constraint) · watchdog/SLA · cancelar cadência por gate de estado · push out-of-band ao Marco.

## Nota de método
Análise dos subagents, com leituras do fluxo vivo (GET real). Spot-checked manualmente: `neverError` no Send Reply (confirmado), ausência de onError (consistente), Tool_DB/Handoff inativos (confirmado por API), form webhook sem auth (consistente). Os achados de lógica de negócio (deadlock, silêncio) são fortes e convergentes entre as 12 jornadas e os 3 críticos.
