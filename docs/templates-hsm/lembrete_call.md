# Template HSM — `lembrete_call`

- **Nome canônico**: `lembrete_call`
- **Categoria Meta**: UTILITY (lembrete)
- **Idioma**: pt_BR
- **Quando dispara**: 1h antes do `scheduled_at` do agendamento (via `follow_ups.tipo='pre_call_reminder'`), SE fora janela 24h.

## Body

```
Oi {{1}}, lembrete da sua call com o Marco daqui a pouco.

Horário: {{2}}
Link: {{3}}

Se precisar remarcar, me avisa agora.
```

## Variáveis

| Variável Meta | Nome humano | Origem |
|---|---|---|
| `{{1}}` | `nome_lead` | `contacts.name` |
| `{{2}}` | `hora_call` | `agendamentos.scheduled_at` formatado (ex: "10h00") |
| `{{3}}` | `meeting_url` | `agendamentos.meeting_url` |

## Notas de design

- UTILITY = aprovação rápida
- Lembrete claro com call-to-action (link)
- Convida remarcação se necessário (reduz no-show)
- 3 variáveis — mínimo necessário
