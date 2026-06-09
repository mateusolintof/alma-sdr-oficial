# MARIANA — Projeto Completo

> **Documento mestre do projeto.** É a referência canônica do que a Mariana é, da lógica de negócio e da máquina de estados que governa o fluxo — alinhando o **porquê** (negócio) ao **como** (engenharia). Serve tanto para pessoas quanto para IAs que precisam entender o sistema de ponta a ponta.
>
> **Como este doc se encaixa:**
> - **Este arquivo** = o que o sistema é e como o fluxo funciona, de ponta a ponta (retrato conceitual + técnico).
> - **`CLAUDE.md` / `AGENTS.md`** = regras de trabalho ao mexer no projeto.
> - **Implementação viva** = os workflows no n8n. Este documento e os workflows descrevem o mesmo sistema.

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

A **Mariana** é uma **SDR conversacional humanizada** da **Agência Alma** — uma agência digital full-service (conteúdo e social, tráfego pago, tecnologia/IA e automação comercial, social commerce) que atende **qualquer nicho**. Ela não é um robô de roteiro: é um **produto conversacional** que conduz uma conversa consultiva real, com propriedade sobre marketing e estratégia, adaptando-se ao que o lead diz.

A Mariana **nunca se apresenta como IA**. Ela trabalha **para a Alma** e qualifica leads para o **Marco**, o **closer** que conduz e fecha a call de 45 minutos.

### 1.2 O problema que o sistema resolve

A Alma recebe **leads inbound** que precisam ser atendidos **na hora, 24/7**, qualificados pelo **fit** e levados a uma call — sem fila, sem esquecimento, e sem gastar o tempo do closer triando curioso. O sistema automatiza o **topo e o meio do funil comercial** com qualidade de gente, entregando ao Marco apenas o que está **quente e qualificado**, já com contexto pronto.

### 1.3 Objetivo

> Transformar uma mensagem inbound fria em uma **call de 45 min agendada** com um lead **qualificado pelo fit** e um **dossiê de contexto** pronto — de forma humana e personalizada — e, quando o lead não engaja na hora, **nutri-lo** até converter ou desqualificar.

### 1.4 Divisão de trabalho

| Papel | Quem | Faz |
|---|---|---|
| **SDR** | **Mariana** (IA, no n8n) | Capta → qualifica (consultivo, pelo fit) → enriquece contexto → agenda → nutre |
| **Closer** | **Marco** (humano) | Conduz a call de 45 min e **fecha**. Recebe o lead qualificado com dados + dossiê prontos |

A Mariana **protege o tempo do Marco** — esse é o ROI do sistema.

### 1.5 Princípios de arquitetura

- **O agente conversa; o fluxo cuida do transporte e do estado.** O n8n trata de forma **determinística** o que é mecânico: receber a mensagem (via Chatwoot), aplicar o gate de posse, garantir idempotência e agrupar rajadas. O **agente** conduz a conversa e decide, via **tools**, o que persistir, quando enriquecer, quando agendar e quando passar pro humano. O **conhecimento da Alma (RAG)** é *pull*: o agente busca quando precisa.
- **O diferencial é conversacional.** A Mariana adapta perguntas, exemplos e linguagem ao lead, distingue o que foi **confirmado** do que é **inferido**, e nunca recita dado cru de volta. O prompt é o que ensina o agente a usar o contexto com naturalidade.
- **Estado = posse = team do Chatwoot**, lido **fresco a cada mensagem**. Não há flag global travada.
- **Chatwoot é o transport único** de mensagens — o n8n nunca fala direto com a Meta para conversar.
- **Memória em camadas.** Dados do lead (`lead_facts`), contexto do negócio (`summary`/dossiê do enriquecimento) e memória de sessão (buffer da conversa) são coisas distintas, com escopos distintos.

### 1.6 Diagrama de contexto

```mermaid
flowchart LR
    L["Lead"] -->|WhatsApp / Formulário| CW["Chatwoot<br/>transport único"]
    CW -->|webhook · eventos| N8N["n8n<br/>orquestração"]
    N8N -->|POST mensagens| CW
    CW -->|Meta Cloud API| L
    N8N --> SB[("Supabase<br/>Postgres + pgvector")]
    N8N --> RD[("Redis<br/>batching")]
    N8N -->|cérebro do agente| OAI["OpenAI<br/>gpt-5.4-mini + Whisper + embeddings"]
    N8N -->|agenda call| GC["Google Calendar"]
    N8N -->|enriquecimento| EXT["Apify · Jina · Gemini Vision"]
    N8N -.->|HSM administrativo| META["Meta WhatsApp"]
```

