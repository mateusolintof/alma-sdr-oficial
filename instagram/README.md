# instagram/

Configuração da integração Instagram DM. **NÃO recebe webhook direto no n8n.** Chatwoot recebe Instagram via Meta Graph nativamente (inbox tipo Instagram).

## Pré-requisitos humanos

- Conta Instagram Business (não Personal)
- Page Facebook conectada à conta Instagram (requisito Meta)
- App Meta com Instagram Graph API habilitada
- Token de acesso com permissões `instagram_basic`, `instagram_manage_messages`, `pages_messaging`

## Configurar inbox Chatwoot

1. UI Chatwoot → Settings → Inboxes → Create new
2. Channel: Instagram
3. Conectar Page Facebook (que está linkada ao Instagram)
4. Token Meta gerado é armazenado pelo Chatwoot
5. Validar: enviar DM teste do celular → aparece no Chatwoot

## Limitações vs WhatsApp

- Sem áudios TTS no Instagram (DMs não suportam voice msg via API confiável)
- Sem janela 24h estrita (mas seguir guidelines Meta para evitar bloqueio)
- Stories reaction reply: tratada como DM normal pelo Chatwoot
- Direct from Story: appearance no Chatwoot, mas contexto da story original perdido

## Comportamento Mariana

Mesmo fluxo de qualificação do WhatsApp, mas:
- Sem áudios TTS
- Mensagens mais curtas (Instagram UX)
- Sem HSMs (janela 24h Meta não se aplica)
- Cross-canal: se mesmo `contact_id` aparece no WhatsApp também, compartilha `conversation_summaries` e `lead_facts`
