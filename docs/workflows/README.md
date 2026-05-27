# docs/workflows/

Docs por workflow individual. Cada workflow ativo deve ter um `.md` aqui com:

- Trigger (webhook URL, schedule, callable)
- Inputs esperados (schema)
- Outputs (formato de retorno)
- Side-effects (Supabase tables tocadas, Chatwoot ações)
- Gates determinísticos
- Casos de borda
- Dependências de credenciais

(Vazio no dia 0 — será preenchido conforme workflows são criados em Fases 6-8.)