---

## 2. Regras de negócio

### 2.1 O gate central — posse = team

A IA só atua quando a conversa pertence ao **team da Mariana**. O team é lido **fresco** do payload do Chatwoot (`conversation.meta.team.id`) a cada mensagem e espelhado em `conversations.current_team_id`.

| Team | Nome | Significado | IA Mariana |
|---|---|---|---|
| **6** | Mariana SDR | Lead sendo qualificado pela Mariana | **Ativa** |
| **7** | Atendimento humano | Ação requerida do Marco (handoff, pediu humano, compliance, preço fora de alçada) | Desligada |
| **8** | Acompanhamento | Passivo: call agendada, pós-call, nurture | Desligada |
| **9** | Desqualificados | Fora do perfil / sem interesse | Desligada |

> O team **6** é o único onde a Mariana responde. Em qualquer outro, ela silencia — mesmo que o lead continue mandando mensagem. A posse é a chave que liga/desliga o agente.

### 2.2 Qualificação por fit (sem score rígido)

A Mariana qualifica **por comportamento**, não por um score numérico fechado. Por padrão:

- **Lead com interesse + fit mínimo** (quer crescer, tem como investir/operar) → **qualificado** → caminho de **agendamento**.
- **Fora do perfil / sem interesse / sem condição** → **desqualificado** (com fechamento humano antes do handoff).
- **Qualificado mas "não agora"** ("deixa eu pensar") → **follow-up** + fechamento gentil.

O ICP é amplo: **empresas de qualquer nicho** que querem crescer com marketing digital, tráfego pago e tecnologia.

### 2.3 Agendar × Handoff — para onde o lead vai

Há **duas formas** de a conversa sair do team 6, e elas levam a destinos diferentes:

**(a) Agendamento** — quando o lead qualifica e marca a call:

| Ação do agente | Efeito | Team destino |
|---|---|---|
| `schedule_meeting` | Cria evento no Google Calendar (45 min, com Meet) + registra o agendamento + lembrete pré-call + marca `leads.status='qualified'` | **8 — Acompanhamento** |

**(b) Handoff** — quando a conversa precisa de um humano ou encerra:

| Outcome (`request_handoff_marco`) | Label aplicada | `leads.status` | Team destino |
|---|---|---|---|
| `qualified` | `qualified` | `qualified` | **7** |
| `lead_request` (pediu humano) | `lead_request` | — | **7** |
| `compliance` (conteúdo sensível) | `compliance_hold` | — | **7** |
| `escalation_price` (preço fora de alçada) | `escalation_price` | — | **7** |
| `unqualified` | `unqualified` | `unqualified` | **9** |

> **Nuance:** agendar é o caminho de sucesso (→ 8) e já marca o lead como qualificado; o handoff é o caminho humano (→ 7) ou de encerramento (→ 9). São ações distintas, com destinos distintos.

### 2.4 Follow-up — cadência e janelas

Quando o lead não engaja, a Mariana mantém uma **cadência de nutrição** (workflow agendado, roda a cada 15 min):

| Estágio | Atraso | Template HSM |
|---|---|---|
| D+1 | 24 h (86 400 s) | `followup_d1` |
| D+3 | 72 h (259 200 s) | `followup_d3` |
| D+7 | 7 dias (604 800 s) | `followup_d7` |
| Mensal | 30 dias (2 592 000 s) | `followup_mensal` |

Regras que governam o envio:

- **Janela de 24 h da Meta:** dentro da janela → mensagem **livre** (free-form); fora da janela → **template HSM** aprovado. Há uma folga (`grace`) de 60 s contra desvio de relógio.
- **Horário comercial:** envios respeitam `business_hours` (America/Sao_Paulo, 09:00–18:00, seg–sex) e feriados; fora disso, reagenda para o próximo horário útil.
- **Gate por posse:** a cadência só dispara para conversas no **team 6** (exceto tipos especiais como o lembrete pré-call).
- **`do_not_contact`:** leads marcados com `do_not_contact = true` são excluídos da nutrição e de qualquer mensagem proativa.

### 2.5 As três memórias (não confundir)

| Memória | O que é | Quem escreve | Quem lê |
|---|---|---|---|
| **`lead_facts`** | **Dados** do lead (key-value: negócio, objetivo, dor, faturamento, decisor, instagram, cidade…) | O agente, via `salvar_info`, a cada dado novo | O agente (personalizar) + o Marco (via atributos do contato no Chatwoot) |
| **`summary`** | **Contexto do negócio** enxuto (posicionamento, gaps, ganchos) | O enriquecimento (Pesquisador) | O agente, na conversa |
| **`dossiê`** | Briefing **rico** do negócio | O enriquecimento (Pesquisador) | O Marco (card do contato no Chatwoot, atributo `dossie`) |
| **Chat buffer** | Memória de **sessão** (curto prazo) | n8n / LangChain | O agente (janela de 25 turnos, escopo `mariana_{conversation_id}`) |

