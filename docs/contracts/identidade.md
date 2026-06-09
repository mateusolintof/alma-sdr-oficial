# Contrato — Identidade (IDs)

Duas moedas, fronteira clara. Confundir as duas é a causa-raiz de metade da bagunça atual.

## As moedas

- **Interna (n8n ↔ Supabase):** `conversations.id` (uuid), `contacts.id` (uuid), `leads.id` (uuid). É o que circula entre nós e entre callers e callables.
- **Externa (fronteira Chatwoot):** `chatwoot_conversation_id` (text), `chatwoot_contact_id` (text). Só aparece dentro de chamadas HTTP ao Chatwoot.
- **Chave humana:** `phone` (text, dígitos, unique em `contacts`). Correlação cross-sistema usa phone.

## Regras

1. **Callers passam uuid.** As tools do Agent e qualquer caller passam `conversation_id` (uuid) / `contact_id` (uuid) para os callables — **nunca** o chatwoot id.
2. **Resolução 1x na fronteira.** O mapeamento `uuid → chatwoot_conversation_id` (ou `contact_id → chatwoot_contact_id`) acontece **uma única vez**, dentro do callable que vai falar com o Chatwoot (um `SELECT` na borda). Nunca espalhado pelo caller, nunca repetido.
3. **Sem mistura de tipos.** Nunca comparar uuid com text; nunca interpolar uuid numa URL do Chatwoot; nunca passar chatwoot id onde se espera uuid.

## Tabela de referência

| contexto | id usado |
|---|---|
| Tool do Agent → callable | `conversation_id` (uuid), `contact_id` (uuid) |
| Callable → Supabase | uuid |
| Callable → Chatwoot (mensagem / label / team / nota) | `chatwoot_conversation_id` (resolvido 1x) |
| Callable → Chatwoot (custom attrs do contato) | `chatwoot_contact_id` (resolvido 1x) |
| Webhook inbound | normaliza para ambos no envelope; persiste o mapa em `conversations` |

## Anti-exemplo (o que existe hoje e deve sumir)

- Uma tool recebe `chatwoot_conversation_id`, outra recebe `conversation_id` para a mesma finalidade.
- Um callable recebe o chatwoot id por parâmetro; outro faz `SELECT chatwoot_conversation_id`. → padronizar para **sempre receber uuid + resolver 1x dentro**.
