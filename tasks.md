# tasks.md — Mariana / Agência Alma

## Estado geral (2026-05-27)

**Sistema NÃO IMPLANTADO.** Bootstrap em andamento. Estrutura do repositório criada — docs vivos preenchidos, templates HSM redigidos, JSONs Meta prontos para submissão. Aguardando **CHK-1** (validação humana antes de submeter HSMs à Meta).

Nenhuma migration aplicada. Nenhum workflow publicado. Nenhuma inbox Chatwoot configurada com Phone Number Meta. Nenhum webhook Chatwoot→n8n ativo.

---

## Pré-requisitos humanos bloqueantes

Antes do agente executor avançar passos que exigem credenciais reais, o usuário (Marco / equipe Convert.AI) precisa prover:

- [ ] Conta Meta Business com WhatsApp Business API provisionada
- [ ] Phone Number ID + WABA ID em mãos (preferencialmente um phone de TESTE separado do de PROD)
- [ ] App Meta com webhook + tokens permanentes (System User Token recomendado)
- [ ] Account Chatwoot self-hosted operacional, com permissão de criar inbox WhatsApp Cloud + inbox Instagram
- [ ] Supabase project criado (URL + service role key + session pooler conn string)
- [ ] n8n EasyPanel rodando, MCP `n8n-mcp` conectado com `N8N_API_URL` + `N8N_API_KEY` válidos
- [ ] OAuth Google Calendar configurado (refresh token salvo via UI n8n)
- [ ] ElevenLabs conta + voz clonada + `voice_id`
- [ ] 42 chunks RAG redigidos em `rag/corpus/` (conteúdo da Agência Alma — não é template genérico)
- [ ] Page Instagram conectada ao App Meta (para inbox Instagram)
- [ ] Formulário externo (Typebot ou similar) com webhook que aponta pra n8n

---

## Fases do bootstrap

### Fase 0 — Estrutura do repo (DONE)
- [x] Criar pastas + .gitignore + .mcp.json
- [x] git init + symlink CLAUDE.md → AGENTS.md
- [x] Escrever AGENTS.md
- [x] Escrever tasks.md (este arquivo)
- [x] Escrever docs/ARCHITECTURE.md
- [x] Escrever docs/RUNBOOK.md
- [x] Escrever docs/logica-fluxo-*.md (3 specs funcionais)
- [x] Escrever docs/referencias/lessons-from-igor.md
- [x] Escrever docs/templates-hsm/*.md (6 textos canônicos)
- [x] Escrever meta-whatsapp/templates/*.json (6 JSONs Meta API)
- [x] Escrever READMEs auxiliares + .env.example
- [x] First commit

### Fase 1 — CHK-1 (validação humana)
- [ ] Marco/usuário lê AGENTS.md inteiro e valida
- [ ] Marco/usuário lê 6 textos HSM em `docs/templates-hsm/` e ajusta tom se necessário
- [ ] Agente atualiza JSONs Meta caso textos mudem

### Fase 2 — Submissão HSM à Meta (CHK-2)
- [ ] `scripts/submit-meta-templates.sh` submete os 6 templates via Meta Graph API (`POST /{waba_id}/message_templates`)
- [ ] Aguardar aprovação Meta (humano monitora via Business Manager)
- [ ] CHK-2: confirmação de TODOS templates "APPROVED"

### Fase 3 — Migrations Supabase
- [ ] Aplicar migrations 001..009 via Supabase SQL Editor (idempotentes)
- [ ] Aplicar migration 010 (backfill Chatwoot) — dump prévio via API se inbox tem histórico, NO-OP se nova
- [ ] Aplicar migrations 011..012
- [ ] Executar `scripts/seed-supabase-settings.sh`
- [ ] Validar: `SELECT count(*) FROM settings` = ~35

### Fase 4 — Setup Chatwoot
- [ ] Executar `scripts/seed-chatwoot.sh` (5 teams, 12 labels, custom_attrs)
- [ ] Configurar inbox WhatsApp Cloud (UI Chatwoot): Phone Number ID **de teste** + WABA + token Meta
- [ ] Configurar inbox Instagram (UI Chatwoot): Page Instagram **de teste** + token
- [ ] CHK-3: validar inboxes "Connected" + msg de teste enviada da UI Chatwoot chega no celular
- [ ] CHK-3.5: validar inboxes Connected nas duas inboxes

### Fase 5 — Credenciais n8n
- [ ] Criar 9 credenciais via UI n8n (ver tabela em `AGENTS.md`)
- [ ] `scripts/discover.sh` confirma ping em cada API
- [ ] CHK-4: humano confirma credenciais

### Fase 6 — Workflows always-on
- [ ] Criar `MARIANA_Error_Logger` (errorTrigger). Publicar.
- [ ] Criar `MARIANA_TEST_Failing_Workflow` + `MARIANA_TEST_Trampoline`. Smoke → row em `events('infra_error')`.
- [ ] Criar `MARIANA_Health_Check` (schedule */10). Aguardar 11min → row em `events('health_check')`.

### Fase 7 — Callables
- [ ] Criar `MARIANA_Tool_Chatwoot_Sync`. Smoke labels GET+merge+PATCH.
- [ ] Criar `MARIANA_Agent` stub (sem RAG, sem tools). Smoke "olá".
- [ ] Executar `scripts/ingest-rag.sh` → 42 chunks embed + INSERT.
- [ ] Atualizar `MARIANA_Agent` com RAG top-k=5 + 7 tools. Smoke por tool.
- [ ] Criar `MARIANA_Calendar_Booker`. Smoke slot fake → evento criado.

