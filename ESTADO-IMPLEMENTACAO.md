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
- **2026-06-03 — Claude** — **Verificação ao vivo** (Supabase psql + n8n API). Derrubadas as 3 "dependências de risco": migrations 006/007/008 **aplicadas**, `Tool_Request_Handoff`/`Tool_DB` **active=true**, nós de takeover **removidos**. Achado central: **`conversations`=0 e `events` só com health/heartbeat → fluxo nunca processou conversa real (E2E não provado)**. Reclassificados status de 🟡-suposto para ✅-verificado / 🔴-pendente conforme schema e nós reais. Registradas 5 ressalvas reais (takeover sem label, envio sem validação 2xx, follow-up desligado em settings, `events.severity` ausente, zero tráfego). Sem escrita em prod nesta entrada.
- **2026-06-03 — Claude** — Criação do arquivo (consolidação dos 4 docs, antes da verificação ao vivo).
