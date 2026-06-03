# Backlog de Implementação — Mariana

> **Fonte única do que falta implementar.** Status de tudo aqui = **NÃO INICIADO** (registro, não execução), salvo marcado.
> Detalhe técnico dos gaps: [ANALISE-GAPS-JORNADA.md](ANALISE-GAPS-JORNADA.md). Histórico do que já foi corrigido: [../PLANO-CORRECAO-FLUXO.md](../PLANO-CORRECAO-FLUXO.md).
> Prioridades definidas pelo **dono** do produto. Atualizado 2026-06-03.

## Prioridades do dono (ordem que rege este backlog)

- **P0 — Qualidade do agente conversacional.** O que mais importa. Bom uso das tools, RAG correto, adaptação ao contexto extraído do lead, capacidade de lidar com nuances reais de conversa.
- **P1 — Correção estrutural ("não só mais simples, mas CORRETO").** Gating por **TEAM** do Chatwoot; remover overengineering do `Route by Event` e o `Check IA Match`.
- **P2 — Observabilidade / tracing total no Supabase** (estilo ASX e além): tudo rastreável vira evento; health REAL; foco em **erros silenciosos**, não só técnicos; pronto para painel + debug por IA.
- **P3 — Garantias de fluxo:** anti-silêncio (lead nunca sem resposta), máquina de estados sem deadlock, resiliência.
- **P4 — Dores específicas da Mariana:** HSM real (janela 24h), opt-out (LGPD), anti-double-booking, watchdog/SLA, cancelar cadência ao responder/agendar.
- **P5 — Segurança (secundário/terciário):** alerta out-of-band ao Marco, auth do webhook de form, etc. **Registrar, não executar agora.**

> Nada é removido — só reordenado. Segurança é importante, mas vem **depois** da qualidade do agente e da correção estrutural.

---

## P0 — Qualidade do agente conversacional `[NÃO INICIADO]`
> Ainda **não houve** análise profunda do agente em si (as auditorias até aqui foram de sintaxe, jornada/estrutura e comparação com ASX). Próximo deep-dive recomendado.

- [ ] **RAG correto:** quando buscar vs não buscar; usar SÓ o que veio (não inventar); threshold adequado (hoje 0.75 — validar); qualidade/cobertura dos chunks da `rag_knowledge_base`; medir taxa de "RAG vazio".
- [ ] **Uso de tools confiável:** o agente chama a tool certa, na hora certa, com os params certos? `$fromAI` bem descritos? **ordem crítica** (estilo ASX: persistir/qualificar ANTES de confirmar ao lead; não falar depois do handoff).
- [ ] **Adaptação ao contexto extraído:** usar `lead_facts` + `summary` pra NÃO repetir perguntas já respondidas; personalizar pelo nome/setor/objetivo.
- [ ] **Nuances reais de conversa:** lead que foge do roteiro, responde 2 perguntas de uma vez, manda áudio/emoji/figurinha, muda de assunto, levanta objeção, testa se é humano, fica em silêncio, responde fora de ordem.
- [ ] **Qualificação efetiva:** o agente realmente extrai os 5 pontos (nome, objetivo, setor, timeline, decisor+budget) e sabe quando qualificou? `mark_qualified` no momento certo?
- [ ] **Persona e forma:** humana, mensagens curtas, 1 pergunta por vez, PT-BR natural, sem cara de robô.
- [ ] **Guardrails de conteúdo:** nunca cita preço/promete resultado; compliance médico/jurídico → handoff. (Validar se é confiável só no prompt ou se precisa gate determinístico — ver P3/F.)
- [ ] **Memória 3 camadas de verdade:** buffer (Postgres Chat Memory) + `conversation_summaries` + `lead_facts` realmente carregados e usados no prompt.
- [ ] **Método registrado — red-team conversacional:** subagents simulam dezenas de conversas reais (happy path + nuances + adversarial) contra o **agente vivo** e medem uso de tool, RAG, adaptação ao contexto e qualificação.

> **Sequenciamento (decisão do dono):** P0 é a MAIOR prioridade conceitual, mas **executa por último**, DEPOIS da refatoração estrutural (P1–P4). Motivo: o red-team precisa do fluxo **100% alinhado** — senão não dá pra saber se a falha é do agente ou da estrutura. Tarefas executáveis em [TASKS-REFATORACAO.md](TASKS-REFATORACAO.md).

## P1 — Refatoração estrutural: gating por TEAM `[NÃO INICIADO]`
> **A maior refatoração, na visão do dono.** "Simples e correto" > complexo. Alinha com o padrão ASX (transporte/posse da conversa como fonte de verdade do estado).

- [ ] **Gating por team do Chatwoot:** a IA responde **apenas** quando a conversa está no team da Mariana (`CHATWOOT_MARIANA_TEAM_ID=6`). Transferiu para `Atendimento Marco (7)` ou `Acompanhamento (8)` → IA **desliga sozinha**. (Precisão técnica: o webhook ainda chega; o **primeiro gate** passa a ser "team == 6?" → senão, sai.)
- [ ] **Remover `Check IA Match (120s)`:** premissa errada — "mensagem do Marco" não deve ser o que trava a IA. Quem trava é a **posse por team**.
- [ ] **Simplificar `Route by Event`:** apontado como overengineering. Com gating por team, boa parte da lógica de `conversation_updated` (detectar label `ai_disabled`/takeover) colapsa no check de team.
- [ ] **Convergência com a máquina de estados:** team como fonte de verdade reduz drasticamente o `owner_flow` persistido (possivelmente elimina `human_locked`). Ver P3/D — "máquina de estados enxuta, derivada on-read".
- [ ] Mapear todas as transições atuais (label/owner_flow/Check IA Match) → equivalente por team, sem perder casos (opt-out, agendado, compliance).

