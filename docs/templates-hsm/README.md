# Templates HSM Meta — Texto canônico

> Os 6 templates HSM (Highly Structured Messages) aprovados pela Meta. **Necessários** para envio fora da janela 24h via WhatsApp Cloud API.

## Lista

| Nome canônico | Categoria Meta | Quando usar |
|---|---|---|
| `boas_vindas_inbound` | MARKETING | Form externo: 1ª msg proativa pra lead que preencheu form |
| `followup_d1` | MARKETING | Cadência D+1 após qualificação sem agendamento |
| `followup_d3` | MARKETING | Cadência D+3 |
| `followup_d7` | MARKETING | Cadência D+7 (última formal) |
| `followup_mensal` | MARKETING | Manutenção mensal pós-D+7 (até `followup_max_attempts`) |
| `confirmacao_agendamento` | UTILITY | Confirmação imediata após agendar call |
| `lembrete_call` | UTILITY | 1h antes da call agendada |

(7 templates totais — boas-vindas + 4 cadência + 2 utility.)

## Processo de submissão

1. Marco lê e valida cada `*.md` em `docs/templates-hsm/`
2. Agente atualiza os JSONs em `meta-whatsapp/templates/` se houver mudança no texto
3. `bash scripts/submit-meta-templates.sh` submete via Meta Graph API
4. Aguardar review Meta (24-48h típico)
5. Confirmar APPROVED em Business Manager → produção pode usar

## Categoria Meta

- **MARKETING**: promocional. Risco maior de rejeição por marketing-like content.
- **UTILITY**: transacional/transparente (confirmação, lembrete). Aprovação mais rápida.
- **AUTHENTICATION**: códigos OTP. Não usado aqui.

## Variáveis

Variáveis no body são `{{1}}`, `{{2}}`, ... no formato Meta. Substituídas em runtime via `template_params.processed_params.body` no POST Chatwoot.

Nomes humanos (referência abaixo):
- `{nome_lead}` → `{{1}}`
- `{data_call}` → `{{2}}`
- `{hora_call}` → `{{3}}`
- `{meeting_url}` → `{{4}}`

## Restrições de tom

- **Não prometer resultado** ("vou te dobrar o faturamento")
- **Não usar gatilhos de urgência forçada** ("AGORA OU NUNCA!")
- **Não usar caps lock** em palavras inteiras
- **Não usar mais de 1 emoji** por template
- Tom Mariana: profissional consultivo, direto, humano
