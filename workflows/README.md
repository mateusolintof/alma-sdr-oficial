# workflows/ — snapshot versionado (ground-truth) dos workflows n8n

> **Por que existe:** o changelog em prosa (`docs/PLANO-AUDITORIA-AGENT.md`) registra *o que o autor afirma ter feito* — não o que **de fato** mudou no n8n. Para iterar/reverter/achar regressão, é preciso o **before/after real**. Estes arquivos são esse registro: o **JSON vivo** de cada workflow, versionado no git. Cada mudança no n8n vira um **diff de git** auditável.

## O que é
- Um arquivo por workflow: `<nome>.json`, **normalizado** para `{ id, name, active, nodes, connections, settings }` (metadata volátil — `updatedAt`/`versionId`/`triggerCount`/`shared` — removida pra o diff não ter ruído).
- **Companion do prompt do Agent:** `02_MARIANA_Agent.system-prompt.txt` = o `systemMessage` do nó `Mariana SDR Agent` exportado com **quebras de linha reais** (sem o marcador de expressão `=` do início). No JSON o prompt fica numa linha só (diff ruim); este `.txt` torna a iteração de prompt um **diff linha-a-linha** legível. As expressões `{{ ... }}` aparecem como estão (úteis pra revisar o data-flow).
- É a **fonte de verdade do ESTADO** (espelho do n8n vivo). A **lógica/intenção** continua em `Logica-fluxo.md`; as **regras de montagem** em `docs/contracts/`.

## Regra de trabalho (inegociável a partir de 2026-06-10)
**Todo PUT/edição num workflow do n8n → re-exportar + commitar este diretório no MESMO commit da mudança.** Assim o repo sempre tem o ground-truth e o diff mostra exatamente o que mudou (nó, expressão, SQL). Nunca confiar só no texto do changelog. **Se a mudança tocar o `systemMessage` do Agent, re-exportar também o `02_MARIANA_Agent.system-prompt.txt`** (pro diff de prompt ficar legível).

## Re-exportar (1 comando)
```bash
# precisa de N8N_API_KEY (.claude/CREDENCIAIS.md) e jq/python
KEY="<N8N_API_KEY>"; BASE="https://alma.n8n.almaconvert.com.br/api/v1/workflows"
# para cada id (ver .claude/CREDENCIAIS.md → "## Workflows"):
curl -sS -H "X-N8N-API-KEY: $KEY" "$BASE/<ID>" | \
  python3 -c 'import json,sys;d=json.load(sys.stdin);o={k:d.get(k) for k in("id","name","active","nodes","connections","settings")};print(json.dumps(o,ensure_ascii=False,indent=2))' \
  > workflows/<nome>.json
```
(O script que gerou este diretório busca os 13 ids de uma vez; está no histórico desta sessão.)

## Limite honesto deste baseline
Este 1º snapshot captura o **estado atual** (depois de todas as edições da auditoria 2026-06). Ele **não** reconstrói o histórico por-mudança da sessão que o criou (não houve commits por-PUT do JSON). Para auditar as mudanças passadas, **revise o estado atual aqui** (é o que está vivo). A partir daqui, cada mudança é diff.
