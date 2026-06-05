# Verificação do que foi construído (sessão 2026-06-04/05)

> Objetivo: para CADA coisa construída — qual nó, versão, parâmetros, sintaxe, e **se está correto** (verificado contra a doc/node-types do n8n, contra a doc do Chatwoot, ou por teste ao vivo). Honesto sobre o que **ainda não foi provado**.
> Método de verificação: `get_node_types` (definições reais do n8n), testes ao vivo (execuções no n8n + estado no Supabase), doc do Chatwoot, código-fonte do Chatwoot.

## Legenda de verificação
- ✅ **TESTADO live** — rodou em produção e confirmei o resultado.
- 🔎 **VERIFICADO via node-types/doc** — params/sintaxe conferidos contra a definição real, mas ainda não rodou live.
- ⏳ **PENDENTE de teste live** — montado, sintaxe verificada, mas comportamento real não observado.

---

## 1. Gate por team (Inbound · `Final Gate Decision`, Code)
- **Lógica:** lê o team REAL do payload `body.conversation.meta.team.id` (primário) + `current_team_id` do banco (fallback). 6→passa, 7/8→`team_not_mariana`, null→claim 6.
- **Verificação:** ✅ TESTADO live (exec 1597) — payload trouxe `meta.team:{id:6}`, `teamId=6`, passou. Fonte do campo confirmada no código `EventDataPresenter#push_meta`.

## 2. Entrega-fantasma assíncrona (Inbound)
- **Nós:** `Route by Event` (+3ª saída `message_updated`) → `Delivery Failed?` (IF) → `Log Delivery Failed` (Postgres, evento `delivery_failed`).
- **Sintaxe/lógica:** IF testa `body.content_attributes.external_error` notEmpty — campo confirmado REAL na msg falha 11724 (`"Template not found..."`). webhook `message_updated` assinado pelo dono.
- **Verificação:** 🔎 VERIFICADO (campo e evento reais); ⏳ o disparo do `delivery_failed` ainda não observado.

## 3. RAG-as-tool (Agent)
- **Nós:** `@n8n/n8n-nodes-langchain.vectorStorePGVector` v1.3 (mode `retrieve-as-tool`) + `@n8n/n8n-nodes-langchain.embeddingsOpenAi` v1.2.
- **Params (conferidos via get_node_types):** `tableName=rag_knowledge_base`; `topK=4` (SEM threshold — corrige o bug do 0.75 que matava a base); `options.columnNames.values = {idColumnName:id, vectorColumnName:embedding, contentColumnName:content, metadataColumnName:metadata}` — bate com o schema REAL da tabela (id/content/embedding/metadata confirmados).
- **Conexões:** `Embeddings OpenAI` —(ai_embedding)→ `buscar_conhecimento` —(ai_tool)→ `Mariana SDR Agent`. Padrão idiomático confirmado na doc oficial (retrieve-as-tool plugado em `subnodes.tools`).
- **Verificação:** 🔎 VERIFICADO (params + schema + padrão). ⏳ Agente chamando a tool numa conversa real: NÃO observado. (Núcleo embed+busca testado por fora: retorna trecho relevante.)

## 4. lead_facts — extrator determinístico (Inbound, ramo paralelo pós-agente)
- **Nós:** `@n8n/n8n-nodes-langchain.informationExtractor` v1.2 + `@n8n/n8n-nodes-langchain.lmChatAnthropic` v1.5 (`claude-haiku-4-5`).
- **Params:** `schemaType=fromAttributes`, 11 atributos (negocio, objetivo, dor, situacao_atual, faturamento, timeline, decisor, objecoes, nivel_marketing, instagram, cidade). Saída do nó vem em **`$json.output.<chave>`** (corrigido após 1º erro).
- **Verificação:** ✅ TESTADO live — Haiku aceito, extraiu negocio/objetivo/decisor/instagram/cidade/faturamento/timeline corretamente.

