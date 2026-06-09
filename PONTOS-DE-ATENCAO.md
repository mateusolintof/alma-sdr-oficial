# MARIANA — Pontos de Atenção (fluxo vivo × lógica)

> Onde o fluxo no n8n **diverge** da lógica de `Logica-fluxo.md`. **A lógica é a correta; o fluxo é que está errado e deve ser corrigido.** Não apague um item porque "o fluxo não tem" — o fluxo não ter é justamente o gap a fechar.
>
> Cada item: **lógica violada · por que importa · estado atual (verificado) · status.**

---

## Abertos

*(Nenhum ponto aberto no momento.)*

---

## Resolvidos

### [2026-06-09] `set_label_and_attr` reatribuía team/agente numa chamada "só label" (P0-1)

- **Lógica violada:** a tool `set_label_and_attr` era declarada "opcional, só marca a conversa, nunca afeta a lógica" — mas passava `team_id:0`/`assignee_user_id:0` fixos e o gate `Has Assignment?` do `Tool_Chatwoot_Sync` usava `string/notEmpty` (que `0`→`"0"` passa), disparando `POST /assignments` com `team_id:0` e `assignee_id:2`. Feria "posse = team" (`maquina-de-estado.md`).
- **Como foi resolvido:** removida a tool `set_label_and_attr` do Agent (`720ctWGuuJg3EyRx`) — labels úteis já saem determinísticas do handoff (`handoff_done`/outcome) e do calendar (`agendado`). Gate `Has Assignment?` em `vue9B9uKlP4pmFvO` trocado para numérico `team_id > 0`. Verificado por subagente cego (V-A, 4/4 PASS). Pendência de contrato do Sync (Validate Input + `{ok:false}`) tratada no Cluster C. Ver `docs/PLANO-AUDITORIA-AGENT.md`.

### [2026-06-09] Posse não é sincronizada quando muda fora da conversa

- **Lógica violada:** a posse (team) precisa ser respeitada sempre que muda — inclusive **sem** o lead mandar mensagem (o Marco assume a conversa, ou aplica uma label). Ver `Logica-fluxo.md` → "Sincronizar a posse".
- **Por que importava:** quem decide agir **lendo o estado por conta própria** (nutrição, abordagem proativa) ficava **cego** à mudança que o lead não disparou → agia sobre lead que o humano já assumiu.
- **Como foi resolvido:** o Inbound v2 (`w6WRHPOamLdayxaY`) trata `conversation_updated` numa rota própria → nó `Sync Team` grava `conversations.current_team_id` (idempotente). Além disso o gate passou a ler a posse do **DB** (reconciliada de `team_id_payload` no `Resolve State`), não mais do payload — então move manual do Marco entra na hora e a nutrição enxerga. Subscrição do webhook Chatwoot reduzida a `message_created` + `conversation_updated`. Cutover 2026-06-09.

---

*(Novo ponto = nova seção em "Abertos", no mesmo formato. Quando corrigido: mover pra "Resolvidos" com a data.)*