`lead_facts` e `summary`/`dossiê` são **memória longa** (escopo por contato); o chat buffer é **memória de sessão** (escopo por conversa).

### 2.6 Enriquecimento (disparado pelo agente)

Quando o lead **informa o @Instagram** (ou o site), o agente chama a tool `pesquisar_perfil`, que dispara — de forma **assíncrona** — o **Pesquisador**. Ele coleta dados públicos (perfil, posts, reels, site, análise visual) e produz:
- o **`summary`** (enxuto, para o agente personalizar a conversa), e
- o **`dossiê`** (rico, para o Marco),

cada um com um nível de **confiança** associado, e com diretrizes anti-alucinação na síntese (só afirma o que os dados sustentam).

Se o lead estiver ativo (team 6, sem `do_not_contact`, com mensagem recente) e a confiança for suficiente, o Pesquisador pode disparar uma **mensagem proativa** personalizada assim que a pesquisa fica pronta. Quando a confiança é baixa, o material não vira gancho na conversa — o agente apenas segue conhecendo o lead com naturalidade.

### 2.7 Idempotência e batching

- **Idempotência (não responder duas vezes ao mesmo evento):** o Chatwoot entrega webhooks "pelo menos uma vez". Cada mensagem é "reivindicada" (`claimed_at`) no INSERT e marcada `processed_at` ao final; duplicados são ignorados, retries após falha são reprocessados.
- **Batching (agrupar mensagens picotadas):** mensagens em rajada são agrupadas no Redis por uma **janela de silêncio** (debounce). Cada nova mensagem reinicia a contagem; quando o silêncio se completa, **só a última** dispara o turno, agregando todas as mensagens do intervalo num único texto — para a Mariana responder à ideia completa, não a cada fragmento.

### 2.8 Kill switches

- **Nenhum workflow lê kill switch em banco.** Inbound e Followup_Scheduler ligam/desligam pelo `active` nativo do n8n. O gate da IA no Inbound é só posse (`team` 6) + opt-out (`do_not_contact`) + mensagem não-vazia.
- A `settings` deixou de ser lida como freio (o Followup agora carrega `grace`/`business_hours` cravados no próprio nó). *(A tabela `settings` foi **dropada em 2026-06-08** — ver apêndice.)*

---

## 3. Fluxo lógico e visual

### 3.1 Máquina de estados (posse da conversa)

```mermaid
stateDiagram-v2
    state "Team 6 · Mariana SDR (IA ativa)" as T6
    state "Team 8 · Acompanhamento (passivo)" as T8
    state "Team 7 · Atendimento humano (ação)" as T7
    state "Team 9 · Desqualificados" as T9

    [*] --> Novo
    Novo --> T6: claim automático
    T6 --> T6: schedule_followup
    T6 --> T8: schedule_meeting
    T6 --> T7: request_handoff_marco
    T6 --> T7: label ai_disabled (Marco assume)
    T6 --> T9: handoff unqualified
    T7 --> [*]
    T9 --> [*]
```

**Leitura:** todo lead nasce em **6** (a Mariana atua). Daí ele só sai por uma ação concreta: **agendar** (→ 8), **handoff** por algum motivo humano (→ 7), ou **desqualificação** (→ 9). Mudanças na call já agendada (reagendar/cancelar) são conduzidas pelo Marco.

### 3.2 Fluxo do Inbound (ponta a ponta)

```mermaid
flowchart TD
    WH["Webhook Chatwoot"] --> PR["Parse Webhook<br/>valida account_id · dropa echo"]
    PR --> RT{"Route by Event"}
    RT -->|message_created| AUD{"É áudio?"}
    AUD -->|sim| TR["Transcreve · Whisper"]
    AUD -->|nao| GT["Compute Gates"]
    TR --> GT
    GT --> BAT["Batching Redis · debounce"]
    BAT --> GATE{"Final Gate<br/>team = 6 · não opt-out · texto?"}
    GATE -->|bloqueia| BLK["Log bloqueado · IA silencia"]
    GATE -->|libera| UP["Upsert contact/conv/lead/message<br/>claim de idempotência"]
    UP --> PROC{"processed_at nulo?"}
    PROC -->|duplicado| SKIP["Skip"]
    PROC -->|novo| AG["Chama MARIANA_Agent"]
    AG --> RESP{"Tem resposta?"}
    RESP -->|nao| FB["Fallback + log silent error"]
    RESP -->|sim| SEND["Split em bolhas → POST Chatwoot"]
    SEND --> MK["Mark Processed"]
    RT -->|conversation_updated| CU["Side-effects de team/labels<br/>ai_disabled → team 7"]
    RT -->|conversation_created| CC["Claim Team 6"]
```