### Fase 8 — Receptores
- [ ] Criar `MARIANA_Inbound_Form`. Smoke form-submission.json.
- [ ] Criar `MARIANA_Inbound_Chatwoot`. Configurar webhook Chatwoot.
- [ ] Smoke matriz por fixture (5 cenários listados em `docs/RUNBOOK.md`).
- [ ] Criar `MARIANA_Followup_Scheduler`. Publicar com `workflows_enabled.MARIANA_Followup_Scheduler=false`.
- [ ] CHK-5: matriz de smoke isolada por workflow

### Fase 9 — Pré-prod
- [ ] Conectar inbox WhatsApp Cloud do Chatwoot com Phone Number de TESTE
- [ ] Enviar msg real de celular → validar todo fluxo end-to-end
- [ ] Conectar inbox Instagram do Chatwoot com Page de TESTE → validar
- [ ] Conectar form de TESTE → validar
- [ ] Smoke 5 caminhos: qualified, unqualified, compliance, opt-out, scheduling, follow-up D+1
- [ ] CHK-6: humano autoriza GO-LIVE

### Fase 10 — Go-live
- [ ] Comutar Phone Number Meta TESTE → PROD na inbox WhatsApp Cloud do Chatwoot (UI Chatwoot — trocar Phone Number ID + token)
- [ ] Comutar inbox Instagram para Page PROD
- [ ] Trocar endpoint público do form para URL prod
- [ ] Ativar follow-up: `workflows_enabled.MARIANA_Followup_Scheduler=true`
- [ ] Monitorar 24h: SELECT em `events`; `messages`; `agendamentos`
- [ ] CHK-7: humano valida primeiras 24h

### Fase 11 — Operação contínua
- [ ] Monitorar Health Check diariamente
- [ ] Renovar token Meta antes de 60 dias
- [ ] Revisar `events('infra_error')` semanalmente
- [ ] Aplicar evoluções via PR + migrations sequenciais

---

## Lições do Igor (reaplicadas dia 0)

Destilação completa em `docs/referencias/lessons-from-igor.md`. Resumo das 13:

1. **`$env` / `$vars` PROIBIDO** — credenciais por nome + tabela `settings`
2. **UPDATE direto Chatwoot DB PROIBIDO** — API pública
3. **errorWorkflow target em TODOS** workflows MARIANA_*
4. **Defesa em profundidade gate "lead novo"** — 3 camadas dia 0 (backfill + runtime + label override)
5. **`owner_flow` ENUM** em `conversations` dia 0 (state machine determinístico antes do LLM)
6. **Sync via webhook reativo** — pg_notify do Supabase Cloud falha silenciosamente
7. **1 webhook ativo por vez** — comutar = trocar a MESMA inbox, nunca criar segunda
8. **Redis batching pattern** — Push → Wait 3s → Get → Parse → Last → Delete
9. **Callables com Validate → Logic → Response**
10. **Health Check** schedule 10min + snapshot SQL
11. **Status `'sending'` PROIBIDO** em queues — usar `'scheduled'` ou `'in_progress'`
12. **SQL sempre parametrizado** via `queryReplacement`
13. **URL dinâmica multi-instância** via expressão quando necessário

---

## Backlog futuro (pós go-live)

- Webhook Google Calendar `event_updated` → sync changes do Marco fora do n8n
- Telemetria `rag_low_similarity_count` no Health Check
- Setting `marco_oof_mode` (férias/folga muda mensagem de handoff)
- Reconciliação manual de duplicados cross-canal (mesmo lead em WhatsApp E IG sem chave humana forte)
- Análise de cohort de qualificação por origem (form vs WhatsApp inbound vs IG)
- Pipeline de re-engajamento pra leads `ai_unqualified` (3 meses)
- Plug-in opcional de revisão humana antes de envio em conversas de alto risco (compliance)

---

## Riscos residuais (apetite consciente)

1. Aprovação HSM Meta não-determinística (CHK-2 bloqueia)
2. Renovação tokens longa duração (Meta 60d, Google OAuth) — monitorar no Health Check
3. Persona humana → risco regulatório (PROCON/LGPD/CFM) — ADR + disclosure on-demand
4. 42 chunks RAG é pouco — expandir corpus se `rag_low_similarity_count` subir
5. Multi-canal sem chave humana forte → reconciliação manual de duplicados
6. Janela 24h Meta + follow-up — calcular `last_inbound_at` antes de decidir template vs free-form
7. Latência TTS ElevenLabs (5-15s) — texto primeiro, áudio depois em paralelo
8. Whisper falha em áudio curto/ruim — fallback "não consegui entender"
9. Backfill camada 1 vazio se inbox sem dump — camadas 2+3 cobrem, validar manualmente
10. Google Calendar conflicts via mudança manual fora n8n — backlog (webhook event_updated fase 2)
11. Custo Claude Sonnet em conversas longas — `update_summary` a cada 8-10 turnos
12. MCP n8n-mcp não auto-resolve credenciais HTTP — documentado em RUNBOOK
13. Marco único humano — setting `marco_oof_mode` no backlog
14. Webhook Chatwoot precisa HMAC habilitado — setting `chatwoot_webhook_hmac_secret` validado em runtime
15. Limite eventos Chatwoot self-hosted — monitorar latência no Health Check
16. Templates HSM formato exato no POST Chatwoot — documentado em RUNBOOK

---

## Changelog

- **2026-05-27**: Bootstrap inicial — estrutura, AGENTS.md, docs vivos, templates HSM, lessons-from-igor. Aguardando CHK-1.
