# Template HSM — `followup_d3`

- **Nome canônico**: `followup_d3`
- **Categoria Meta**: MARKETING
- **Idioma**: pt_BR
- **Quando dispara**: 3 dias após `followup_d1` sem resposta.

## Body

```
Oi {{1}}, voltei aqui rapidinho.

Sei que o dia a dia corre, mas queria entender se o que conversamos ainda faz sentido pro seu momento. Se for melhor remarcar pra próxima semana, sem problema, é só me avisar.
```

## Variáveis

| Variável Meta | Nome humano | Origem |
|---|---|---|
| `{{1}}` | `nome_lead` | `contacts.name` |

## Notas de design

- Aceita "agenda corrida" como possibilidade
- Não pressiona — mostra paciência
- Sem call-to-action explícito (apenas convida diálogo)