> O Inbound é enxuto: ele recebe, decide a posse, agrupa, garante idempotência e **chama o agente**. Persistir dados do lead, enriquecer o perfil, agendar e dar handoff são decisões do **agente**, feitas via tools — não há essa lógica embutida no Inbound.

### 3.3 Sequência de um turno

```mermaid
sequenceDiagram
    participant L as Lead
    participant CW as Chatwoot
    participant N as n8n Inbound
    participant AG as MARIANA_Agent
    participant LLM as OpenAI gpt-5.4-mini
    participant DB as Supabase

    L->>CW: mensagem via WhatsApp
    CW->>N: webhook message_created
    N->>DB: gate team=6 + claim idempotência
    N->>AG: executa com a mensagem
    AG->>DB: carrega lead_facts + summary + memória
    AG->>LLM: prompt + histórico + (RAG sob demanda)
    LLM-->>AG: resposta + chamadas de tool
    AG->>DB: persiste (ex.: salvar_info grava lead_facts)
    AG-->>N: texto da resposta
    N->>CW: POST mensagem(ns)
    CW->>L: entrega resposta
    N->>DB: mark processed
```

---

## 4. Integração e sistemas

### 4.1 Sistemas e papéis

| Sistema | Papel | Credencial canônica (n8n) |
|---|---|---|
| **Chatwoot** | Transport único de mensagens (WhatsApp Cloud); webhooks → n8n; leitura/escrita de labels, atributos, team | `chatwoot` |
| **n8n** | Orquestração — toda a lógica de negócio | — |
| **Supabase** (Postgres + pgvector) | Banco de negócio + memória longa + RAG | `supabase` |
| **Redis** | Batching de mensagens em rajada | `redis` |
| **OpenAI** | Cérebro do agente (gpt-5.4-mini) + transcrição de áudio (Whisper) + embeddings do RAG | `openai` |
| **Google Calendar** | Disponibilidade + criação do evento da call do Marco | `google_calendar` |
| **Apify / Jina / Gemini** | Enriquecimento (scraping Instagram, leitura de site, análise visual) | (do Pesquisador) |
| **Meta WhatsApp** | Apenas administrativo de HSM (templates) | `meta_admin` |

### 4.2 Chatwoot é o transport — princípio inegociável

- Inbox WhatsApp do tipo **WhatsApp Cloud** (o Chatwoot fala Meta nativamente).
- n8n **recebe webhook do Chatwoot** (`message_created`, `message_updated`, `conversation_created`, `conversation_updated`, `conversation_typing_on`) e **envia via API do Chatwoot** (`POST /conversations/{id}/messages`).
- A Meta só é tocada para **gerenciar HSMs** administrativamente.

### 4.3 Mapa de dados (Supabase)

| Tabela | Guarda |
|---|---|
| `contacts` | O lead (telefone, nome, instagram, `do_not_contact`, id Chatwoot) |
| `conversations` | A conversa (uuid interno + `chatwoot_conversation_id`, canal, `current_team_id`, timestamps) |
| `messages` | Histórico de mensagens (+ `metadata` jsonb usado para idempotência) |
| `lead_facts` | Dados do lead em key-value |
| `conversation_summaries` | O `summary` (contexto do negócio para o agente) |
| `enriquecimento` | Dossiê rico + dados brutos da pesquisa (+ confiança + status/claim) |
| `leads` | Qualificação (origem, status, score, observações) |
| `follow_ups` | Fila da cadência de nutrição |
| `agendamentos` | Calls agendadas (evento, Meet, status) |
| `events` | Auditoria/observabilidade (health, erros, sucessos) |
| `assignments` | Atribuição de conversa (team/agente) |
| `rag_knowledge_base` | Conhecimento da Alma vetorizado (pgvector, 1536 dims) |

### 4.4 Como os workflows se conectam

