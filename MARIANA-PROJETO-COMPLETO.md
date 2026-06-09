# MARIANA — Projeto Completo

> **Documento mestre do projeto.** Explica o que a Mariana é, a lógica de negócio e a máquina de estados que governa o fluxo — alinhando o **porquê** (negócio) ao **como** (engenharia).
>
> **Como este doc se encaixa:**
> - **`CLAUDE.md` / `AGENTS.md`** = regras de trabalho duráveis.
> - **`MARIANA-ESTADO-E-TASKS.md`** = estado de sessão, tasks, decisões abertas, changelog.
> - **Este arquivo** = como o sistema funciona, de ponta a ponta.
> - **Fonte da verdade** = os **workflows vivos no n8n**. Este documento foi auditado nó a nó contra o n8n, o Chatwoot e o Supabase ao vivo em **2026-06-07**. Se divergir do n8n, o n8n vence.

---

## Índice

1. [Visão geral](#1-visão-geral)
2. [Regras de negócio](#2-regras-de-negócio)
3. [Fluxo lógico e visual](#3-fluxo-lógico-e-visual)
4. [Integração e sistemas](#4-integração-e-sistemas)
5. [Casos de uso e exceções](#5-casos-de-uso-e-exceções)
6. [Mapeamento de jornada do usuário](#6-mapeamento-de-jornada-do-usuário)
7. [Apêndice técnico](#7-apêndice-técnico)

---

## 1. Visão geral

### 1.1 O que é a Mariana

A **Mariana** é uma **SDR conversacional humanizada** da **Agência Alma** — agência digital full-service (conteúdo e social, tráfego pago, tecnologia/IA e automação comercial) que atende **qualquer nicho**. É um **produto conversacional**: conduz uma conversa consultiva real, com propriedade sobre marketing e estratégia, adaptando-se ao que o lead diz. **Nunca se apresenta como IA** e qualifica leads para o **Marco**, o **closer** que conduz e fecha a call de 45 minutos.

### 1.2 O problema que resolve

A Alma recebe leads inbound que precisam ser atendidos na hora, 24/7, qualificados pelo **fit** e levados a uma call — sem fila, sem esquecimento, e sem gastar o tempo do closer triando curioso. O sistema automatiza o topo e o meio do funil comercial, entregando ao Marco só o que está **quente e qualificado**, com contexto pronto.

### 1.3 Objetivo

> Transformar uma mensagem inbound fria em uma **call de 45 min agendada** com um lead **qualificado pelo fit** e um **dossiê de contexto** pronto — de forma humana e personalizada — e, quando o lead não engaja, **nutri-lo** até converter ou desqualificar.

### 1.4 Divisão de trabalho

| Papel | Quem | Faz |
|---|---|---|
| **SDR** | **Mariana** (IA, no n8n) | Capta → qualifica (consultivo, pelo fit) → enriquece contexto → agenda → nutre |
| **Closer** | **Marco** (humano) | Conduz a call de 45 min e **fecha**. Recebe o lead qualificado com dados + dossiê prontos |

### 1.5 Princípios de arquitetura

- **"O fluxo registra, o agente conversa."** O fluxo n8n constrói o contexto deterministicamente (extrai cada turno → grava no banco → injeta no agente). O conhecimento da Alma (RAG) é *pull* (o agente busca via tool quando precisa). O **prompt** ensina o agente a usar a informação (adaptar, nunca recitar, distinguir confirmado de inferido).
- **A posse da conversa = `team` do Chatwoot**, lida fresca a cada mensagem (o team **6** é onde a Mariana atua).
- **Chatwoot é o transport único** de mensagens — o n8n nunca fala direto com a Meta para conversar.
- **Qualidade conversacional acima de tudo.**

### 1.6 Diagrama de contexto

```mermaid
flowchart LR
    L["Lead"] -->|WhatsApp / Formulário| CW["Chatwoot<br/>transport único"]
    CW -->|webhook| N8N["n8n<br/>workflows"]
    N8N -->|POST mensagens| CW
    CW -->|Meta Cloud API| L
    N8N --> SB[("Supabase<br/>Postgres + pgvector")]
    N8N --> RD[("Redis<br/>batching")]
    N8N -->|cérebro| ANT["Anthropic<br/>Claude Sonnet 4.6 + Haiku"]
    N8N -->|Whisper de entrada + embeddings| OAI["OpenAI"]
    N8N -->|agenda a call| GC["Google Calendar"]
    N8N -->|enriquecimento| EXT["Apify · Jina · Gemini"]
    N8N -.->|HSM administrativo| META["Meta WhatsApp"]
```

---

## 2. Regras de negócio

### 2.1 O gate da IA (quando a Mariana responde)

A Mariana só processa e responde quando **nenhum** destes bloqueios está ativo (lógica real do nó `Final Gate Decision` no Inbound):

| Bloqueio | Condição |
|---|---|
| `team_not_mariana` | o `team` da conversa **não** é o **6** |
| `label_disabled` | a conversa tem label `ai_disabled`, `atendimento_humano` **ou** `agendado` |
| `opt_out` | o contato está com `do_not_contact = true` |
| `empty_or_sticker` | a mensagem está vazia (ex.: figurinha) |

O **eixo central é a posse (`team`)**: o team é lido **fresco do payload** do Chatwoot a cada mensagem (`conversation.meta.team.id`), com o banco (`conversations.current_team_id`) como fallback. Se a conversa chega sem team (lead novo), o fluxo a reivindica para o team 6.

| Team | Nome (Chatwoot) | Significado | IA |
|---|---|---|---|
| **6** | mariana sdr | lead sendo qualificado pela Mariana | **Ativa** |
| **7** | atendimento marco | ação humana requerida | Desligada |
| **8** | acompanhamento | call agendada / pós-call / nurture | Desligada |
| **9** | desqualificados | fora do perfil | Desligada |

### 2.2 Qualificação por fit (sem score)

A Mariana qualifica **por comportamento**, conforme o system prompt do agente:
- **Interesse + fit mínimo** (quer crescer, tem como investir/operar) → conduz para a call: se o lead quer agendar, `schedule_meeting`; se qualificou mas "não agora", `schedule_followup`.
- **Desqualificado** (sem interesse ou sem condição de investir/operar) → fechamento humano e gentil no mesmo turno + `request_handoff_marco` outcome `unqualified`.
- ICP: empresas de **qualquer nicho** com capacidade de investir e operar o crescimento. **Qualifica pelo fit, não pelo segmento.**

### 2.3 Para onde a conversa vai (mudanças de team)

| Ação | Efeito | Team destino |
|---|---|---|
| `schedule_meeting` (Calendar_Booker) | cria evento no Google Calendar (45 min, com Meet) + label `agendado` + lembrete pré-call + confirmação | **8** |
| `request_handoff_marco` `qualified` / `lead_request` / `compliance` / `escalation_price` | label correspondente + nota privada para o Marco | **7** |
| `request_handoff_marco` `unqualified` | label `unqualified`, `leads.status='unqualified'` | **9** |
| Label `ai_disabled` / `atendimento_humano` (evento `conversation_updated`) | Marco assumiu manualmente | **7** |
| Cancelamento de agendamento | remove label `agendado` | volta a **6** |

### 2.4 Follow-up — cadência e janelas

Workflow agendado (cron a cada 15 min) que nutre quem não engajou:

- Estágios **D+1 / D+3 / D+7 / mensal**, cada um com um template HSM (`followup_d1/d3/d7/mensal`).
- **Janela de 24 h da Meta:** dentro da janela → mensagem livre; fora → **template HSM** aprovado (com folga de ~60 s contra desvio de relógio).
- **Elegibilidade:** `status='scheduled'`, vencido, `do_not_contact=false`, conversa no **team 6** (ou tipos especiais `pre_call_reminder` / `nps_followup`), e o lead não respondeu desde que o follow-up foi criado. Lotes de 50, com `FOR UPDATE SKIP LOCKED`.
- Após enviar, agenda o próximo estágio.

### 2.5 Opt-out (LGPD)

Palavras de descadastro detectadas no Inbound marcam `do_not_contact = true`, aplicam a label `opt_out` e confirmam ao lead. A partir daí, nenhuma mensagem proativa é enviada.

### 2.6 As memórias

| Memória | O que é | Quem **escreve** | Quem **lê** |
|---|---|---|---|
| **`lead_facts`** | Dados do lead em key-value (negócio, objetivo, dor, faturamento, decisor, instagram, cidade…) | Extrator a cada turno no Inbound (`Extract Profile`, via Claude Haiku) | O agente (injetado no prompt como "Perfil conhecido") + o Marco (custom attributes do contato no Chatwoot) |
| **`summary` / dossiê** | Contexto do negócio (posicionamento, gaps, ganchos) | **O Pesquisador** (grava em `conversation_summaries.summary` e em `enriquecimento.dossier`) | O agente (injetado no prompt como "Dossiê do negócio") + o Marco (atributo `dossie` do contato no Chatwoot) |
| **Chat buffer** | Memória de sessão (curto prazo) | n8n (Postgres Chat Memory) | O agente (janela de 25 turnos, escopo `mariana_{conversation_id}`) |

> O agente **lê** `lead_facts` e `summary`; ele **não** os escreve — a escrita é responsabilidade do fluxo (extrator) e do Pesquisador.

### 2.7 Enriquecimento (gatilho determinístico)

Quando o lead informa o **@Instagram**, o Inbound dispara — de forma assíncrona (`Fire Pesquisador`, sem esperar) — o **Pesquisador**, que coleta dados públicos (perfil, posts, reels via Apify; site via Jina; análise visual via Gemini), sintetiza um dossiê (Claude) e grava o `summary`/dossiê (DB) e os atributos `negocio`/`instagram`/`dossie` no contato do Chatwoot. Se o lead está ativo (team 6, sem opt-out, mensagem nas últimas 24 h), envia uma **mensagem proativa** personalizada.

### 2.8 Idempotência e batching

- **Idempotência:** cada mensagem recebe um carimbo em `messages.metadata`; o fluxo só processa se ainda não houver `processed_at`, e grava `processed_at` ao final. Webhooks duplicados (o Chatwoot entrega "pelo menos uma vez") são pulados.
- **Batching:** mensagens em rajada são agrupadas no Redis (janela de ~30 s) e processadas como um único turno.

---

## 3. Fluxo lógico e visual

### 3.1 Máquina de estados (posse da conversa)

```mermaid
stateDiagram-v2
    state "Team 6 · Mariana SDR" as T6
    state "Team 8 · Acompanhamento" as T8
    state "Team 7 · Atendimento humano" as T7
    state "Team 9 · Desqualificados" as T9

    [*] --> Novo
    Novo --> T6: claim automático
    T6 --> T6: schedule_followup
    T6 --> T8: schedule_meeting
    T6 --> T7: handoff qualified/lead_request/compliance/escalation
    T6 --> T7: label ai_disabled ou atendimento_humano
    T6 --> T9: handoff unqualified
    T8 --> T6: agendamento cancelado
    T8 --> T8: pos_call NPS
    T7 --> [*]
    T9 --> [*]
```

O **opt-out** é ortogonal: marca `do_not_contact` e silencia a IA sem mudar o team.

### 3.2 Fluxo do Inbound (ponta a ponta)

```mermaid
flowchart TD
    WH["Webhook Chatwoot"] --> PR["Parse Webhook"]
    PR --> RT{"Route by Event"}
    RT -->|message_created| AUD{"É áudio?"}
    AUD -->|sim| TR["Transcreve · Whisper"]
    AUD -->|nao| CG["Compute Gates · labels/opt-out"]
    TR --> CG
    CG --> BAT["Batching Redis · janela 30s"]
    BAT --> FG{"Final Gate<br/>team=6 e sem bloqueios?"}
    FG -->|bloqueia| BLK["Log bloqueado · IA silencia"]
    FG -->|libera| UP["Upsert contact/conv/lead + idempotência"]
    UP --> PROC{"já processado?"}
    PROC -->|sim| SKIP["Skip duplicado"]
    PROC -->|nao| OPT{"Opt-out?"}
    OPT -->|sim| OO["do_not_contact + confirma"]
    OPT -->|nao| AG["Chama MARIANA_Agent"]
    AG --> RESP{"Tem resposta?"}
    RESP -->|nao| FB["Fallback + log silent error"]
    RESP -->|sim| SEND["Split em bolhas → POST Chatwoot"]
    SEND --> EX["Extrai lead_facts · Haiku"]
    EX --> MIR["Espelha perfil no Chatwoot"]
    MIR --> ENR{"@Instagram novo?"}
    ENR -->|sim| FIRE["Dispara Pesquisador · async"]
    ENR -->|nao| MK["Mark Processed + Heartbeat"]
    FIRE --> MK
    RT -->|conversation_updated| CU["Side-effects: ai_disabled→7 · pos_call→NPS"]
    RT -->|conversation_created| CC["Claim Team 6"]
```

### 3.3 Sequência de um turno qualificado

```mermaid
sequenceDiagram
    participant L as Lead
    participant CW as Chatwoot
    participant N as n8n Inbound
    participant DB as Supabase
    participant AG as MARIANA_Agent
    participant CL as Claude Sonnet 4.6

    L->>CW: mensagem via WhatsApp
    CW->>N: webhook message_created
    N->>DB: gate (team=6 + sem bloqueios) + idempotência
    N->>AG: executa com contexto
    AG->>DB: carrega lead_facts + summary + memória
    AG->>CL: prompt + histórico + RAG
    CL-->>AG: resposta + chamadas de tool
    AG-->>N: response_text
    N->>CW: POST mensagem(ns) em bolhas
    CW->>L: entrega resposta
    N->>DB: extrai lead_facts + mark processed
```

---

## 4. Integração e sistemas

### 4.1 Sistemas e papéis

| Sistema | Papel | Credencial (n8n) |
|---|---|---|
| **Chatwoot** | Transport único de mensagens (WhatsApp Cloud); webhooks → n8n; labels, custom attributes, team | `chatwoot` |
| **n8n** | Orquestração (todos os workflows) | — |
| **Supabase** (Postgres + pgvector) | Banco de negócio + memória longa + RAG | `supabase` |
| **Redis** | Batching de mensagens em rajada | `redis` |
| **Anthropic** | Cérebro (Claude Sonnet 4.6) + extrator de `lead_facts` (Haiku) + síntese do dossiê | `anthropic` |
| **OpenAI** | Transcrição de áudio de entrada (Whisper) + embeddings do RAG | `openai` |
| **Google Calendar** | Disponibilidade (FreeBusy) + criação do evento da call | `google_calendar` |
| **Apify / Jina / Gemini** | Enriquecimento: scraping Instagram / leitura de site / análise visual | (no Pesquisador) |
| **Meta WhatsApp** | Apenas administrativo de HSM | `meta_admin` |

### 4.2 Chatwoot é o transport

- Existe **um inbox**: WhatsApp Cloud (id 4). **Não há inbox de Instagram.** Os dois pontos de entrada são **WhatsApp** e **Formulário** (o formulário cria a conversa nesse inbox WhatsApp e dispara um HSM de boas-vindas).
- O Inbound trata os eventos `message_created`, `conversation_updated` e `conversation_created`.
- O n8n envia mensagens via API do Chatwoot (`POST /conversations/{id}/messages`). A Meta só é tocada para HSM administrativo.

### 4.3 Mapa de dados (Supabase — 13 tabelas)

| Tabela | Guarda |
|---|---|
| `contacts` | O lead (phone, name, instagram_handle, email, chatwoot_contact_id, `do_not_contact`, consent_marketing) |
| `conversations` | A conversa (uuid + `chatwoot_conversation_id`, channel, state, `current_team_id`, last_inbound/outbound_at, turn_count) |
| `messages` | Mensagens (+ `metadata` jsonb usado para idempotência) |
| `lead_facts` | Dados do lead em key-value (+ `confidence`, `source_message_id`) |
| `conversation_summaries` | O `summary` (contexto do negócio para o agente) |
| `enriquecimento` | `dossier` (jsonb) + `dossier_text` + `raw` + `status`/`claimed_at`/`done_at` |
| `leads` | Qualificação (origem, status, qualification_score, observations) |
| `follow_ups` | Fila da cadência (tipo, due_at, status, template_key, attempt_count) |
| `agendamentos` | Calls (scheduled_at, duration, calendar_event_id, meeting_url, status, outcome) |
| `events` | Auditoria/observabilidade (workflow_success, infra_error, opt_out, etc.) |
| `rag_knowledge_base` | Conhecimento da Alma vetorizado (pgvector) |
| `settings` | Configuração key-value |
| `n8n_chat_histories` | Buffer de memória de sessão do agente |

`conversations.id` é **uuid** (interno) e `chatwoot_conversation_id` é **text** (id do Chatwoot) — não confundir.

### 4.4 Como os workflows se conectam

```mermaid
flowchart TD
    subgraph Entrada
      INB["Inbound_Chatwoot"]
      FRM["Inbound_Form"]
    end
    AGT["MARIANA_Agent"]
    subgraph Tools
      TCS["Tool_Chatwoot_Sync"]
      TDB["Tool_DB"]
      TRH["Tool_Request_Handoff"]
      CAL["Calendar_Booker"]
    end
    PSQ["Pesquisador_v2"]
    FUP["Followup_Scheduler"]
    CW2["Chatwoot"]
    GC2["Google Calendar"]

    INB --> AGT
    INB -->|@instagram| PSQ
    INB -->|opt-out / espelha perfil| TCS
    AGT -->|set_label_and_attr| TCS
    AGT -->|schedule_meeting| CAL
    AGT -->|request_handoff_marco| TRH
    AGT -->|schedule_followup| TDB
    PSQ -->|proativo| AGT
    CAL -->|label + team| TCS
    CAL --> GC2
    TRH --> TCS
    FUP -->|cadência| CW2
    INB --> CW2
```

> Observabilidade: `Error_Logger` (errorTrigger global) grava falhas em `events`. `Health_Check` (pings + `health_snapshot()`) existe mas está **inativo** no momento.

---

## 5. Casos de uso e exceções

Cada caso: **gatilho → o que acontece → estado resultante**.

### 5.1 Casos felizes

| # | Caso | Gatilho | O que acontece | Estado final |
|---|---|---|---|---|
| 1 | Qualifica e agenda | Lead no WhatsApp | Conversa consultiva, qualifica pelo fit, `schedule_meeting` cria a call (Calendar + Meet) e confirma | **Team 8** |
| 2 | Lead via formulário | Submissão do formulário | Cria contato/conversa no Chatwoot (team 6) + HSM de boas-vindas; ao responder, segue o fluxo normal | **Team 6** |
| 3 | Enriquecimento → proativo | Lead informa o @Instagram | Pesquisador monta o dossiê; se o lead está ativo, a Mariana envia uma mensagem proativa personalizada | **Team 6** |

### 5.2 Exceções de fluxo

| Exceção | Gatilho | Tratamento | Estado |
|---|---|---|---|
| Opt-out | Palavra de descadastro | `do_not_contact=true`, label `opt_out`, confirmação | Team inalterado, IA silencia |
| Webhook duplicado | Reentrega do Chatwoot | Idempotência (`processed_at`) pula | Sem efeito |
| Mensagens em rajada | Vários fragmentos | Batching Redis agrupa em um turno | Team 6 |
| Áudio do lead | Mensagem de áudio | Transcrição via Whisper antes do agente | Team 6 |
| Fora da janela 24 h | Follow-up a enviar | Usa **template HSM** | Conforme cadência |
| Lead pede humano | `request_handoff_marco` `lead_request` (inclui "é robô?" 2×) | Label + nota privada | **Team 7** |
| Preço fora de alçada | `escalation_price` | Handoff com contexto | **Team 7** |
| Conteúdo sensível | `compliance` (médico/jurídico/financeiro) | Handoff `compliance_hold` | **Team 7** |
| Desqualificado | `unqualified` | Fechamento humano + handoff | **Team 9** |
| Marco assume manual | Label `ai_disabled` / `atendimento_humano` | IA desliga; move para humano | **Team 7** |
| Pós-call (NPS) | Label `pos_call` | Agenda follow-up de NPS (24 h) | Team 8 |
| Reagendamento / cancelamento | Tool de calendário | Atualiza/cancela; cancelamento devolve à Mariana | Resched: 8 · Cancel: **6** |
| Lead some | Sem resposta | Cadência D+1/D+3/D+7/mensal | Team 6 |
| Erro de infraestrutura | Falha em qualquer workflow | `Error_Logger` grava em `events` | — |

---

## 6. Mapeamento de jornada do usuário

```mermaid
flowchart TD
    START["Lead inbound"] --> CH{"Canal"}
    CH -->|WhatsApp| T6["Team 6 · Mariana qualifica"]
    CH -->|Formulário| HSM["HSM boas-vindas"]
    HSM --> T6
    T6 -->|dá @Instagram| ENR["Enriquecimento → proativo"]
    ENR --> T6
    T6 -->|fit + agenda| SCH["schedule_meeting"]
    SCH --> T8["Team 8 · Acompanhamento"]
    T6 -->|vou pensar| FUP["schedule_followup<br/>cadência D1/D3/D7/mensal"]
    FUP -->|responde| T6
    FUP -->|silêncio| COLD["esfria · nurture"]
    T6 -->|sem fit| T9["Team 9 · Desqualificado"]
    T6 -->|pede humano / preço / compliance| T7["Team 7 · Atendimento humano"]
    T8 -->|pós-call| NPS["NPS follow-up"]
    T6 -->|opt-out| OO["do_not_contact · IA silencia"]
    T6 -->|Marco assume label| T7
```

### Caminhos narrados
- **A — Qualifica e agenda:** WhatsApp → **T6** → `schedule_meeting` → **T8** → pós-call dispara NPS.
- **B — "Vou pensar":** WhatsApp → **T6** → `schedule_followup` → cadência; responde → volta a **T6**; some → esfria.
- **C — Formulário:** submissão → conversa em **T6** + HSM boas-vindas → segue como A/B.
- **D — Enriquecimento proativo:** dá o @ cedo → Pesquisador → mensagem proativa → conversa segue em **T6** mais rica.
- **E — Desqualificado:** **T6** → sem fit → fechamento → handoff `unqualified` → **T9**.
- **F — Precisa de humano:** **T6** → pediu humano / preço / compliance → handoff → **T7**.
- **G — Opt-out:** a qualquer momento → `do_not_contact` → IA silencia.
- **H — Marco assume:** label `ai_disabled` / `atendimento_humano` → IA desliga → **T7**.

---

## 7. Apêndice técnico

### A.1 Inventário de workflows (14)

| Ativo | ID | Nome | Trigger | Papel |
|---|---|---|---|---|
| ✅ | LscWE6oIDXmHEByT | MARIANA_Inbound_Chatwoot | webhook | Receptor de mensagens; gate, batching, idempotência, chama o agente, extrai facts, dispara enriquecimento (56 nós) |
| ✅ | 0DrLHqMpX4m9dsbH | MARIANA_Agent | executeWorkflow | Cérebro (Claude Sonnet 4.6) + memória + RAG + tools (13 nós) |
| ✅ | tZnvDD9D3zrgl7Ck | MARIANA_Inbound_Form | webhook | Canal de formulário; cria contato/conversa + HSM boas-vindas (16 nós) |
| ✅ | h61GX5RNsEnVSlQg | MARIANA_Calendar_Booker | executeWorkflow | Agenda/lista slots/reagenda/cancela call (27 nós) |
| ✅ | FIA7Ft9fTdk8gtjv | MARIANA_Followup_Scheduler | schedule `*/15` | Cadência de nutrição (16 nós) |
| ✅ | XczArAuefzWNDgno | MARIANA_Pesquisador_v2 | executeWorkflow | Enriquecimento (Apify+Jina+Gemini→Claude) + proativo (21 nós) |
| ✅ | IEwWtUlgZb98zZnQ | MARIANA_Tool_Chatwoot_Sync | executeWorkflow | Aplica labels / custom attributes / team / nota privada (12 nós) |
| ✅ | OXuKcweyFmoKLN6v | MARIANA_Tool_DB | executeWorkflow | Persistência: semeia o follow-up D+1 (3 nós) |
| ✅ | fm9yChgcrPXd95e9 | MARIANA_Tool_Request_Handoff | executeWorkflow | Mapeia outcome → team + label + status (6 nós) |
| ✅ | Kmdx9C76KtORuOFh | MARIANA_Error_Logger | errorTrigger | Error workflow global → `events` (2 nós) |
| ⬜ | Zc10Av1eOdwwUy4I | MARIANA_Health_Check | schedule `*/10` | Pings (Chatwoot, Meta, Supabase, OpenAI, Anthropic, Redis, Google Calendar) + `health_snapshot()` (inativo) |
| ⬜ | AWIOpghz2rEgg1Y9 | MARIANA_Pesquisador | executeWorkflow | Enriquecimento (inativa) |
| ⬜ | Idx4OaLOey2gBsvF | MARIANA_TEST_Failing_Workflow | — | Infra de teste do error handling (inativo) |
| ⬜ | 6ypgoptVyRGTxjOU | MARIANA_TEST_Trampoline | — | Infra de teste (inativo) |

### A.2 Cérebro (MARIANA_Agent)

- **LLM:** Claude Sonnet 4.6 (`temperature` 0.4, `maxTokensToSample` 1024).
- **Memória:** Postgres Chat Memory, `sessionKey = mariana_{conversation_id}`, `contextWindowLength` 25.
- **Contexto injetado:** `Load Lead Facts + Summary` lê `conversation_summaries.summary`, `lead_facts` (agregados), a conversa e o contato; o prompt apresenta isso como "Perfil conhecido" e "Dossiê do negócio".
- **5 tools:**

| Tool | Tipo | Destino |
|---|---|---|
| `buscar_conhecimento` | vectorStore PGVector | RAG sobre `rag_knowledge_base` |
| `schedule_meeting` | toolWorkflow | Calendar_Booker (`h61GX5RNsEnVSlQg`) — modes list_slots/create/reschedule/cancel |
| `request_handoff_marco` | toolWorkflow | Tool_Request_Handoff (`fm9yChgcrPXd95e9`) — outcomes qualified/escalation_price/compliance/unqualified/lead_request |
| `schedule_followup` | toolWorkflow | Tool_DB (`OXuKcweyFmoKLN6v`) — semeia o follow-up D+1 |
| `set_label_and_attr` | toolWorkflow | Tool_Chatwoot_Sync (`IEwWtUlgZb98zZnQ`) |

### A.3 Outros workflows (essencial)

- **Inbound_Chatwoot:** Webhook → Parse → Route by Event → (áudio? → Whisper) → Compute Gates → Load Conv State → **Final Gate Decision** → Upsert contact/conv/lead → idempotência (`To Process?` / `Mark Processed`) → Call Agent → split em bolhas → POST Chatwoot → **Extract Profile (Haiku) → Upsert Profile → espelha no Chatwoot** → `Check Enrich Needed` → **Fire Pesquisador** (async). Ramos: `conversation_updated` (`ai_disabled`→team 7, `pos_call`→NPS) e `conversation_created` (claim team 6).
- **Calendar_Booker:** `Build Context` → `Create Event` (Google Meet) → `Persist Agendamento` → `Apply Label + Team` (label `agendado`, team 8) → `Create Pre-call Reminder` → confirmação (free-form/HSM). Suporta também list_slots (FreeBusy), reschedule e cancel (volta team 6).
- **Followup_Scheduler:** cron 15 min → `Pick Eligible Follow-Ups` → `Compute Window 24h` → envia free-form (dentro da janela) ou HSM (fora) → `Schedule Next or Close`.
- **Tool_Request_Handoff:** `Build Plan` (outcome → team/label/status) → `Persist Lead State` → `Call Chatwoot Sync` (labels + nota privada para o Marco).
- **Tool_Chatwoot_Sync:** merge de labels + patch de custom attributes + assignment (team) + nota privada.
- **Pesquisador_v2:** Apify (perfil/posts/reels) + Jina (site) + Gemini Vision → `Synthesize Dossier` (Claude) → `Save Dossier` (`enriquecimento` + `conversation_summaries.summary`) → `Write Contact Dossier` (Chatwoot: `negocio`/`instagram`/`dossie`) → `Proactive Guard` → mensagem proativa via Agent.

### A.4 Supabase — notas

- **pgvector** ativo; `rag_knowledge_base(content, embedding, metadata, source_file, chunk_index)` com 43 chunks (embeddings OpenAI).
- Funções relevantes: `health_snapshot()`, `get_setting()`, `set_updated_at()` (trigger). 
- `messages.metadata` (jsonb) carrega o carimbo de idempotência (`processed_at`).

### A.5 Configuração

A configuração vive **nos nós** que a usam: URL e account do Chatwoot, inbox WhatsApp (4), parâmetros do Google Calendar (45/15/5 min), horário comercial, os teams (6/7/8/9) e a cadência de follow-up estão cravados nos respectivos workflows. O liga/desliga de cada workflow é o `active` nativo do n8n. *(A tabela `settings` do Supabase deixou de ser consumida pelos workflows; o `DROP` está pendente.)*

### A.6 Convenções e gotchas

- **Gate de posse**: o `team` é lido fresco do payload (`conversation.meta.team.id`), com o banco como fallback; recalculado a cada mensagem.
- `conversations.id` (uuid interno) ≠ `chatwoot_conversation_id` (text) — tools/Supabase usam o uuid; a API do Chatwoot usa o id do Chatwoot.
- `queryReplacement` do Postgres sempre em array.
- Webhook do Inbound = resposta imediata (Chatwoot é at-least-once); idempotência via `messages.metadata`.
- Chatwoot é o transport — nunca chamar a Meta direto para mensagens.

---

*Documento auditado nó a nó contra n8n + Chatwoot + Supabase em 2026-06-07.*
