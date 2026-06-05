# ESTADO DE IMPLEMENTAÇÃO — Mariana / Agência Alma

> **Arquivo oficial e completo do que foi feito × o que está pendente.**
> Fonte de verdade do *progresso*. Consolida `docs/BACKLOG-IMPLEMENTACAO.md` (prioridades), `docs/TASKS-REFATORACAO.md` (tarefas), `docs/ANALISE-GAPS-JORNADA.md` (diagnóstico) e `docs/MAPA-DEPARA-TEAM-GATING.md` (design do gating).
> **Última atualização:** 2026-06-03, **após verificação ao vivo** (Supabase via psql + n8n via API). Todo ajuste daqui pra frente entra no [Changelog](#changelog).

---

## 🔭 O FATO QUE IMPORTA (verificado ao vivo)

A estrutura toda está **presente e ativa** — migrations aplicadas, workflows ativos, gate por team no ar. **MAS o fluxo nunca processou uma conversa real ponta a ponta.** Prova no banco:

- `public.conversations` = **0 linhas**.
- `public.events`: **306 `health_check`, 2 `workflow_success`, 1 `infra_error`** — e **zero** evento de negócio (nenhum `handoff_complete`, qualificação, agendamento, mensagem processada de verdade).

Tradução: **não há prova de funcionamento real, mas também não há mais "dependência quebrada".** O que faltava confirmar (e eu tinha chutado como risco) está **OK**. O que falta de verdade é **rodar com tráfego real** e cobrir os buracos que a verificação expôs (abaixo).

### As 3 "dependências de risco" que eu tinha levantado — TODAS DERRUBADAS pela verificação
| Suspeita anterior | Realidade verificada |
|---|---|
| Migrations 006/007/008 talvez não aplicadas | ✅ **Aplicadas.** `current_team_id` existe; `health_snapshot()` é a versão de reconciliação (rodou e retornou dados); `agendamentos_one_active_per_conv` existe. |
| `Tool_Request_Handoff` talvez `active=false` | ✅ **`active=true`.** `Build Plan` + `Update Conv Owner Flow` (com `current_team_id`) confirmados no nó vivo. |
| `Check IA Match`/takeover removidos sem mecanismo de transição | ✅ Nós **confirmados ausentes**. ⚠️ O mecanismo de takeover-sem-label **ainda é gap real** (ver Ressalvas). |

---

## Legenda de status (revisada — agora baseada em verificação)
| Símbolo | Significado |
|---|---|
| ✅ | **VERIFICADO ao vivo** — presente e ativo no serviço real (schema/nó/active confirmado nesta passada). **Não** é prova de E2E. |
| 🟡 | **EDITADO, não re-verificado** nesta passada (inferido das edições da sessão). |
| 🔴 | **PENDENTE** — não feito. |
| ⚠️ | **RESSALVA** — presente, mas com defeito/lacuna real confirmado. |
| 🔒 | Exige **aprovação humana** (escrita prod / ativação / DDL / credencial). |

> **Limite de confiança:** ✅ = "está lá e ativo", não "funciona com lead real". Com `conversations=0`, **nada está provado E2E.** Só um teste com mensagem real prova isso.

## Prioridades do dono (NÃO inverter)
P0 agente conversacional → P1 correção estrutural (team) → P2 observabilidade → P3/P4 garantias/dores → P5 segurança. Ondas 0–4 antes do P0 (red-team precisa do fluxo alinhado).

---

## Verificação ao vivo — 2026-06-03 (o que eu realmente olhei)

**Supabase (psql, read-only):**
- `conversations.current_team_id` → existe (integer). ✅
- `health_snapshot()` → versão de reconciliação; executada agora: `overall_status:ok`, `silent_no_reply:[]`, `rag_chunks_count:43`, `workflow_heartbeat:{MARIANA_Inbound_Chatwoot: 17:52}`, `infra_errors_24h:1`. ✅
- `agendamentos_one_active_per_conv` (UNIQUE, `WHERE status='agendado'`) → existe. ✅
- enum `owner_flow` → `ai_active, human_daytime, handoff_marco, ai_unqualified, opt_out, agendado, compliance_hold` (7; **sem `dormant`**).
- `events` → colunas `id, event_type, conversation_id, contact_id, payload, created_at` → **sem coluna `severity`** (R2.1 real-pendente).
- `settings` → `team_mariana_ativa_id=6`, `team_atendimento_humano_id=7`, `team_acompanhamento_id=8`, `rag_min_similarity=0.75`, `claude_model_id="claude-sonnet-4-6-20250514"`, **`workflows_enabled.MARIANA_Followup_Scheduler=false`** (follow-up desligado por settings).
- `conversations`=0 linhas; `events`=306 health / 2 success / 1 infra_error.

**n8n (API):** todos os `MARIANA_*` `active=true`. Inbound, Agent, Calendar, Form, Followup, Tool_DB, Tool_Request_Handoff, Tool_Chatwoot_Sync, Health_Check, Error_Logger — ativos. `errorWorkflow` central anexado.

**Inbound (`LscWE6oIDXmHEByT`) — trace real dos nós:**
- `Check IA Match`, `Human Takeover?`, `Flip owner_flow Human`, `Log Human Takeover` → **ausentes** (removidos). ✅
- `Final Gate Decision` → gateia por `current_team_id`: `null`→claim, `6`→passa, `7/8`→`team_not_mariana` (bloqueia); + `empty_or_sticker`, `killswitch_global`, `workflow_disabled`, `opt_out`. ✅ Lógica sã.
- `Load Conv State` → lê de `Batch Aggregate` (o bugfix está no ar) e seleciona `current_team_id`. ✅
- `Needs Claim?` → `Claim Team 6` (POST `/assignments` `team_id:6` no Chatwoot) → `Upsert`. ✅
- `Upsert Contact + Conv` → INSERT com `current_team_id=6`; `ON CONFLICT` mantém `COALESCE(current_team_id, 6)`. **O team 6 persiste no banco.** ✅
- `Call MARIANA_Agent` → `onError=continueErrorOutput` → `Fallback Reply` (anti-silêncio wired). `Has Response?` (`response_text` notEmpty) → `Send Reply` / `Fallback`. ✅

---

## ONDA 0 — Espinha dorsal (observabilidade base)
| Item | Status | Verificado |
|---|---|---|
| `errorWorkflow` central nos 10 workflows | ✅ | Anexado (`Kmdx9C76KtORuOFh`) em todos. |
| Idempotência `ON CONFLICT` por message_id | ✅ parcial | Two-phase claim na `messages.metadata` confirmado no Upsert do Inbound. Form/Calendar 🔴. |
| Disciplina `neverError` só em infra | 🔴 | — |

## ONDA 1 — Gating por TEAM `[P1]`
| Task | Status | Nota (verificada) |
|---|---|---|
| **R1.1** Mapa de-para | ✅ | `docs/MAPA-DEPARA-TEAM-GATING.md`. |
| **R1.2** Gate por team no Inbound | ✅ | `Final Gate Decision` + `Needs Claim?`/`Claim Team 6` + Upsert persiste team 6. **Migration 006 aplicada.** |
| **R1.3** Aposentar `Check IA Match`/takeover | ✅ nós / ⚠️ gap | Nós removidos (confirmado). **RESSALVA:** takeover manual sem label não sai do team 6 (ver Ressalvas R1.3). |
| **R1.4** Simplificar `Route by Event` | 🟡 parcial | `Route by Event` ainda bifurca `Incoming or Outgoing?` + `Handle conversation_updated`. Enxugar pendente. |
| **R1.5** Handoff transfere TEAM 🔒 | ✅ | `Tool_Request_Handoff` **active=true**; `Update Conv Owner Flow` grava `current_team_id` (7/null por outcome); `unqualified`→team null (não entope fila). |
| **R1.6** Máquina de estados enxuta | 🔴 | `owner_flow`/`human_locked` ainda no schema e no `Load Conv State`. Não eliminado. |
| **R1.7** uuid × chatwoot id | ✅ | Claim usa chatwoot id; Update usa uuid. Coerente. |

## ONDA 2 — Observabilidade `[P2]`
| Task | Status | Nota (verificada) |
|---|---|---|
| **R2.1** Schema `events` + `severity` 🔒 | 🔴 | **Confirmado:** tabela `events` **sem coluna `severity`**. |
| **R2.2** Instrumentar negócio/transição | 🟡 parcial | `Log Silent Error`/`Log Inbound Blocked`/`Heartbeat` no Inbound; cobertura ampla 🔴. |
| **R2.3** Heartbeat `workflow_success` | ✅ | Nó `Heartbeat` no ar; `workflow_heartbeat` aparece no `health_snapshot()`. |
| **R2.4** Health-Check REAL 🔒 | ✅ | `health_snapshot()` de reconciliação rodando (silent_no_reply, stuck_qualifying, heartbeat, infra_errors). |
| **R2.5** Erros silenciosos | 🟡 parcial | `Log Silent Error` cobre resposta vazia/erro do agente; RAG-vazio recorrente / envio-não-confirmado 🔴. |
| **R2.6** Métricas além do ASX | 🔴 | latência/custo/taxa — não há. |
| **R2.7** Contrato p/ painel | 🔴 | — |

## ONDA 3 — Garantias de fluxo (anti-silêncio) `[P3]`
| Task | Status | Nota (verificada) |
|---|---|---|
| **R3.1** Fallback Reply determinístico | ✅ parcial | `Fallback Reply` no caminho do agente (`onError`+`Has Response?`). Outros terminais (sticker/killswitch/blocked) ainda silenciam → 🔴. |
| **R3.2** `onError`+`retryOnFail` no agente | ✅ | `Call MARIANA_Agent` `onError=continueErrorOutput`→Fallback. `retryOnFail` interno (Embed/TTS) 🟡. |
| **R3.3** Nunca enviar vazio | ✅ | `Has Response?` (`response_text` notEmpty) bloqueia vazio → Fallback. |
| **R3.4** Validar envio (2xx + message_id) | 🔴 ⚠️ | **Confirmado:** `Send Reply` e `Fallback Reply` sem `onError`/sem checagem de 2xx/`message_id`. Falha de envio = erro de execução (logado), **lead sem mensagem e sem fallback do fallback**. |
| **R3.5** Mensagem na transição | 🟡 parcial | `Confirm Opt-out` existe (após `Apply Opt-out Label`). Ponte no handoff 🔴. |
| **R3.6** Estado não-ativo nunca silencia | 🔴 | terminais de bloqueio só logam. |
| **R3.7** Disciplina `neverError` | 🔴 | — |

## ONDA 4 — Dores específicas `[P4]`
| Task | Status | Nota (verificada) |
|---|---|---|
| **R4.1** HSM real 🔒 | 🟡 parcial | Followup decide free-form vs HSM pela janela 24h (descrição do wf); detecção/`template` por estágio **não re-verificada** nesta passada. |
| **R4.2** Opt-out LGPD | 🟡 parcial | `do_not_contact_keywords` em settings; `Opt-out?`→`Handle Opt-out`→`Apply Label`→`Confirm Opt-out`. Regex de fronteira/re-opt-in 🔴. |
| **R4.3** Anti-double-booking 🔒 | ✅ índice / 🔴 freebusy | UNIQUE index **existe**. Revalidação FreeBusy pré-create **não re-verificada** → tratar como 🔴 até olhar o Calendar Booker. |
| **R4.4** Watchdog/SLA | 🔴 | — |
| **R4.5** Cancelar cadência | 🟡 parcial | Freshness gate no Followup (não re-verificado nesta passada). Escrever `owner_flow=agendado` na conversão 🔴 (enum tem o valor, falta quem escreve). |
| **R4.6** Idempotência 3 canais | 🟡 parcial | Inbound ✅; Form/Calendar 🔴. |

## ONDA 5 — Segurança `[P5]`
| Task | Status | Nota |
|---|---|---|
| **R5.1** Alerta out-of-band ao Marco 🔒 | 🔴 | Registrado; falta dono escolher canal. |
| **R5.2** Auth no webhook do Form | 🔴 | Não re-verificado; assumir público até checar. |

## P0 — Auditoria do agente `[gated por Ondas 0–4 + fluxo provado]`
| Task | Status |
|---|---|
| **A0.1** Red-team conversacional | 🔴 BLOQUEADO — precisa do fluxo **provado com tráfego real** primeiro. |
| **A0.2** Ajuste fino (prompt/tools/RAG) | 🔴 BLOQUEADO. |

---

## Migrations (SQL) — estado REAL de aplicação
> ⚠️ **Não há ledger `supabase_migrations.schema_migrations`** (migrations aplicadas à mão, não via CLI). Estado abaixo confirmado **pelo schema real**, não por registro.

| Migration | O que faz | Aplicada? (verificado) |
|---|---|---|
| 006 `current_team_id` | `ALTER TABLE conversations ADD current_team_id integer` | ✅ **SIM** (coluna existe). |
| 007 `health_snapshot()` | função de reconciliação | ✅ **SIM** (def. nova confirmada, rodou). |
| 008 unique index | `agendamentos_one_active_per_conv` | ✅ **SIM** (índice existe). |
| **R2.1** `events.severity` | adicionar coluna severity | 🔴 **NÃO** (coluna ausente). |

## Ressalvas REAIS encontradas na verificação (não inventadas)
1. **R1.3 — takeover manual sem label = janela de risco.** Gate lê `current_team_id` do banco. `Upsert` fixa 6; `Handoff` grava 7; **label `atendimento_humano`** sincroniza via `Conv Update Side-effects`. Mas **mover o team na UI do Chatwoot sem aplicar label NÃO escreve no banco** → a IA continua respondendo por cima do humano. Falta a regra de automação Chatwoot (decisão 8.1 do MAPA) ou sync de team no `conversation_updated`.
2. **R3.4 — envio ao lead sem rede.** `Send Reply` e `Fallback Reply` não checam 2xx/`message_id` e não têm `onError`. Falha de Chatwoot/Meta → execução erra (logada no Error_Logger), **lead fica sem mensagem**, sem segundo fallback.
3. **Follow-up desligado por settings:** `workflows_enabled.MARIANA_Followup_Scheduler=false` (apesar do workflow `active=true` no n8n). Cadência **não dispara** enquanto isso. Confirmar se é intencional.
4. **`events.severity` ausente** → R2.1 (contrato de painel) bloqueado até DDL.
5. **Zero tráfego real** → nenhuma das ✅ acima é prova de E2E.

## Workflows tocados (todos `active=true`, verificado)
`MARIANA_Inbound_Chatwoot` (LscWE6oIDXmHEByT) · `MARIANA_Tool_Request_Handoff` (fm9yChgcrPXd95e9) · `MARIANA_Followup_Scheduler` (FIA7Ft9fTdk8gtjv) · `MARIANA_Inbound_Form` (tZnvDD9D3zrgl7Ck) · `MARIANA_Calendar_Booker` (h61GX5RNsEnVSlQg) · `MARIANA_Agent` (0DrLHqMpX4m9dsbH) · `MARIANA_Tool_DB` (OXuKcweyFmoKLN6v) · `MARIANA_Tool_Chatwoot_Sync` · `MARIANA_Health_Check` · `MARIANA_Error_Logger`.

---

## Próximo passo
A estrutura está no ar e coerente; o que falta é **prova real + 5 ressalvas**. Duas frentes:
- **Provar E2E:** mensagem real → webhook real → entrega real (dentro da janela 24h), acompanhando execução no n8n e estado no banco.
- **Fechar ressalvas** (ordem do dono): R1.3 (takeover sync) → R3.4 (validar envio) → R2.1 (`severity`) → confirmar follow-up on/off → demais pendências por onda.

---

## Changelog
- **2026-06-05 — Claude** — **Auditoria de coerência cross-workflow + correções C1–C7** (detalhe em `docs/TASKS-REFINO.md`). Confrontados Inbound_Form, Followup, Calendar, Tool_Chatwoot_Sync, Tool_DB com as lógicas novas. `Tool_Chatwoot_Sync` = OK (estável). Corrigidos: **C1** Calendar grava `current_team_id=8` no banco ao agendar (antes só Chatwoot → gate do Followup divergia); **C2** removida rota/nó `set_fact` morto do Tool_DB; **C3** cancelamento devolve team→6 (banco+Chatwoot); **C4** Followup deixa `pre_call_reminder`/`nps_followup` furarem o gate de team; **C5** texto d3 do Followup deixou de citar "clinicas"; **C6** Inbound_Form passa a semear `lead_facts` (nó `Seed Form Profile`) — antes o agente começava cego apesar do form; **C7** Inbound_Form atribui team 6 já na criação. **Decisão de produto do dono:** agendou → IA silenciada (muda de team), Marco assume; notificação ao Marco depois. Verif: re-GET + SQL em `BEGIN;…ROLLBACK;`.
- **2026-06-05 — Claude** — **TASKS-REFINO T1–T6 + cluster T2/T3/T4 implementados** (detalhe e verificação em `docs/TASKS-REFINO.md`, seção Changelog). Resumo: **T1** eco outgoing morto no `Parse Webhook` + `Incoming or Outgoing?` removido. **T6** `Load Last Agent Msg` dá contexto da última pergunta ao `Extract Profile`. **T5** 4ª saída `conversation_created`→`Claim Team 6 on Create` (⚠️ depende de o evento estar assinado no webhook). **T2** máquina `owner_flow`/`ai_enabled`/`human_locked` aposentada em 6 workflows (gate = team `current_team_id`; opt-out = `do_not_contact`); corrigidos de quebra: bug de alias `f`/`c` no Followup `Pick Eligible` e ausência de `current_team_id` no Form. **T4** `Load Conv State` reduzido às 4 leituras vivas. **T3** `Tool_Request_Handoff` reescrito limpo (sem owner_flow): registra `leads.status`+team, move team no Chatwoot, label+nota privada, loga; **unqualified→team 9 (Desqualificados)** + status `unqualified`; fallback do desqualificado via **prompt** (agente fecha personalizado, fluxo não duplica); `set_label_and_attr` sem `team_id:0`/`assignee:0`. **Verificação:** aplicado via REST + re-GET + SQL novo validado em `BEGIN;…ROLLBACK;`. **NÃO testado end-to-end ao vivo** (tabela `conversations` vazia). **Pendências:** DDL `DROP` da coluna `owner_flow`+enum (aprovação); assinar `conversation_created` no webhook; T7/T8 (decisões do dono).
- **2026-06-05 — Claude** — **Correção de ICP e papel do Marco (recorte errado de público).** O texto "qualifica leads de clínicas/estética/bem-estar para o Marco" estava cravado em 4 lugares e era **incorreto**: a Alma (verificado no site almaagenciadigital.com.br) é agência digital **full-service** (conteúdo/social, tráfego pago, tecnologia/IA/automação, social commerce) e atende **qualquer nicho**; **Marco é só o closer** (conduz/fecha a call), a Mariana trabalha para a **Agência Alma**. Corrigido: **prompt vivo do `MARIANA_Agent`** (via REST — ICP reescrito pra "qualquer nicho, qualifique pelo FIT: quer crescer + tem orçamento/estrutura"; serviços ampliados; Marco=closer; exemplos genéricos), **AGENTS.md** (Propósito macro + Missão), **docs/FASE3-PROMPT-MARIANA.md** e **memória** `proposito-visao-macro.md`. **RAG conferido e já estava CERTO** (lista clínicas como 1 de vários setores; denominador = "negócio que recebe/pode receber fluxo de clientes e quer estruturar com método") → a correção alinhou o prompt à base. **Pendente (decisão do dono):** `docs/logica-fluxo-mariana-inbound.md` é legado ("5 perguntas" + `set_fact` + setor de lista fechada) — recomendado marcar DEPRECATED ou deletar.
- **2026-06-05 — Claude** — **Input do agente corrigido + prompt Fase 3 aplicado.** O `Mariana SDR Agent` lia `{{ $('On Agent Call')...message_text }}` mas era alimentado pelo `Prep Agent Input` (nó morto, não consumido) → corrigido pra `{{ $json.message_text }}` (consome o alimentador; data-flow coerente). **Prompt Fase 3 APLICADO** (persona consultiva, perfil pra adaptar/não recitar, sem set_fact, sem "5 perguntas") — ver docs/FASE3-PROMPT-MARIANA.md. Persistido no AGENTS.md (gotchas) o raciocínio obrigatório: rastrear de qual nó vem cada variável de input (`$json` vs `$('Nó')`) e se faz sentido na lógica.
- **2026-06-05 — Claude** — **Verificação do build + correção do typing.** Pesquisada a doc/código: Chatwoot v4.13.0 NÃO propaga `toggle_typing_status` pro WhatsApp Cloud (só interno; issue #13984/PR #14236 aberto) → nó `Typing On` **removido** (era inútil e quebrava a referência da bolha). Loop simplificado: `Loop Bubbles`→`Send Bubble`(`$json.bubble` direto)→`Wait Bubble`(2s)→loop. Verificado via get_node_types: splitInBatches v3 (out0=done/out1=loop), wait v1.1, e auth do Send Bubble (genericCredentialType+httpHeaderAuth chatwoot). **Doc de verificação completa do que foi construído** (nós/params/sintaxe/lógica + o que é testado-live vs pendente) em `docs/VERIFICACAO-BUILD-SESSAO.md`.
- **2026-06-05 — Claude** — **Resposta humanizada (fragmentação, padrão ASX).** Inbound: `Send Reply` single-send substituído por `Has Response?`→`Split Bubbles` (split `\n\n`)→`Loop Bubbles`(splitInBatches)→ por bolha: `Typing On` (Chatwoot toggle_typing_status)→`Wait Bubble` (2s)→`Send Bubble`→ loop; no fim `Persist`. Removidos `Send Reply`/`Send OK?`/`Log Send Failed`; `Persist` agora usa id da 1ª bolha. Anti-entrega-fantasma mantida (Send Bubble sem neverError → 5xx estoura antes do Persist; + message_updated async). **A validar ao vivo:** referência `$('Loop Bubbles').item.json.bubble` e endpoint toggle_typing_status. Prompt do agente (Fase 3) registrado em docs/FASE3-PROMPT-MARIANA.md, NÃO aplicado.
- **2026-06-05 — Claude** — **lead_facts Fase 2 (espelho Chatwoot).** Inbound: `Upsert Profile`→`Load Profile`→`Mirror Profile to Chatwoot` (via Tool_Chatwoot_Sync) escreve o perfil nos custom_attributes da conversa. Criadas as 11 `custom_attribute_definitions` no Chatwoot (model=conversation_attribute) com keys idênticas às do perfil → Marco vê a ficha do lead no painel. **Falta:** testar o mirror ao vivo + Fase 3 (prompt).
- **2026-06-05 — Claude** — **lead_facts refatorado (Fase 1 + remoção do set_fact), provado em prod.** Reenquadrado: `lead_facts` = perfil persistente do lead pra (1) personalizar o agente e (2) enriquecer o lead no Chatwoot pro Marco — não "os 5 campos". **Fase 1:** extrator determinístico no Inbound (ramo paralelo após o agente) — nó nativo `informationExtractor` + modelo Haiku (`claude-haiku-4-5`), 11 chaves canônicas (negocio, objetivo, dor, situacao_atual, faturamento, timeline, decisor, objecoes, nivel_marketing, instagram, cidade) → `Upsert Profile` grava na `lead_facts` com `source_message_id` (proveniência) e só campos preenchidos. Testado ao vivo: extraiu e gravou decisor/timeline/faturamento com proveniência. **set_fact APOSENTADO** (nó+conexão+prompt) — fonte única = extrator; reconciliadas órfãs (setor→negocio, budget removido). **Pendente:** Fase 2 (espelho Chatwoot custom_attributes) e Fase 3 (reescrita do prompt — o diferencial: usar perfil com naturalidade, confirmado vs inferido, nunca anunciar). sessionKey do Chat Memory verificado = `mariana_{conversation_id}` (escopo por conversa, correto — sem vazamento).
- **2026-06-04 — Claude** — **RAG refatorado (push → pull, jeito nativo).** Antes: `Embed Query`→`RAG Retrieve` rodavam em TODA mensagem (push) e injetavam no prompt, com threshold **0.75** que (calibrado via embeddings reais) cortava TUDO — relevante fica 0.5–0.7 → **base de 43 chunks estava morta**. Agora: nó nativo `@n8n/n8n-nodes-langchain.vectorStorePGVector` em modo `retrieve-as-tool` (`rag_knowledge_base`, colunas id/content/embedding/metadata, **top-K 4, sem threshold**) + `embeddingsOpenAi`, ligados ao agente como tool `buscar_conhecimento`. Pipeline do agente enxugado (`Load Lead Facts`→`Prep Agent Input`); injeção de RAG removida do system prompt; agente puxa sob demanda. Callable custom intermediário (hand-rolled) criado e depois **descartado** em favor do nó nativo (doc oficial n8n). **Pendente:** lead_facts (escopo por contato → vazamento entre conversas) e `sessionKey` do Chat Memory.
- **2026-06-04 — Claude** — **TTS ElevenLabs (áudio de saída) REMOVIDO** dos 3 workflows. Inbound: removidos `Load TTS Settings`/`TTS?`/`Generate TTS`/`Post Audio to Chatwoot` → `Send OK?`→`Persist Assistant Message`. Followup: removidos `Is d1 freeform?`/`Gen D1 TTS`/`Post D1 Audio` → `Send Free-Form`→`Mark Follow-Up Sent`. Form: removidos `Gen Welcome TTS`/`Post Welcome Audio` → `Send HSM Boas Vindas`→`Log Form Received`. Transcrição Whisper do áudio do lead (entrada) mantida intacta. Via REST, workflows seguem `active`.
- **2026-06-04 — Claude** — **Ajuste 2 (entrega-fantasma) finalizado.** Inbound `LscWE6oIDXmHEByT`, 4 nós novos + 3ª saída em `Route by Event`. **Parte 1 (síncrono):** `Send Reply` → `Send OK?` (resposta tem `id` real?) → senão `Log Send Failed` (evento `send_failed`) e **não persiste como entregue**. **Parte 2 (assíncrono):** webhook agora assina `message_updated` (feito pelo dono no Chatwoot); `Route by Event[message_updated]` → `Delivery Failed?` (`content_attributes.external_error` presente?) → `Log Delivery Failed` (evento `delivery_failed` com `message_id`+erro). Pega falha de QUALQUER envio (reply, follow-up HSM, agenda). Discriminador de falha confirmado ao vivo: msg 11724/11725 com `content_attributes.external_error`. Aplicado via REST, workflow segue `active`.
- **2026-06-04 — Claude** — **Ajuste 1 (gate por team) finalizado.** `Final Gate Decision` (Inbound `LscWE6oIDXmHEByT`) passou a ler o team REAL do payload `body.conversation.meta.team.id` (provado no fonte do Chatwoot `EventDataPresenter#push_meta` + GET ao vivo), com `current_team_id` do banco como fallback. Efeito: takeover manual (Marco move pra team 7) é pego na próxima mensagem → IA cala; conversa nova (`null`) → claim team 6 + responde; handoff formal coberto pelo Chatwoot Sync + fallback. Aplicado via API REST (1 nó, workflow segue `active`). Descoberta correlata registrada: **`message_updated` NÃO está assinado no webhook** — é o evento que carrega falha de entrega (`content_attributes.external_error`), base do Ajuste 2.
- **2026-06-03 — Claude** — **Verificação ao vivo** (Supabase psql + n8n API). Derrubadas as 3 "dependências de risco": migrations 006/007/008 **aplicadas**, `Tool_Request_Handoff`/`Tool_DB` **active=true**, nós de takeover **removidos**. Achado central: **`conversations`=0 e `events` só com health/heartbeat → fluxo nunca processou conversa real (E2E não provado)**. Reclassificados status de 🟡-suposto para ✅-verificado / 🔴-pendente conforme schema e nós reais. Registradas 5 ressalvas reais (takeover sem label, envio sem validação 2xx, follow-up desligado em settings, `events.severity` ausente, zero tráfego). Sem escrita em prod nesta entrada.
- **2026-06-03 — Claude** — Criação do arquivo (consolidação dos 4 docs, antes da verificação ao vivo).