```mermaid
flowchart TD
    subgraph Entrada
      INB["Inbound_Chatwoot"]
      FRM["Inbound_Form"]
    end
    subgraph Cerebro["Cérebro"]
      AGT["MARIANA_Agent"]
    end
    subgraph Tools
      TCS["Tool_Chatwoot_Sync"]
      TDB["Tool_DB"]
      TRH["Tool_Request_Handoff"]
      CAL["Calendar_Booker"]
      TSV["Tool_Save_Info"]
      TEN["Tool_Enrich"]
    end
    subgraph Async["Assíncrono"]
      PSQ["Pesquisador"]
      FUP["Followup_Scheduler"]
    end
    subgraph Obs["Observabilidade"]
      HLT["Health_Check"]
      ERR["Error_Logger"]
    end
    CW2["Chatwoot"]
    DB2[("Supabase")]

    INB --> AGT
    INB --> CW2
    FRM -->|HSM boas-vindas| CW2
    AGT --> TCS
    AGT --> TDB
    AGT --> TRH
    AGT --> CAL
    AGT --> TSV
    AGT --> TEN
    TEN -->|dispara| PSQ
    PSQ -->|proativo| AGT
    PSQ --> CW2
    TRH --> TCS
    FUP -->|cadência| CW2
    CAL --> GC2["Google Calendar"]
    HLT --> DB2
    ERR --> DB2
```

> O agente é alimentado pelo Inbound (não tem trigger próprio de mensagem) e age através de **workflows-tool**. Um WF escreve estado que outro lê: o handoff move o team que o gate do Inbound passa a ler; o Calendar move para acompanhamento e marca o lead qualificado; o `salvar_info` grava `lead_facts` que o agente injeta no turno seguinte; o `pesquisar_perfil` dispara o enriquecimento, que devolve `summary`/dossiê e pode responder de forma proativa.

---

## 5. Casos de uso e exceções

Cada caso descreve: **gatilho → o que acontece → estado resultante**.

### 5.1 Casos felizes

| # | Caso | Gatilho | O que acontece | Estado final |
|---|---|---|---|---|
| 1 | **Qualifica e agenda (WhatsApp)** | Lead inbound no WhatsApp | Mariana conduz a conversa consultiva, qualifica pelo fit e marca a call (Google Calendar + Meet) | **Team 8** (call na agenda) |
| 2 | **Lead via formulário** | Submissão do formulário | Cria contato/conversa no Chatwoot (team 6) e dispara **HSM de boas-vindas**; ao responder, entra no fluxo normal | **Team 6** → qualifica |
| 3 | **Enriquecimento → proativo** | Lead informa o @Instagram | O agente chama `pesquisar_perfil`; o Pesquisador coleta e sintetiza `summary`/dossiê; se o lead está ativo e a confiança é suficiente, a Mariana envia uma mensagem proativa personalizada | **Team 6** (conversa mais rica) |

### 5.2 Exceções de fluxo

| Exceção | Gatilho | Tratamento | Estado |
|---|---|---|---|
| **Lead pede para parar** | "não quero mais contato" | O agente encerra cordialmente em 1 mensagem, sem insistir | Team inalterado |
| **Webhook duplicado** | Reentrega do Chatwoot | Idempotência (`processed_at`) ignora o duplicado | Sem efeito |
| **Mensagens em rajada** | Lead manda vários fragmentos | Batching (Redis, janela de silêncio) agrupa em um turno | Team 6 |
| **Fora da janela 24 h** | Follow-up a enviar | Usa **template HSM** em vez de mensagem livre | Conforme cadência |
| **Fora do horário comercial** | Follow-up a enviar | Reagenda para o próximo horário útil | Conforme cadência |
| **Lead pede humano** | `request_handoff_marco` `lead_request` | Label + nota privada para o Marco | **Team 7** |
| **Preço fora de alçada** | `escalation_price` | Handoff com contexto | **Team 7** |
| **Conteúdo sensível** | `compliance` (médico/jurídico/financeiro) | Handoff `compliance_hold` | **Team 7** |
| **Desqualificado** | `request_handoff_marco` `unqualified` | Fechamento humano antes; label `unqualified` | **Team 9** |
| **Marco assume manual** | Label `ai_disabled` / `atendimento_humano` em `conversation_updated` | IA desliga; move para humano | **Team 7** |
| **Áudio do lead** | Mensagem de áudio | Transcrição via Whisper antes do agente | Team 6 |
| **Lead some** | Sem resposta | Entra na cadência D+1/D+3/D+7/mensal | Team 6 |
| **Reagendamento / cancelamento** | Mudança na call agendada | Conduzido pelo Marco | Team 8 |
| **Erro de infraestrutura** | Falha em qualquer workflow | `Error_Logger` registra em `events` | — |

---

## 6. Mapeamento de jornada do usuário

