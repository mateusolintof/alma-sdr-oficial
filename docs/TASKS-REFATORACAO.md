# Tarefas de Refatoração — Mariana

> Tarefas executáveis derivadas de [BACKLOG-IMPLEMENTACAO.md](BACKLOG-IMPLEMENTACAO.md) (prioridades) e [ANALISE-GAPS-JORNADA.md](ANALISE-GAPS-JORNADA.md) (detalhe técnico).
> **Ordem de execução:** Onda 1 → 4 (refatoração do fluxo), depois P0 (auditoria do agente). Status = `TODO` salvo indicado.
> 🔒 = exige **aprovação humana** (escrita prod / ativação / DDL / credencial). Atualizado 2026-06-03.

## Sequência e dependências
1. **Onda 1 — Gating por team (base estrutural).** Tudo se apoia nisso.
2. **Onda 2 — Observabilidade** (instrumenta a estrutura já corrigida).
3. **Onda 3 — Garantias de fluxo** (anti-silêncio/resiliência; depende da Onda 1).
4. **Onda 4 — Dores específicas** (HSM, opt-out, double-booking… mais independentes).
5. **Onda 5 — Segurança** (registrada, por último).
6. **P0 — Auditoria do agente** (red-team) — **só após Ondas 1–4** (fluxo alinhado).

---

## ONDA 1 — Correção estrutural: gating por TEAM `[P1]`
- **R1.1 — Mapa de transição** `TODO`: documentar cada gate atual (label `ai_disabled`/`atendimento_humano`/`agendado`, `owner_flow`, `Check IA Match`, `Human Takeover?`) → equivalente por team. Sem perder opt-out / agendado / compliance. Entregável: tabela de-para.
- **R1.2 — Gate por team no Inbound** `TODO`: primeiro gate efetivo passa a ser "conversa está no team Mariana (`6`)?". Se não, encerra sem responder (com log — ver R2.2). Ler o team da conversa do payload Chatwoot / API.
- **R1.3 — Aposentar `Check IA Match (120s)` + `Human Takeover?` + `Flip owner_flow Human`** `TODO`: substituídos pelo gate de team. Remover os nós e reconectar.
- **R1.4 — Simplificar `Route by Event`** `TODO`: manter só o necessário; side-effects de `conversation_updated` que dependiam de label/takeover migram para a lógica de team.
- **R1.5 — Handoff transfere TEAM** 🔒 `TODO`: `Tool_Request_Handoff` passa a mover a conversa para o team do Marco (`7`) ou Acompanhamento (`8`) via `POST /conversations/{id}/assignments` (`team_id`). A transferência de team é o que **desliga a IA** (não a flag). Ativar o callable (hoje `active=false`).
- **R1.6 — Máquina de estados enxuta** `TODO`: derivar permissão da IA do **team** (on-read), não de `owner_flow` travado. Avaliar **eliminar `human_locked`**. Reduzir `owner_flow` a rótulos de negócio (opt_out, agendado, ai_unqualified), não a gate de IA. Converge com R3.6.
- **R1.7 — uuid × chatwoot id** `TODO`: garantir o id correto em toda chamada de team/assignment (`conversations.id` uuid interno vs chatwoot id na API).

## ONDA 2 — Observabilidade / tracing `[P2]`
- **R2.1 — Schema de `events` padronizado** 🔒 `TODO`: `event_type` canônico + `payload` + **`severity`** + `conversation_id` + `contact_id`. Migration se faltar coluna. Contrato pronto p/ painel.
- **R2.2 — Instrumentar negócio/transição** `TODO`: logar decisões de gate (por que passou/bloqueou, inclusive "fora do team"), tool calls + resultado, transições de team/estado, qualificação, agendamento, follow-up enviado, handoff.
- **R2.3 — Heartbeat `workflow_success`** `TODO`: evento de sucesso ao fim de cada fluxo principal (detectar fluxo que **parou** de rodar).
- **R2.4 — Health-Check REAL** 🔒 `TODO`: queries de reconciliação que **acusam** — lead sem resposta há X, qualificação travada, `replied_without_handoff`, call não agendada, `sent` sem confirmação. Substituir o "sempre ok".
- **R2.5 — Erros silenciosos** `TODO`: detectar RAG vazio recorrente, resposta vazia do agente, envio não confirmado (2xx/message_id), tool que não persistiu → evento dedicado.
- **R2.6 — Métricas além do ASX** `TODO`: latência de resposta, custo/tokens por conversa, taxa de qualificação/agendamento.
- **R2.7 — Contrato p/ painel** `TODO`: documentar os `event_type` e payloads para dashboard + debug por IA.

