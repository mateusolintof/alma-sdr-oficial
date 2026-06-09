# Contrato — Normalização de Evento (Inbound)

**Regra de ouro (padrão n8n):** o payload cru do Chatwoot é parseado em **UM único nó** (`Normalize Event`), logo após o Webhook e **antes de qualquer rota**. Nenhum outro nó lê `body.*` cru — todos leem o **envelope canônico**.

## Por que (fato verificado em produção, 2026-06-08)

O mesmo valor lógico vive em paths diferentes conforme o evento:

| valor | `message_created` / `message_updated` | `conversation_updated` |
|---|---|---|
| id da conversa (Chatwoot) | `body.conversation.id` | `body.id` |
| team atual | `body.conversation.meta.team.id` | `body.meta.team.id` |
| status | `body.conversation.status` | `body.status` |
| contato | `body.sender` | `body.meta.sender` |

Por isso roteamento antes de normalizar é o que gera "cada rota lê o payload de um jeito".

## Subscrição mínima do webhook Chatwoot

Apenas: **`message_created`** (o trabalho) + **`conversation_updated`** (sync de team).
Removidos (eram a tempestade de execuções): `conversation_typing_on` (cada tecla), `message_updated` (cada recibo de entrega sent→delivered→read), `conversation_created` (redundante — o Resolve State faz upsert no 1º message_created).

## Envelope canônico (saída de `Normalize Event`)

```js
{
  event_type,               // body.event
  chatwoot_conversation_id, // String(body.conversation?.id ?? body.id)
  chatwoot_contact_id,      // String(body.sender?.id ?? body.meta?.sender?.id ?? '')
  chatwoot_message_id,      // String(body.id) em eventos de mensagem; '' em conversation_*
  contact_phone,            // body.sender?.phone_number ?? body.meta?.sender?.phone_number ?? ''
  contact_name,             // body.sender?.name ?? body.meta?.sender?.name ?? ''
  channel,                  // conv.channel inclui 'instagram' ? 'instagram' : 'whatsapp'
  inbox_id,                 // body.conversation?.inbox_id ?? body.inbox_id
  message_text,             // body.content cru ('' se mídia). `Finalize Text` resolve: content || transcript || media_note
  media_note,               // nota textual quando o lead manda mídia (imagem/doc/vídeo/áudio-não-transcrito)
  message_type,             // body.message_type
  team_id_payload,          // Number(body.conversation?.meta?.team?.id ?? body.meta?.team?.id) | null
  body                      // payload Chatwoot cru. Exposto SÓ p/ (a) auditoria e (b) mídia (`Is Audio?`/`Download Audio` lêem `body.attachments`). NENHUM nó de NEGÓCIO lê `body.*` — usa os campos normalizados acima.
}
```

## Descartes feitos no próprio `Normalize Event` (`return []`)

- `account_id != 1` (sanity).
- `is_self_echo` (mensagem de saída da própria Mariana voltando como `message_created/outgoing`).

Rota depois disso é em `envelope.event_type`, **nunca** em `body.event` cru.