Os caminhos possíveis de ponta a ponta. O **team** indica a posse em cada passo.

```mermaid
flowchart TD
    START["Lead inbound"] --> CH{"Canal"}
    CH -->|WhatsApp| T6["Team 6 · Mariana qualifica"]
    CH -->|Formulário| HSM["HSM boas-vindas"]
    HSM --> T6
    T6 -->|dá @Instagram| ENR["pesquisar_perfil → enriquecimento → proativo"]
    ENR --> T6
    T6 -->|fit + agenda| SCH["schedule_meeting"]
    SCH --> T8["Team 8 · Acompanhamento"]
    T6 -->|vou pensar| FUP["schedule_followup<br/>cadência D1/D3/D7/mensal"]
    FUP -->|responde| T6
    FUP -->|silêncio| COLD["esfria · nurture"]
    T6 -->|sem fit| T9["Team 9 · Desqualificado"]
    T6 -->|pede humano / preço / compliance| T7["Team 7 · Atendimento humano"]
    T6 -->|Marco assume label| T7
```

### Caminhos narrados

- **A — Qualifica e agenda:** WhatsApp → **T6** (qualifica) → `schedule_meeting` → **T8**. *Caminho de sucesso.*
- **B — "Vou pensar":** WhatsApp → **T6** → `schedule_followup` → cadência; se responde, volta a **T6**; se some, esfria em nurture.
- **C — Formulário:** submissão → contato/conversa em **T6** + **HSM de boas-vindas** → ao responder, segue como o caminho A/B.
- **D — Enriquecimento proativo:** lead dá o @ → o agente chama `pesquisar_perfil` → Pesquisador monta `summary`/dossiê → (se ativo e com confiança) mensagem **proativa** personalizada → conversa continua em **T6** mais rica.
- **E — Desqualificado:** **T6** → sem fit → fechamento humano → handoff `unqualified` → **T9**.
- **F — Precisa de humano:** **T6** → pediu humano / preço fora de alçada / conteúdo sensível → handoff → **T7**. Também quando o Marco assume manualmente (label `ai_disabled`).

---

## 7. Apêndice técnico

> Parte voltada à engenharia/onboarding. IDs reais de workflows.

### A.1 Inventário de workflows

| ID | Nome | Trigger | Papel |
|---|---|---|---|
| `fvQzWoIDMOjPCX78` | MARIANA_Inbound_Chatwoot_v4 | Webhook | Receptor único de mensagens; gate, batching, idempotência, chama o agente |
| `720ctWGuuJg3EyRx` | MARIANA_Agent v3 | executeWorkflow | Cérebro (OpenAI gpt-5.4-mini) + memória + RAG + tools |
| `ZjFXkgc1khhHoUIJ` | MARIANA_Calendar_Booker_v3 | executeWorkflow | Agenda a call (Google Calendar + Meet), marca o lead qualificado, move para acompanhamento |
| `FIA7Ft9fTdk8gtjv` | MARIANA_Followup_Scheduler | Cron `*/15` | Cadência de nutrição (janela 24 h + horário comercial) |
| `Zc10Av1eOdwwUy4I` | MARIANA_Health_Check | Cron `*/10` | Pings dos serviços + `health_snapshot()` → `events` |
| `vue9B9uKlP4pmFvO` | MARIANA_Tool_Chatwoot_Sync_v2 | executeWorkflow | Aplica labels / atribuição de team / nota privada (Chatwoot) |
| `i3taPBbO9FXre3NB` | MARIANA_Tool_DB v2 | executeWorkflow | Semeia o follow-up da cadência |
| `fm9yChgcrPXd95e9` | MARIANA_Tool_Request_Handoff | executeWorkflow | Mapeia outcome → team + label + status |
| `DB1yfnMEtFvVzeM1` | MARIANA_Tool_Save_Info | executeWorkflow | Grava `lead_facts` + espelha atributos do contato no Chatwoot |
| `tfvYiYNvLy9E2vJs` | MARIANA_Tool_Enrich | executeWorkflow | Dispara o enriquecimento (Pesquisador) de forma assíncrona |
| `SACdvgzHgmRx8bAD` | MARIANA_Pesquisador_v3 | executeWorkflow | Enriquecimento (Apify + Jina + Gemini Vision + síntese com confiança) + proativo |
| `tZnvDD9D3zrgl7Ck` | MARIANA_Inbound_Form | Webhook | Canal de formulário; cria contato/conversa + HSM de boas-vindas |
| `Kmdx9C76KtORuOFh` | MARIANA_Error_Logger | errorTrigger | Error workflow global → `events` (`infra_error`) |

