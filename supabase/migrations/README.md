# supabase/migrations/

Migrations SQL sequenciais idempotentes. Numeração começa em 001 e segue ordem de aplicação.

## Convenções

- Cada migration é **idempotente**: re-rodar não quebra estado
  - `CREATE TABLE IF NOT EXISTS`
  - `CREATE INDEX IF NOT EXISTS`
  - `INSERT ... ON CONFLICT DO NOTHING/UPDATE`
  - `DO $$ ... EXCEPTION ... END $$` para CHECK constraints, ENUMs, etc.
- Header do arquivo descreve o que faz e por quê
- Numeração 001, 002, ... — não pular, não voltar
- Aplicar via Supabase SQL Editor (UI) OU via API direta

## Migrations planejadas (Fase 3)

Nenhuma implementada no dia 0 — aguardando CHK-1 antes de implementar.

```
001_extensions.sql              # pgcrypto, vector
002_core_schema.sql             # contacts, conversations, messages, events, leads, assignments
003_owner_flow_enum.sql         # owner_flow ENUM (DIA 0)
004_settings_table.sql          # settings(key text PK, value jsonb)
005_settings_seed.sql           # ~35 chaves operacionais
006_mariana_schema.sql          # agendamentos, follow_ups, enriquecimento, conversation_summaries, lead_facts
007_rag_schema.sql              # rag_knowledge_base
008_rag_indexes.sql             # ivfflat
009_indexes_constraints.sql     # uniques + índices
010_backfill_chatwoot.sql       # CAMADA 1 DEFESA
011_rls_policies.sql            # RLS mínima
012_asserts_rpc.sql             # functions de smoke
```

## Aplicar

Ordem importa. Recomendado SQL Editor do Supabase UI (cole o arquivo, run, valida saída). Migration 010 (backfill) precisa de dump prévio Chatwoot via API se inbox tiver histórico — caso inbox nova, é NO-OP.

## Sem RLS forte

RLS habilitada mas com policies mínimas (igual Igor). Controle real é via:
- n8n usa `service_role` key — bypass RLS
- Nenhum acesso de cliente direto ao Supabase (sem Marco indo direto ao SQL)
- Frontend → Chatwoot (não Supabase)
