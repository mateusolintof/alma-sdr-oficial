# scripts/

Utilitários operacionais. Scripts são one-shot ou recorrentes manuais — não rodam dentro de workflows n8n.

## Scripts atuais

| Script | Status | Função |
|---|---|---|
| `submit-meta-templates.sh` | ✓ implementado | Submete os 7 templates HSM via Meta Graph API |
| `validate-env.sh` | ✓ implementado | Valida .env tem todas vars necessárias (por fase) |
| `discover.sh` | ✓ implementado | Read-only ping em cada API (sanidade pós-credentials) |
| `seed-supabase-settings.sh` | ✓ implementado | Aplica migrations 001..012 via psql |
| `seed-chatwoot.sh` | ✓ implementado | Cria teams (5), labels (12), custom_attrs (11) via API Chatwoot. Inboxes ainda manual via UI. |
| `ingest-rag.sh` | ✓ implementado | Lê rag/corpus/*.md, splitter por h2, embed via OpenAI, INSERT em rag_knowledge_base. **Destrutivo** (TRUNCATE antes). |
| `mask-secrets.sh` | TODO | Mascara tokens em outputs de logs/relatórios (não-bloqueante) |

## Convenção

- Todos os scripts assumem env vars do `.env` (exemplo em `.env.example`)
- Usam `set -euo pipefail` para falhar rápido
- Idempotentes onde possível (re-rodar não quebra estado)
- Outputs em JSON ou texto colado pra fácil cópia
- `scripts/reports/raw/` é gitignored — usar pra dumps de discovery sem comprometer repo