### A.2 Deep-dive resumido

**Inbound_Chatwoot** — Webhook (`responseMode: onReceived`) → Parse (valida `account_id`, dropa echo de mensagens próprias) → Route by Event → (áudio? → Whisper) → Compute Gates → Batching Redis (debounce por silêncio) → **Final Gate** (`team == 6`, não opt-out, texto não-vazio) → Upsert (contact/conversation/lead/message, claim de idempotência em `messages.metadata`) → checa `processed_at` → **chama o Agent** → split em bolhas + POST no Chatwoot → Mark Processed. Ramos paralelos: `conversation_updated` (side-effects de team/labels: `ai_disabled` → team 7) e `conversation_created` (claim do team 6).

**Agent** — `Load Lead Facts + Summary` → `Prep Agent Input` → **Mariana SDR Agent** (LangChain). LLM OpenAI **gpt-5.4-mini** (sem teto de tokens de saída, `maxIterations` 8). Memória: Postgres Chat Memory (`sessionKey = mariana_{conversation_id}`, 25 turnos). RAG: `buscar_conhecimento` (PGVector sobre `rag_knowledge_base`). O agente decide tudo via tools (ver A.5) — não há IFs de roteiro no workflow. O system prompt é imperativo: define gatilhos explícitos para cada tool no topo.

**Calendar_Booker** — Monta a config de calendário (inline no nó `Build Context`, sem ler banco) → cria evento (45 min, Google Meet) → persiste `agendamentos` (status `agendado`) e marca `leads.status='qualified'` → cria lembrete pré-call → move a conversa para o team de acompanhamento (8). SQL com `queryReplacement` em **array**.

**Followup_Scheduler** — A cada 15 min: carrega config de janela (`Load Window Config`: `grace` + horário comercial cravados no nó) → seleciona follow-ups elegíveis (`FOR UPDATE SKIP LOCKED`, só `team` 6 ou tipos especiais) → por item, calcula janela 24 h e horário comercial → envia free-form (dentro da janela) ou template HSM (fora) → marca enviado → agenda o próximo estágio. *(Liga/desliga pelo `active` nativo do n8n.)*

**Tool_Save_Info** — Recebe `contact_id` + `facts` (objeto) → upsert em `lead_facts` (`ON CONFLICT (contact_id, key)`) → carrega o perfil completo → espelha os atributos no **contato** do Chatwoot (`custom_attributes`).

**Tool_Enrich** — Recebe `contact_id` + `conversation_id` + `instagram` → **normaliza o handle** (aceita `@handle`, `handle` ou URL `instagram.com/...`) → guarda contra reprocessamento (não dispara se já está rodando/pronto) → dispara o **Pesquisador** em modo fire-and-forget.

**Tool_Chatwoot_Sync** — Merge de labels (união/remoção) + atribuição de team/agente + nota privada, via API do Chatwoot.

**Tool_Request_Handoff** — Mapeia o `outcome` (tabela em §2.3) → atualiza `leads.status` + `conversations.current_team_id` → chama o Tool_Chatwoot_Sync (labels + nota privada para o Marco) → loga o evento.

**Pesquisador** — Claim (`status='running'`) → gate de suficiência de input → Apify (perfil/posts/reels) + Jina (site) + Gemini Vision (imagens) → **síntese do dossiê** (temperatura 0, anti-alucinação, schema estruturado, com **confiança**) → grava `enriquecimento.dossier`/`dossier_text` + `conversation_summaries.summary` → escreve `negocio`/`instagram`/`dossie` no contato do Chatwoot → **guarda de proatividade** (team 6 + `do_not_contact=false` + `last_inbound_at` < 24 h + confiança suficiente) → se passa, chama o Agent em modo proativo e posta a mensagem.

**Health_Check / Error_Logger** — Health: pings dos serviços + `SELECT health_snapshot()` → INSERT `events('health_check')`. Error_Logger: é o `errorWorkflow` global; em qualquer falha, grava `events('infra_error')` com workflow/nó/execução/erro.

### A.3 Schema Supabase (essencial)

- **pgvector** ativo. `rag_knowledge_base(content, embedding vector(1536), metadata, source_file, chunk_index)` com índice IVFFLAT cosine.
- `conversations.id` é **uuid** (interno); `chatwoot_conversation_id` é **text** — não confundir (tools/Supabase usam o uuid; a API do Chatwoot usa o id do Chatwoot).
- `messages.metadata` (jsonb) carrega `claimed_at`/`processed_at` (idempotência two-phase, sem DDL).
- `lead_facts` é tabela key-value por contato; `conversation_summaries.summary` é texto por contato; `enriquecimento.dossier` é jsonb e carrega o nível de confiança da pesquisa.
- Função `health_snapshot()` agrega saúde (conversas silenciosas, leads travados, follow-ups falhando, erros de infra, heartbeat, contagens por team/status).

