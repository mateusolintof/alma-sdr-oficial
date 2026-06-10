# Contrato — Máquina de estado (`team_id` = posse = estado = gate)

`conversations.current_team_id` é a **fonte única da verdade** do gate da IA. Um valor, threadando posse + estágio do lead + liga/desliga da IA.

## Os estados (teams Chatwoot — verificados)

| team | nome Chatwoot | IA | entra quando |
|---|---|---|---|
| **6** | `mariana sdr` | **ON** | novo inbound (self-claim); intake de form; cancelamento de call (volta a 6) |
| **7** | `atendimento marco` | OFF | handoff: `qualified` / `escalation_price` / `compliance` / `lead_request` |
| **8** | `acompanhamento` | OFF | call agendada (Calendar) |
| **9** | `desqualificados` | OFF | handoff: `unqualified` |

## Invariantes

1. **Leitura única.** O gate lê **só** `current_team_id` (saída do `Resolve State`). `team_id == 6 ⇒ IA opera; qualquer outro ⇒ IA não toca`. Nunca ler `meta.team.id` do payload no gate.
2. **Reconciliação no message-time.** No upsert da conversa, o `Resolve State` grava `current_team_id = COALESCE(team_id_payload, current_team_id, 6)`. Assim o DB reflete a posse atual do Chatwoot (inclusive move manual) **antes** de o gate ler. O payload é insumo da escrita, não fonte do gate.
3. **Sync contínuo.** A rota `conversation_updated` grava `current_team_id = team_id_payload` (idempotente, só quando muda). Mantém o DB verdadeiro mesmo **sem** mensagem nova — necessário para o follow-up scheduler e para a IA recuar no instante em que o humano assume no Chatwoot.
4. **Todo escritor espelha no Chatwoot.** Toda transição (claim, schedule, handoff, cancel) faz `UPDATE conversations.current_team_id` **e** espelha o team no Chatwoot via `Tool_Chatwoot_Sync`. DB e Chatwoot não divergem por design — "não importa quem mudou".
5. **Gate do proativo.** O follow-up scheduler só envia se `current_team_id = 6`.

## Mapa outcome → team (handoff)

| outcome | team | leads.status |
|---|---|---|
| `qualified` | 7 | `qualified` |
| `escalation_price` | 7 | (mantém) |
| `compliance` | 7 | (mantém) |
| `lead_request` | 7 | (mantém) |
| `unqualified` | 9 | `unqualified` |
| (agendou call) | 8 | `qualified` |

## Eventos canônicos (`events.event_type`)

`inbound_blocked` · `duplicate_webhook_skipped` · `silent_error_fallback` · `handoff_complete` · `disqualified` · `appointment_scheduled` · `followup_seeded` · `followup_sent` · `followup_failed` · `enrichment_started` · `enrichment_skipped` · `enrichment_error` · `infra_error` · `health_check`. Lista viva — manter enxuta e sem tipos órfãos.

> **Event-write FK-safe:** `events.conversation_id` e `events.contact_id` têm FK → resolver via subquery `(SELECT id FROM conversations/contacts WHERE id = NULLIF(btrim($n),'')::uuid)` (id stale → NULL, não aborta). `agent_failed_or_empty` é **payload-reason** do `silent_error_fallback`, não event_type. `appointment_cancelled`/`appointment_rescheduled` ainda **não** são emitidos (D-7, ver PONTOS).
