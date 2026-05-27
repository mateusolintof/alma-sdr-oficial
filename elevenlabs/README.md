# elevenlabs/

Configuração TTS (Text-to-Speech) para áudios da Mariana no WhatsApp.

## Pré-requisitos humanos

- Conta ElevenLabs (plano Starter $5/mês mínimo recomendado)
- Voz clonada ou voz pré-existente selecionada
- `voice_id` em mãos

## Credencial n8n

Nome canônico: `mariana_elevenlabs`
Tipo: `httpHeaderAuth`
Header: `xi-api-key`
Valor: API key da ElevenLabs (obter em elevenlabs.io → Profile → API Keys)

## Configuração em settings

```sql
UPDATE settings SET value = 'true'::jsonb WHERE key = 'enable_tts';
UPDATE settings SET value = '"voice_id_aqui"'::jsonb WHERE key = 'elevenlabs_voice_id';
UPDATE settings SET value = '"eleven_multilingual_v2"'::jsonb WHERE key = 'elevenlabs_model_id';
UPDATE settings SET value = '40'::jsonb WHERE key = 'tts_min_chars';
UPDATE settings SET value = '350'::jsonb WHERE key = 'tts_max_chars';
```

## Kill switch

Setting `enable_tts=false` desliga áudios completamente. Mariana volta a mandar apenas texto.

## Quando dispara TTS

`MARIANA_Inbound_Chatwoot` decide enviar áudio quando:
- Canal é WhatsApp (não Instagram)
- `settings.enable_tts == true`
- Texto da resposta tem entre `tts_min_chars` e `tts_max_chars`
- Momento da conversa é "alto valor humano" (boas-vindas, agendamento confirmado, follow-up D+1)

Texto da resposta também é enviado como texto (paralelo) para acessibilidade.

## Latência

TTS via ElevenLabs leva 5-15s para textos de 100-300 chars. UX recomendada:
1. Enviar texto primeiro (rápido)
2. Em paralelo, gerar áudio
3. Enviar áudio quando pronto (chega segundos depois)

## Voz clonada

Marco pode clonar uma voz feminina natural via ElevenLabs Voice Lab (instant clone ou professional clone). Selecionar tom consultivo, ritmo médio, sem emoção artificial.

## Custos

Plano Starter inclui 30k caracteres/mês. ~200 áudios médios/mês. Acima disso, paga por overuse ou upgrade pra Creator ($22/mês, 100k chars).

Monitorar `events('infra_warn', {'category': 'tts_quota'})` no Health Check.