## ONDA 3 — Garantias de fluxo `[P3]`
- **R3.1 — Fallback Reply determinístico** `TODO`: nó de texto fixo + `POST /messages` ligado a TODO terminal que hoje encerra sem resposta.
- **R3.2 — `onError`+`retryOnFail` no agente** `TODO`: `onError=continueErrorOutput` no nó do Claude → Fallback Reply; `retryOnFail` reservado a OpenAI/ElevenLabs (429).
- **R3.3 — Nunca enviar vazio** `TODO`: guard antes do `Send Reply`; output vazio → Fallback Reply.
- **R3.4 — Validar envio** `TODO`: conferir `2xx` + `message_id` real após `Send Reply`/HSM antes de persistir "enviado".
- **R3.5 — Mensagem na transição** `TODO`: ao lead no opt-out e no handoff (decidir conscientemente: handoff silencioso vs ponte "já te respondo").
- **R3.6 — Estado não-ativo nunca silencia** `TODO`: notifica/loga; estados negativos explícitos. (Converge com R1.6.)
- **R3.7 — Disciplina `neverError`** `TODO`: só em lookups de infra; remover de todo envio ao lead.

## ONDA 4 — Dores específicas `[P4]`
- **R4.1 — HSM real** 🔒 `TODO`: `content_type:template` fora da janela 24h; detectar janela aberta/fechada; `template_key` por estágio; validar template aprovado (nunca free-form).
- **R4.2 — Opt-out LGPD** `TODO`: detecção robusta (regex de fronteira, não substring); confirmação pública; re-opt-in; cancelar cadência + agendamento.
- **R4.3 — Anti-double-booking** 🔒 `TODO`: revalidar FreeBusy imediatamente antes do Create Event + constraint Postgres (exclusion `tstzrange &&` ou advisory lock por slot).
- **R4.4 — Watchdog/SLA** `TODO`: scheduleTrigger varrendo estado humano/handoff com timeout → auto-release/alerta (logar `auto_release`).
- **R4.5 — Cancelar cadência** `TODO`: gate de estado no início do follow-up (respondeu/agendou → não dispara); escrever `owner_flow=agendado` na conversão.
- **R4.6 — Idempotência por message_id** `TODO`: `ON CONFLICT` nos 3 canais (anti-disparo de HSM pago / webhook reentregável).

## ONDA 5 — Segurança `[P5 — por último]`
- **R5.1 — Alerta out-of-band ao Marco** 🔒 `TODO`: canal independente do Supabase (Telegram recomendado); dedup; contexto acionável. **Depende: dono escolher canal + credencial.**
- **R5.2 — Auth no webhook do Form** `TODO`: shared-secret/token + idempotency_key (anti-injeção / anti-HSM pago).

---

## DEPOIS DA REFATORAÇÃO — P0: Auditoria de qualidade do agente `[gated por Ondas 1–4]`
- **A0.1 — Red-team conversacional** `BLOQUEADO até fluxo alinhado`: subagents simulam conversas reais (happy + nuances + adversarial — foge do roteiro, testa se é humano, 2 perguntas juntas, áudio, objeção de preço, silêncio) contra o **agente vivo**; medir uso de tool, RAG, adaptação ao contexto, qualificação.
- **A0.2 — Ajuste fino** `BLOQUEADO`: system prompt, descrições de tools (`$fromAI`), threshold RAG, cobertura/qualidade da `rag_knowledge_base`, memória 3 camadas.