## 5. Upsert Profile (Inbound, Postgres)
- **SQL:** `INSERT ... SELECT ... FROM jsonb_each_text($2::jsonb) ... WHERE value não-vazio ... ON CONFLICT (contact_id,key) DO UPDATE`. Grava `confidence=0.9` + `source_message_id` (proveniência).
- **Sintaxe:** `queryReplacement` em **forma array** `={{ [contact_id, JSON.stringify({...output...}), message_id] }}` (regra do projeto p/ não estourar bind). Bug inicial (mustache aninhado + `$json` vs `$json.output`) **corrigido**.
- **Verificação:** ✅ TESTADO live — gravou decisor/timeline/faturamento com proveniência (`source_message_id` ✓).

## 6. set_fact aposentado (Agent)
- Nó + conexão `ai_tool` + linha do prompt removidos. **Fonte única** da `lead_facts` = extrator. Órfãs reconciliadas (setor→negocio, budget removido).
- **Verificação:** ✅ TESTADO live (confirmado que `set_fact` não escreve mais; perfil canônico limpo).

## 7. Espelho no Chatwoot (Inbound)
- **Nós:** `Load Profile` (Postgres, `jsonb_object_agg(key,value)`) → `Mirror Profile to Chatwoot` (`executeWorkflow` → `Tool_Chatwoot_Sync` `IEwWtUlgZb98zZnQ`, passa `conversation_id` + `custom_attributes`).
- **Config Chatwoot:** criadas 11 `custom_attribute_definitions` (model `conversation_attribute`) com keys idênticas às do perfil → Marco vê a ficha.
- **Verificação:** 🔎 VERIFICADO (reusa callable existente e provado; definições criadas, keys batem). ⏳ Escrita real dos custom_attributes na conversa: NÃO observada.

## 8. Resposta humanizada / fragmentação (Inbound)
- **Nós:** `Split Bubbles` (Code, `response_text.split(/\n\n+/)`) → `Loop Bubbles` (`splitInBatches` v3) → `Send Bubble` (httpRequest, `$json.bubble`) → `Wait Bubble` (`wait` v1.1, 2s) → volta ao loop; saída "done" → `Persist`.
- **Verificação de nós/sintaxe (get_node_types):** `splitInBatches` v3 → saída 0 = **done**, saída 1 = **loop** (fiação confere); `wait` v1.1 `amount=2 unit=seconds` (passa o item adiante). `Send Bubble` pega a bolha **direto do loop** via `$json.bubble` (sem nó intermediário quebrando a referência).
- **`Typing On` REMOVIDO:** confirmado na doc/código que no Chatwoot **v4.13.0** o `toggle_typing_status` em inbox WhatsApp Cloud **só transmite internamente (dashboard/widget), NÃO chega no WhatsApp do lead** — propagação é feature request aberto (issue #13984 / PR #14236, não mergeado). Logo o typing era inútil e ainda quebrava a referência da bolha.
- **Anti-entrega-fantasma:** `Send Bubble` sem `neverError` → 5xx estoura antes do `Persist` (sem fantasma); + `message_updated` pega falha assíncrona.
- **Verificação:** 🔎 VERIFICADO (nós/saídas/sintaxe). ⏳ **NÃO testado live** — a resposta vindo em bolhas com pausa precisa ser observada num teste real.

## 9. Outros (já validados antes nesta sessão)
- **URL do webhook Chatwoot** corrigida pro host que responde (`alma.n8n...`, não `alma.hook...`). ✅ (exec 1524 em diante).
- **TTS ElevenLabs** removido dos 3 workflows. ✅ (PUTs confirmados).

---

## Pendências de teste ao vivo (o que falta provar de verdade)
1. **RAG tool** sendo chamada pelo agente numa pergunta factual.
2. **Espelho** escrevendo custom_attributes na conversa (visão do Marco).
3. **Fragmentação** entregando a resposta em bolhas com pausa.
4. **`delivery_failed`** disparando numa falha real de entrega.

> O **prompt do agente (Fase 3)** está em `docs/FASE3-PROMPT-MARIANA.md`, **NÃO aplicado** (aguardando iteração do dono).
