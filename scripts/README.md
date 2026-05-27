# scripts/

Utilitários operacionais. Scripts são one-shot ou recorrentes manuais — não rodam dentro de workflows n8n.

## Scripts atuais (placeholders + 1 implementado)

| Script | Status | Função |
|---|---|---|
| `submit-meta-templates.sh` | implementado | Submete os 7 templates HSM via Meta Graph API |
| `discover.sh` | TODO (Fase 5) | Read-only ping em cada API (sanidade pós-credentials criadas) |
| `seed-chatwoot.sh` | TODO (Fase 4) | Cria inboxes, teams, labels, custom_attrs via API Chatwoot |
| `seed-supabase-settings.sh` | TODO (Fase 3) | Aplica seed das ~35 chaves operacionais via SQL |
| `ingest-rag.sh` | TODO (Fase 7) | Le rag/corpus/*.md, splitter, embed via OpenAI, INSERT em rag_knowledge_base |
| `validate-env.sh` | TODO | Valida .env tem todas vars necessárias |
| `mask-secrets.sh` | TODO | Mascara tokens em outputs de logs/relatórios |

## Convenção

- Todos os scripts assumem env vars do `.env` (exemplo em `.env.example`)
- Usam `set -euo pipefail` para falhar rápido
- Idempotentes onde possível (re-rodar não quebra estado)
- Outputs em JSON ou texto colado pra fácil cópia
- `scripts/reports/raw/` é gitignored — usar pra dumps de discovery sem comprometer repo