## P2 — Observabilidade / tracing total `[NÃO INICIADO]`
> O que o dono **mais gosta** do ASX. Objetivo: tudo rastreável no Supabase → painel futuro + debug por IA. Crítica ao estado atual: Health-Check "sempre diz que está tudo bem" e **não traz dado**.

- [ ] **Rastrear erros SILENCIOSOS, não só técnicos:** node vermelho/sintaxe é o que MENOS acontece. Instrumentar: lead sem resposta há X, qualificação que não avança, tool que não persistiu, RAG vazio recorrente, resposta vazia do agente, envio não confirmado, follow-up que não saiu, handoff sem mensagem ao lead.
- [ ] **Eventos de transição e de negócio:** logar toda transição de estado/owner_flow/team, `workflow_success` (heartbeat — detectar fluxo que parou), tool calls e resultados, decisões de gate (por que bloqueou/passou).
- [ ] **Health-Check REAL:** além do ping de serviço, queries de reconciliação (estilo ASX: `stale_pending`, `replied_without_handoff`, `lead_without_assignment`, qualificação incompleta, call não agendada). Health que **acusa** quando algo está errado, não que repete "ok".
- [ ] **Esquema de `events` pronto para painel:** padronizar `event_type`, `payload`, `conversation_id`, `contact_id`, severidade — para um dashboard e para uma IA debugar.
- [ ] **Ir além do ASX** onde ele (por ser "antigo") não cobre: rastrear qualidade conversacional (P0), latência de resposta, custo por conversa (tokens), taxa de qualificação/agendamento.
- [x] `errorWorkflow` central em todos os 10 workflows — **JÁ FEITO** (Mariana está à frente do ASX aqui; ASX não tinha no fluxo principal).

## P3 — Garantias de fluxo `[NÃO INICIADO]`
> Detalhe e validação-vs-ASX em ANALISE-GAPS-JORNADA.md (temas A–F + ondas).

- [ ] **Anti-silêncio (Onda 1):** `Fallback Reply` determinístico em todo terminal que hoje encerra sem resposta; `onError`/`retryOnFail` no nó do agente → fallback; não enviar conteúdo vazio; validar `2xx + message_id` antes de marcar enviado; mensagem ao lead no opt-out e na transição de handoff.
- [ ] **Máquina de estados enxuta (Onda 2):** derivar permissão on-read (team + `qualified_at`/`status`) em vez de flags travadas; estados negativos explícitos; estado não-ativo → notifica/loga, nunca silêncio. (Converge com P1.)
- [ ] **Resiliência seletiva:** `neverError` só em infra (lookups), nunca no envio ao lead; `retryOnFail` reservado a OpenAI/ElevenLabs (429). dead-letter+worker **rebaixado** (ASX prova que idempotência + reconciliação bastam p/ volume SDR) — só se surgir call não-idempotente caro.

## P4 — Dores específicas da Mariana `[NÃO INICIADO]`
> ASX não cobre por contexto (Evolution sem HSM, single-shot sem cadência, handoff humano sem agenda) — mas são reais e exclusivas.

- [ ] **HSM real fora da janela 24h:** enviar template aprovado (`content_type:template`), nunca free-form; detectar janela aberta/fechada; `template_key` correto por estágio.
- [ ] **Opt-out (LGPD):** detecção robusta (regex de fronteira, não substring); confirmação pública ao lead; re-opt-in; cancelar cadência+agendamento.
- [ ] **Anti-double-booking:** revalidar FreeBusy imediatamente antes do Create Event + constraint de unicidade no Postgres (exclusion `tstzrange &&` ou advisory lock por slot).
- [ ] **Watchdog/SLA de estado humano:** scheduleTrigger varrendo estados humanos/handoff com timeout → auto-release/alerta (logar `auto_release`).
- [ ] **Cancelar cadência ao responder/agendar:** gate de estado no início do follow-up (lead respondeu/agendou → não dispara); escrever `owner_flow=agendado` na conversão.
- [ ] **Idempotência `ON CONFLICT`** por message_id nos 3 canais (anti-disparo de HSM pago, webhook reentregável).

## P5 — Segurança `[NÃO INICIADO — registrar, não executar agora]`
> Prioridade explícita do dono: **secundário/terciário**. Mantido no backlog para depois.

- [ ] **Alerta out-of-band ao Marco** (sugestão minha, deprioritizada pelo dono): push por canal independente do Supabase (Telegram recomendado / email / WhatsApp) quando dependência cai ou erro crítico; dedup; contexto acionável. Mantém o `INSERT events` para auditoria. **Decisão de canal pendente do dono.**
- [ ] **Auth/idempotency no webhook do Form:** shared-secret/token + idempotency_key (anti-injeção de lead e anti-disparo de HSM pago).
- [ ] HMAC: **NÃO** re-adicionar (Chatwoot não assina; confirmado correto vs ASX, que também não usa).

---

## Extras do ASX a considerar depois (melhorias, não bloqueiam)
Match de telefone tolerante ao 9º dígito · inbox/team como co-fonte do estado (converge com P1) · balanceamento de carga do agente humano · ordenação crítica "persistir antes de avisar" · `<fallbacks>` no system prompt · `callerPolicy=workflowsFromSameOwner` nos callables.
