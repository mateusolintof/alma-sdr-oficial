# Contrato — Callables (sub-workflows / tools do Agent)

Todo callable tem a **mesma forma**. Sem exceção, sem "esse foi escrito de outro jeito".

## A forma

1. **Trigger:** `executeWorkflowTrigger` com `workflowInputs` **nomeados** (campos declarados). Sem passthrough/json mode.
2. **Leitura de input — um único estilo:** `$('<Trigger>').first().json.<campo>`. Proibido misturar com `const t = $(...)` local num callable e inline noutro, ou `$json` ambíguo. (Se houver normalização de input, é um nó `Prep`/`Validate` logo após o trigger, e os demais leem desse nó — também por nome.)
3. **Postgres:** `queryReplacement` **sempre** em array: `={{ [a, b, c] }}` → `$1,$2,$3`. Nunca inline (vírgula em texto livre/JSON quebra o bind).
4. **Identidade:** recebe uuid; resolve chatwoot id 1x na fronteira (ver [identidade.md](identidade.md)).
5. **Saída:** nó `Set` final retornando objeto **nomeado**: `{ ok: true, ... }` no sucesso, `{ ok: false, error: '<motivo>' }` na falha de negócio.
6. **Erro:** `errorWorkflow = MARIANA_Error_Logger` em todos. Supressão (`neverError` / `continueRegularOutput`) só onde a falha **não** deve abortar o negócio, e sempre explícita.
7. **Eventos:** toda transição de estado relevante grava em `events(event_type, conversation_id, payload jsonb)` (taxonomia em [maquina-de-estado.md](maquina-de-estado.md)).

## Writer único do Chatwoot

**`Tool_Chatwoot_Sync` é o ÚNICO nó que escreve team / label / assignee / nota privada no Chatwoot.** Inbound, handoff, calendar e qualquer outro **delegam a ele** (via `executeWorkflow`), passando o que querem aplicar. Nada de chamadas `/assignments` ou `/labels` bespoke espalhadas.

## Eixos unificados (auditoria 2026-06-10)

Leitura de input · modelo de id · estilo de `queryReplacement` · supressão de erro · logging de evento · shape de saída · quem fala com o Chatwoot. Antes divergiam (cada callable numa convenção); **a auditoria A–H unificou os callables nestes eixos** (Validate Input pós-trigger · saída `{ok:false,error}` · `queryReplacement` array · event-writes FK-safe). A definição de pronto exige todos idênticos — manter assim ao montar/editar.
