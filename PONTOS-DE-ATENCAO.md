# MARIANA — Pontos de Atenção (fluxo vivo × lógica)

> Onde o fluxo no n8n **diverge** da lógica de `Logica-fluxo.md`. **A lógica é a correta; o fluxo é que está errado e deve ser corrigido.** Não apague um item porque "o fluxo não tem" — o fluxo não ter é justamente o gap a fechar.
>
> Cada item: **lógica violada · por que importa · estado atual (verificado) · status.**

---

## Abertos

*(Nenhum ponto aberto no momento.)*

---

## Resolvidos

### [2026-06-09] Posse não é sincronizada quando muda fora da conversa

- **Lógica violada:** a posse (team) precisa ser respeitada sempre que muda — inclusive **sem** o lead mandar mensagem (o Marco assume a conversa, ou aplica uma label). Ver `Logica-fluxo.md` → "Sincronizar a posse".
- **Por que importava:** quem decide agir **lendo o estado por conta própria** (nutrição, abordagem proativa) ficava **cego** à mudança que o lead não disparou → agia sobre lead que o humano já assumiu.
- **Como foi resolvido:** o Inbound v2 (`w6WRHPOamLdayxaY`) trata `conversation_updated` numa rota própria → nó `Sync Team` grava `conversations.current_team_id` (idempotente). Além disso o gate passou a ler a posse do **DB** (reconciliada de `team_id_payload` no `Resolve State`), não mais do payload — então move manual do Marco entra na hora e a nutrição enxerga. Subscrição do webhook Chatwoot reduzida a `message_created` + `conversation_updated`. Cutover 2026-06-09.

---

*(Novo ponto = nova seção em "Abertos", no mesmo formato. Quando corrigido: mover pra "Resolvidos" com a data.)*
