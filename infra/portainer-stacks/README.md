# infra/portainer-stacks/

Stacks Docker Swarm que o agente executor (ou Marco) provisiona no Portainer da Alma.

Diferente do Igor (que assume serviços já provisionados), a Mariana precisa de
n8n + postgres + redis **dedicados** rodando em paralelo à infra do Igor no
mesmo Portainer. Os arquivos aqui são `docker-compose.yml` Swarm-compatíveis
pra colar diretamente em Stacks → Add stack → Web editor no Portainer.

## Stacks

| Arquivo | Nome no Portainer | Conteúdo |
|---|---|---|
| `mariana-n8n.yml` | `mariana-n8n` | n8n + postgres dedicado + redis dedicado |

## Pré-requisitos (uma vez por VPS, antes do primeiro deploy)

1. Stack `traefik` rodando (provisionada via SetupOrion ou manual)
2. Rede `network_public` (ou nome equivalente) attached ao Traefik
3. Certresolver Let's Encrypt configurado no Traefik (geralmente `letsencryptresolver`)
4. DNS do subdomain `n8n-mariana.almaconvert.com.br` apontando pro IP da VPS (registro A no Cloudflare ou similar)

## Deploy

1. Confirma que os pré-requisitos estão OK
2. Edita `mariana-n8n.yml`:
   - Confirma nome da rede (linha `network_public` em 3 lugares — services + bottom networks)
   - Confirma `tls.certresolver=letsencryptresolver` (linha em deploy.labels)
   - Confirma `Host(\`n8n-mariana.almaconvert.com.br\`)` (linha em deploy.labels)
3. Portainer → primary → Stacks → **+ Add stack**
4. Name: `mariana-n8n`
5. Build method: **Web editor**
6. Cola o conteúdo de `mariana-n8n.yml`
7. **Deploy the stack**
8. Aguarda 60-90s. Vai puxar imagens (n8nio/n8n, postgres:16-alpine, redis:7-alpine), criar volumes, subir containers.
9. Abre `https://n8n-mariana.almaconvert.com.br` — deve cair na tela de setup do n8n (criar admin)
10. Cria admin owner: nome, email, senha → guarda em `.claude/CREDENCIAIS.md`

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
- **Volumes**: nomeados (`mariana_n8n_data`, `mariana_n8n_postgres_data`, `mariana_n8n_redis_data`). Persistem em remove-and-redeploy. Pra reset total: Portainer → Volumes → remove cada um (PERDE TUDO).
- **RAM**: stack consome ~1.5GB em idle, +1GB em pico de execução. Confirma que tem folga na VPS antes (8.3GB total, Igor + Chatwoot já usam talvez 4-5GB).

## Troubleshooting

- **Traefik 404 / Host not found**: DNS não propagou ou nome da rede errado no YAML. Confere `dig n8n-mariana.almaconvert.com.br` e Networks no Portainer.
- **n8n não sobe / restart loop**: olha Container → Logs no Portainer. Erro comum: postgres não pronto ainda — n8n retry automático em ~10s.
- **TLS cert pendente**: Let's Encrypt rate limit ou DNS bagunçado. Aguarda 1-2min e dá refresh. Se persistir, olha logs do `traefik` service.
- **Out of memory**: container kill (status `OOMKilled` em Container → Inspect). Reduz `resources.limits` ou faz upgrade da VPS.
