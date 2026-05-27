# Template HSM — `confirmacao_agendamento`

- **Nome canônico**: `confirmacao_agendamento`
- **Categoria Meta**: UTILITY (transacional — confirmação de evento)
- **Idioma**: pt_BR
- **Quando dispara**: imediatamente após `MARIANA_Calendar_Booker` criar evento, SE estiver fora janela 24h.

## Body

```
{{1}}, conversa marcada com o Marco.

Data: {{2}}
Horário: {{3}}
Link da call: {{4}}

Qualquer imprevisto antes da hora é só me chamar aqui.
```

## Variáveis

| Variável Meta | Nome humano | Origem |
|---|---|---|
| `{{1}}` | `nome_lead` | `contacts.name` |
| `{{2}}` | `data_call` | `agendamentos.scheduled_at` formatado (ex: "qui, 28/05") |
| `{{3}}` | `hora_call` | `agendamentos.scheduled_at` formatado (ex: "10h00") |
| `{{4}}` | `meeting_url` | `agendamentos.meeting_url` (Google Meet) |

## Notas de design

- UTILITY = aprovação rápida na Meta (transacional, baixo risco spam)
- 4 variáveis — formato simples
- Pessoal mas eficiente
