# Template HSM — `followup_d1`

- **Nome canônico**: `followup_d1`
- **Categoria Meta**: MARKETING
- **Idioma**: pt_BR
- **Quando dispara**: 24h após qualificação completa SEM agendamento, com `last_inbound_at > 24h` (fora janela 24h).

## Body

```
Oi {{1}}, é a Mariana aqui da Alma.

Ontem a gente conversou um pouco e ficou pendente marcar a conversa com o Marco. Te respondo aqui pra você me dizer se faz sentido seguirmos ou se prefere remarcar pra outro momento.
```

## Variáveis

| Variável Meta | Nome humano | Origem |
|---|---|---|
| `{{1}}` | `nome_lead` | `contacts.name` |

## Notas de design

- Retoma contexto sem ser invasiva
- Oferece opção de remarcar (não força)
- Mantém porta aberta sem desespero
