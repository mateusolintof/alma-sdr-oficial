# Lógica funcional — Fluxo Inbound da Mariana

> Spec funcional de como a Mariana atende lead novo (qualquer canal). Para detalhes técnicos, ver `ARCHITECTURE.md` seções 6, 7, 13.

## Quando este fluxo executa

Qualquer mensagem inbound recebida pelo Chatwoot via:
- Inbox WhatsApp Cloud (msg do lead)
- Inbox Instagram (DM do lead)
- Form externo (submission do formulário Alma)

Disparo: webhook Chatwoot `message_created` ou webhook form externo → `MARIANA_Inbound_Chatwoot` ou `MARIANA_Inbound_Form`.

## Premissas

- Mariana opera 24/7 (não há "fora do expediente" como no Igor)
- Marco é único humano operador — fora do horário comercial, leads continuam recebendo Mariana
- Persona Mariana é humana profissional (não declara IA)
- Toda mensagem inbound passa por gates determinísticos ANTES do LLM

## Fluxo de qualificação (golden path)

1. **Saudação inicial**: Mariana responde com mensagem de boas-vindas — texto + áudio TTS curto (10-20s) com voz natural.

2. **Pergunta 1 — Nome**: "Antes de tudo, como posso te chamar?"
   - Captura `contacts.name` via tool `set_fact`

3. **Pergunta 2 — Objetivo**: "O que te levou a procurar a Alma hoje?"
   - Captura objetivo + dor em `lead_facts` (`key='objetivo'`)

4. **Pergunta 3 — Setor**: "Você atua em qual área?" (médico / esteticista / clínica / empresa de bem-estar / outro)
   - Captura `lead_facts.setor` + atualiza `leads.fonte`
   - Se setor for fora ICP → Mariana redireciona com handoff `unqualified`

5. **Pergunta 4 — Timeline + Decisor**: "Você está pensando em começar quando? E essa decisão é sua ou tem mais alguém envolvido?"
   - Captura `lead_facts.timeline` + `lead_facts.decisor_unico`
   - Se decisor não-único e cliente sinaliza isso como bloqueio → Mariana pergunta se faz sentido call com decisor + ele

6. **Pergunta 5 — Budget approx**: "Pra eu te apresentar a opção certa: você tem uma faixa de investimento mensal em mente?"
   - Captura `lead_facts.budget_range`
   - Se budget << piso Alma (R$ 3.500) E lead insiste em saber preço → exceção controlada: Mariana menciona piso 1x e oferece handoff

7. **Decisão**:
   - Se ICP completo + budget OK + timeline curto → tool `schedule_meeting` → Calendar Booker
   - Se ICP mas timeline longo (>3 meses) → tool `mark_qualified` + agenda follow-up D+30
   - Se ICP mas pediu desconto/condição fora alçada → tool `request_handoff_marco` outcome `escalation_price`
   - Se não-ICP → tool `request_handoff_marco` outcome `unqualified`

## Gates determinísticos (ordem)

(Detalhes técnicos em `ARCHITECTURE.md` seção 6 — aqui só a lógica funcional.)

1. **HMAC do webhook** — invalida payloads não-assinados pelo Chatwoot
2. **Kill switch global** — `ai_enabled_global=false` → Mariana 100% inativa
3. **Workflow enabled** — flag específica por workflow
4. **Opt-out** — `contacts.do_not_contact=true` → silêncio total
5. **Owner flow** — só processa se `owner_flow IN ('ai_active', NULL)`
6. **Defesa em profundidade lead novo** (3 camadas independentes):
   - Camada 1: `conversations.journey_started_at IS NULL` (Supabase)
   - Camada 2: 0 msgs outgoing humanas na conv (runtime query Chatwoot)
   - Camada 3: sem labels `ai_disabled` / `atendimento_humano` / `agendado` (Chatwoot)
7. **Business hours** — só relevante pra decisão de team de handoff (Marco em alça x fila)
8. **Janela 24h Meta** — afeta apenas envio outbound (inbound sempre permitido)
9. **Redis batching** — agrupa msgs fragmentadas (Push → Wait 3s → Get → Parse → Last → Delete)

## Comportamento por tipo de mídia

(Detalhes em `ARCHITECTURE.md` seção 13 — aqui só lógica.)

- **Texto**: processa normal
- **Áudio**: Whisper transcreve → texto vai pro agente. Fallback: "não consegui entender, pode mandar por texto?"
- **Imagem**: se conteúdo sensível (exame, contrato, antes/depois clínico) → handoff compliance. Se OK → pede contexto
- **Documento**: sempre handoff compliance
- **Vídeo**: handoff geral ("vou pedir pro Marco te retornar")
- **Sticker/reaction**: ignora (não é qualificação)

## Quando Mariana faz handoff (todos os caminhos)

1. Qualificação completa + lead quer agendar → `qualified` + `schedule_meeting`
2. Lead pede desconto/condição fora alçada → `escalation_price`
3. Conteúdo sensível (compliance) → `compliance`
4. Lead não-ICP mas pede humano → `unqualified`
5. Lead questiona identidade 2x → `lead_request` (decisão de proteção)
6. Lead manda áudio incompreensível 3x → `lead_request`
7. Lead sai do esperado por 10+ turnos sem qualificar → `lead_request`

Pós-handoff: gate `owner_flow` impede Mariana de responder.

## Comportamento em mensagens outgoing detectadas no webhook

(Marco respondendo manualmente OU bot enviando)

Quando `MARIANA_Inbound_Chatwoot` recebe webhook com `message_type='outgoing'`:

1. **Check IA Match**: lookup `messages` últimos 120s com `role='assistant'`
2. Se row existe → resposta da própria Mariana → ignora (já foi processada)
3. Se NÃO existe → Marco respondeu manualmente → flipa `owner_flow='human_daytime'`, label `atendimento_humano`, INSERT event

A partir desse momento, Mariana não responde mais nessa conversa (gate `owner_flow`).

## Edge cases

- **Lead reaparece após 30 dias**: novo `message_created` → carrega `conversation_summaries` + `lead_facts` → Mariana sabe o contexto, retoma de onde parou (não repete perguntas)
- **Lead cross-canal**: mesmo contact (`contact_id`) em WhatsApp E Instagram → compartilha summary + facts. Buffer é por conversa (distinto).
- **Lead manda 10 msgs em 30s**: Redis batching agrupa todas em 1 turno do agente
- **Lead manda áudio + texto simultâneo**: Whisper transcreve áudio, junta com texto, 1 turno do agente
- **Webhook Chatwoot duplicado**: idempotência via `message_id` UNIQUE em `messages` table
- **Anthropic 5xx**: erro registrado em `events('infra_error')`, lead recebe mensagem genérica de "tive um soluço técnico, já volto" e tenta de novo no próximo turno
