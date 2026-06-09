# Contratos — a régua do fluxo Mariana

Estes documentos são a **fonte da verdade das regras** (o "como"). O **n8n ao vivo** é a fonte da verdade do **estado atual** (o "o quê"). Uma sessão nova lê estes contratos ANTES de mexer em qualquer nó, e não diverge.

Regra: se um workflow ao vivo contradiz um contrato, ou o workflow está errado (corrigir) ou o contrato mudou de propósito (atualizar o contrato no mesmo PR). Nunca deixar divergir em silêncio.

| Contrato | Cobre |
|---|---|
| [normalizacao.md](normalizacao.md) | Webhook Chatwoot → envelope canônico (1 nó parseia payload cru) |
| [identidade.md](identidade.md) | uuid interno vs chatwoot id na fronteira; phone como chave humana |
| [callables.md](callables.md) | Forma única de todo sub-workflow/tool (input, postgres, saída, erro, eventos) |
| [maquina-de-estado.md](maquina-de-estado.md) | `current_team_id` = posse = estado = gate; transições; sync |

Princípio macro: **o FLUXO é a máquina** (normaliza, resolve estado, gateia, transfere, registra). **Mariana** é só o nó Agent que conversa. Qualidade > simplicidade > tudo.
