# infra/portainer-stacks/

Stacks Docker Swarm que o agente executor (ou Marco) provisiona no Portainer da Alma.

Diferente do Igor (que assume serviços já provisionados), a Mariana precisa de
n8n + postgres + redis **dedicados** rodando em paralelo à infra do Igor no
mesmo Portainer. Os arquivos aqui são `docker-compose.yml` Swarm-compatíveis
pra colar diretamente em Stacks → Add stack → Web editor no Portainer.

## Stacks

| Arquivo | Nome no Portainer | Conteúdo |
|---|---|---|
| `alma-n8n.yml` | `alma-n8n` | 3x n8n (editor + webhook + worker) + postgres + redis, todos dedicados |

## Pré-requisitos (confirmados na VPS da Alma — 2026-05-27)

1. Stack `traefik` rodando (`traefik:v3.5.3` via SetupOrion)
2. Rede `almanet` (10.0.1.0/24) attached ao Traefik
3. Certresolver `letsencryptresolver` configurado no Traefik
4. DNS dos 2 subdomínios apontando pro IP da VPS (proxy Cloudflare OFF):
   - `alma.n8n.almaconvert.com.br` (editor / UI)
   - `alma.hook.almaconvert.com.br` (webhooks de Chatwoot / Meta / form)

## Deploy

1. Confirma que os DNS dos 2 subdomínios estão propagados (`dig alma.n8n.almaconvert.com.br +short`)
2. Portainer → primary → Stacks → **+ Add stack**
3. Name: `alma-n8n`
4. Build method: **Web editor**
5. Cola o conteúdo de `alma-n8n.yml`
6. **Deploy the stack**
7. Aguarda 60-90s. Vai puxar imagens (n8nio/n8n, postgres:16-alpine, redis:7-alpine), criar volumes, subir 5 containers.
8. Abre `https://alma.n8n.almaconvert.com.br` — deve cair na tela de setup do n8n (criar admin)
9. Cria admin owner: nome, email, senha → guarda em `.claude/CREDENCIAIS.md`

## Pós-deploy

1. **Guarda em `.claude/CREDENCIAIS.md`** (gitignored):
   - Subdomain: `https://n8n-mariana.almaconvert.com.br`
   - Admin owner email/senha (definidos no primeiro acesso)
   - DB password (já no YAML)
   - Encryption key (já no YAML)
2. **Gera API key**: Profile (canto direito) → Settings → API → Create. Guarda em CREDENCIAIS.md também.
3. **Cria as 9 credenciais canônicas via UI** (Settings → Credentials → New): nomes em `AGENTS.md` seção Credenciais.
4. Pronto pra publicar workflows via MCP `n8n-mcp` (agente executor).

## Notas

- **N8N_ENCRYPTION_KEY**: NÃO MUDAR depois que credenciais forem salvas. Mudar = perda de acesso a tokens.
- **Postgres password**: idem. Se precisar trocar, fazer ALTER USER + UPDATE no env vars + redeploy.
- **Volumes**: nomeados (`alma_n8n_data`, `alma_n8n_postgres_data`, `alma_n8n_redis_data`). Persistem em remove-and-redeploy. Pra reset total: Portainer → Volumes → remove cada um (PERDE TUDO).
- **RAM**: stack consome ~1.5GB em idle, +1GB em pico de execução. Confirma que tem folga na VPS antes (8.3GB total, Igor + Chatwoot já usam talvez 4-5GB).

## Troubleshooting

- **Traefik 404 / Host not found**: DNS não propagou ou nome da rede errado no YAML. Confere `dig alma.n8n.almaconvert.com.br` e Networks no Portainer.
- **n8n não sobe / restart loop**: olha Container → Logs no Portainer. Erro comum: postgres não pronto ainda — n8n retry automático em ~10s.
- **TLS cert pendente**: Let's Encrypt rate limit ou DNS bagunçado. Aguarda 1-2min e dá refresh. Se persistir, olha logs do `traefik` service.
- **Out of memory**: container kill (status `OOMKilled` em Container → Inspect). Reduz `resources.limits` ou faz upgrade da VPS.
