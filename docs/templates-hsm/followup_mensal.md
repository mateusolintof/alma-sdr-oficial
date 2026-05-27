# Template HSM — `followup_mensal`

- **Nome canônico**: `followup_mensal`
- **Categoria Meta**: MARKETING
- **Idioma**: pt_BR
- **Quando dispara**: a cada 30 dias após `followup_d7`. Limite `followup_max_attempts=4` no total (D+1, D+3, D+7, e 1 mensal).

## Body

```
Oi {{1}}, faz um tempo que a gente não fala.

Passei aqui só pra deixar o canal aberto. Se mudou alguma coisa no seu cenário e quiser retomar a conversa com o Marco, é só responder. Sem compromisso.
```

## Variáveis

| Variável Meta | Nome humano | Origem |
|---|---|---|
| `{{1}}` | `nome_lead` | `contacts.name` |

## Notas de design

- Reconhece passagem de tempo ("faz um tempo")
- "Sem compromisso" — explicita baixa fricção
- Tom de manutenção de relacionamento, não venda
- Após esta tentativa: lead vai pra `ai_unqualified`
