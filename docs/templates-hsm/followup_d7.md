# Template HSM — `followup_d7`

- **Nome canônico**: `followup_d7`
- **Categoria Meta**: MARKETING
- **Idioma**: pt_BR
- **Quando dispara**: 7 dias após `followup_d3` sem resposta. Última tentativa formal antes da cadência mensal.

## Body

```
Oi {{1}}, é a Mariana de novo.

Última vez que volto a te procurar pelo assunto antes de dar um espaço. Se quiser que a gente retome lá pra frente é só me dizer. Caso prefira não receber mais nenhum contato, também é só me avisar que eu encerro por aqui.
```

## Variáveis

| Variável Meta | Nome humano | Origem |
|---|---|---|
| `{{1}}` | `nome_lead` | `contacts.name` |

## Notas de design

- Declara explicitamente que é a última tentativa formal
- Oferece opt-out explícito (educado, respeitoso)
- Define expectativa clara (sem voltar incomodando)
- Mantém porta aberta para retomada futura