### A.4 Configuração (nativa — sem tabela `settings`)

A tabela `settings` foi **dropada em 2026-06-08** (junto com as functions órfãs `get_setting` e `assert_settings_seeded`) — nenhum workflow a lia. A configuração vive nativamente; backup das 35 chaves antigas em `.claude/backups/settings-backup-2026-06-08.json`.

- **Kill switch:** o `active` nativo do n8n, por workflow. Não há flag global em banco.
- **Tuning cravado nos nós:** `business_hours` + `grace` da janela 24h no Followup (`Load Window Config`); cadência (`d1/d3/d7/monthly`) e templates HSM no `Compute Window 24h`; duração/buffer/lookahead/`calendar_id` no Calendar_Booker (`Build Context`); modelo (`gpt-5.4-mini`), `max_iterations`, `rag_top_k`/`rag_min_similarity` nos nós do Agent.
- **Identidade Chatwoot/Meta e teams (6/7/8/9):** cravados nas URLs/expressões dos nós (ex.: `accounts/1/...`) e no código (ex.: `TEAM_MARCO=7` no Tool_Request_Handoff).

### A.5 Tools do agente

| Tool | Workflow alvo | Efeito |
|---|---|---|
| `buscar_conhecimento` | (RAG interno) | Recupera conhecimento da Alma do `rag_knowledge_base` (pgvector) |
| `salvar_info` | Tool_Save_Info | Grava `lead_facts` (objeto com o que aprendeu) + espelha no contato do Chatwoot |
| `pesquisar_perfil` | Tool_Enrich → Pesquisador | Dispara o enriquecimento do perfil do lead (aceita @, handle ou URL) |
| `schedule_meeting` | Calendar_Booker | Agenda a call (→ team 8; marca o lead qualificado) |
| `request_handoff_marco` | Tool_Request_Handoff | Handoff por outcome (→ team 7/9) |
| `schedule_followup` | Tool_DB | Semeia o primeiro follow-up (D+1) |
| `set_label_and_attr` | Tool_Chatwoot_Sync | Aplica label / atribuição no Chatwoot (marcação para o time humano filtrar) |

**System prompt (resumo):** "Você é a Mariana, SDR da Agência Alma — humana, consultiva, entende de marketing. Qualifica leads pelo fit e agenda calls de 45 min com o Marco (closer). Nunca diz que é IA. PT-BR natural, mensagens curtas (2–4 linhas), uma pergunta por vez, trata pelo primeiro nome. Pede cedo o @ do Instagram e o objetivo, e ao receber o @ chama `pesquisar_perfil`. Salva cada dado novo do lead com `salvar_info`. Para qualquer fato sobre serviços/preços/processo, usa `buscar_conhecimento` — nunca inventa. Conduz para a call e usa `schedule_meeting`; se for 'não agora', `schedule_followup`; sem fit, fechamento humano + `request_handoff_marco`. Conteúdo sensível → handoff `compliance`. Nunca promete resultados nem cita valores."

### A.6 Convenções e gotchas

- **`queryReplacement` sempre em array** (`={{ [a, b, c] }}` → `$1,$2,$3`). A forma com vírgulas vira string e quebra o bind.
- **Conversão de tipos nas fronteiras de tool/sub-workflow.** As chamadas `executeWorkflow`/`toolWorkflow` rodam com *Attempt To Convert Types* ligado: o Chatwoot manda números (ex.: id da conversa) e o schema do trigger espera string — sem a conversão, o valor não bate e a chamada falha.
- **Idempotência two-phase** em `messages.metadata` (sem DDL): `claimed_at` no INSERT; reprocessa só se `processed_at IS NULL` e claim antigo; `processed_at` ao final.
- **Data-flow:** um nó consome a saída do nó que o alimenta (`$json`); desconfie de `$('OutroNó')` que "pula" o alimentador.
- **Team lido fresco** do payload (`conversation.meta.team.id`) — a posse é recalculada a cada mensagem, não travada em flag.
- **Webhook = `responseMode: onReceived`** (200 instantâneo; o Chatwoot é at-least-once).
- **Chatwoot é o transport** — nunca chamar a Meta direto para mensagens (apenas HSM administrativo).
- **`pesquisar_perfil` aceita @, handle ou URL** — a normalização do handle acontece dentro do Tool_Enrich.

---
