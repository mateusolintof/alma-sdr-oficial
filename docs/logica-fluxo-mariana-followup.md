# Lógica funcional — Cadência de Follow-up

> Spec funcional. Detalhes técnicos em `ARCHITECTURE.md` seção 11.

## Quando este fluxo executa

Cron `*/15 * * * *` — `MARIANA_Followup_Scheduler`. Processa todas as rows em `follow_ups` com `status='scheduled' AND due_at <= now()`.

## Cadência

Após qualificação completa SEM agendamento (lead some, deixa pra "depois"):

- **D+1**: 24h após última msg → 1ª tentativa de re-engajamento
- **D+3**: 72h após D+1 (sem resposta)
- **D+7**: 7 dias após D+3 (sem resposta)
- **Mensal**: a cada 30 dias após D+7, até `followup_max_attempts=4` esgotar

Após 4 tentativas sem resposta: `owner_flow='ai_unqualified'`, label `unqualified`, INSERT event. Mariana para de contatar.

Outros tipos de follow_ups além de cadência:
- `pre_call_reminder` — 1h antes da call agendada
- `nps_followup` — 24h após call realizada (se Marco marcar label `pos_call`)

## Cancelamento automático

Follow-up é cancelado (`status='cancelled'`) quando:
- Lead responde no canal (qualquer msg inbound)
- Lead pede opt-out (`do_not_contact=true`)
- Marco assume manualmente (`owner_flow='human_daytime'`)
- Lead agenda call (`owner_flow='agendado'`)
- `ai_enabled_global=false` (paralisa todos)

## Gates por execução

Cada row em `follow_ups` due passa por:

1. **Contato ainda opt-in?** `contacts.do_not_contact == false`
2. **Conversa ainda compatível?** `owner_flow NOT IN ('opt_out', 'ai_unqualified', 'human_daytime', 'handoff_marco', 'agendado')`
3. **Business hours?** Se fora, reagenda pra próximo slot business hours (não envia 3am)
4. **Janela 24h Meta** — calcula `last_inbound_at` da conv:
   - Dentro janela → envia texto livre via Chatwoot API
   - Fora janela → envia HSM correspondente (parâmetro `template_name` em `content_attributes`)
5. **Template aprovado?** Verifica `template_status='APPROVED'` na cache local (refresh a cada 1h via Health Check). Se REJECTED → skip + alerta.

## Conteúdo por tipo

| Tipo | Dentro janela 24h | Fora janela 24h |
|---|---|---|
| `d1` | Texto curto + 1 áudio TTS opcional, persona Mariana | HSM `followup_d1` |
| `d3` | Texto médio com gancho de valor (case rápido) | HSM `followup_d3` |
| `d7` | Texto longo com call-to-action explícito | HSM `followup_d7` |
| `monthly` | Texto curto de manutenção de relacionamento | HSM `followup_mensal` |
| `pre_call_reminder` | Texto curto com `meeting_url` | HSM `lembrete_call` |
| `nps_followup` | Texto curto pedindo nota 0-10 | HSM `nps_pos_call` |

## Edge cases

- **Lead respondeu entre o `due_at` e o tic do cron**: gate "owner_flow != ai_active" não dispara mas msg do lead já chegou — INSERT em follow_ups continua. Para evitar dupla: SELECT FOR UPDATE SKIP LOCKED + verificação `last_inbound_at` < 5 min ⇒ cancel.
- **Template rejeitado pela Meta**: skip esse follow_up + INSERT `events('followup_skipped', {reason: 'template_rejected'})`. Humano resubmete template ou troca a key em `settings.followup_template_keys`.
- **Chatwoot 5xx**: retry com backoff exponencial (3 tentativas). Após esgotar, marca `follow_ups.status='failed'` + INSERT event.
- **Lead trocou de canal entre msg original e follow-up**: o `last_inbound_at` é por conversa. Follow-up usa a conv onde a qualificação aconteceu.
- **Bloqueio Meta por excesso de templates**: monitorar `events('infra_error')` por padrões da Meta API. Se bloquear, alerta imediato.
