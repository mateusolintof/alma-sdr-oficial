# google-calendar/

Configuração da integração Google Calendar para `MARIANA_Calendar_Booker`.

## Pré-requisitos humanos

- Conta Google do Marco com Google Calendar ativo
- Projeto Google Cloud com Calendar API habilitada
- OAuth Client ID + Client Secret criados no Google Cloud Console
- Marco autoriza o app via OAuth 2.0 flow → n8n armazena refresh token

## Credencial n8n

Nome canônico: `mariana_google_calendar`
Tipo: `googleCalendarOAuth2Api`

Configurar via UI n8n:
1. Credentials → Create New → Google Calendar OAuth2 API
2. Nome: `mariana_google_calendar`
3. Client ID + Client Secret do Google Cloud
4. "Connect my account" → Marco aprova no popup
5. Salvar

## Calendar ID

`settings.google_calendar_id` (default: `'primary'`) — calendar do Marco onde as calls são agendadas. Se Marco tiver calendar separado para "calls Alma", trocar pra esse ID.

## Permissões necessárias

OAuth scopes:
- `https://www.googleapis.com/auth/calendar.events` — criar/editar eventos
- `https://www.googleapis.com/auth/calendar.freebusy` — consultar FreeBusy

## Renovação

Refresh token Google pode revogar se:
- Marco trocar senha Google
- Marco desautorizar o app em myaccount.google.com/permissions
- Inatividade prolongada (>6 meses)

Sinal: Calendar API retorna 401. Procedimento de renovação em `docs/RUNBOOK.md`.
