# Template HSM — `boas_vindas_inbound`

- **Nome canônico**: `boas_vindas_inbound`
- **Categoria Meta**: MARKETING
- **Idioma**: pt_BR
- **Quando dispara**: form externo recebido em `MARIANA_Inbound_Form`. Primeira msg proativa pro lead após submission.

## Body

```
Oi {{1}}, aqui é a Mariana da Agência Alma.

Recebi sua mensagem pelo nosso site e queria entender melhor o que você precisa pra te ajudar do jeito certo. Te respondo aqui mesmo no WhatsApp ou prefere de outro jeito?
```

## Variáveis

| Variável Meta | Nome humano | Origem |
|---|---|---|
| `{{1}}` | `nome_lead` | `contacts.name` (campo "nome" do form) |

## Notas de design

- Tom profissional, direto, sem promessa de resultado
- Identifica como "Mariana da Agência Alma" — persona humana
- Convida resposta (não é monólogo)
- Sem urgência forçada
