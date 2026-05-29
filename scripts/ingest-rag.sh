#!/usr/bin/env bash
# Ingest RAG: lê rag/corpus/*.md, splitter, embed via OpenAI, INSERT em rag_knowledge_base.
# DESTRUTIVO: TRUNCATE rag_knowledge_base antes. Backup primeiro se quiser histórico.
#
# Uso: bash scripts/ingest-rag.sh
#
# Pré-requisitos: credenciais em .claude/CREDENCIAIS.md (single source of truth)
#   OPENAI_API_KEY, SUPABASE_DB_CONNECTION_STRING (ou SUPABASE_DB_URL)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
CORPUS_DIR="$REPO_DIR/rag/corpus"
CREDS_FILE="$REPO_DIR/.claude/CREDENCIAIS.md"

# Carrega só linhas tipo KEY=value do CREDENCIAIS.md, ignorando markdown/JSON/comentários.
if [ -f "$CREDS_FILE" ]; then
  while IFS='' read -r line; do
    if [[ "$line" =~ ^[A-Z][A-Z0-9_]*= ]]; then
      key="${line%%=*}"
      value="${line#*=}"
      value="${value#\"}"
      value="${value%\"}"
      export "$key=$value"
    fi
  done < "$CREDS_FILE"
fi

# Aceita SUPABASE_DB_CONNECTION_STRING como alias de SUPABASE_DB_URL
if [ -z "${SUPABASE_DB_URL:-}" ] && [ -n "${SUPABASE_DB_CONNECTION_STRING:-}" ]; then
  export SUPABASE_DB_URL="$SUPABASE_DB_CONNECTION_STRING"
fi

: "${OPENAI_API_KEY:?OPENAI_API_KEY ausente em .claude/CREDENCIAIS.md}"
: "${SUPABASE_DB_URL:?SUPABASE_DB_URL/SUPABASE_DB_CONNECTION_STRING ausente em .claude/CREDENCIAIS.md}"

if [ ! -d "$CORPUS_DIR" ]; then
  echo "ERRO: $CORPUS_DIR não existe"
  exit 1
fi

corpus_files=$(find "$CORPUS_DIR" -name "*.md" -type f | sort)
if [ -z "$corpus_files" ]; then
  echo "ERRO: nenhum .md em $CORPUS_DIR"
  echo "Marco/Convert.AI precisa redigir 42 chunks RAG antes desta fase."
  exit 1
fi

echo "Encontrados $(echo "$corpus_files" | wc -l | xargs) arquivos em $CORPUS_DIR"
echo ""
echo "⚠️  DESTRUTIVO: vai TRUNCATE rag_knowledge_base antes de ingerir."
echo "Pressione ENTER para continuar ou Ctrl+C para abortar..."
read -r

# TRUNCATE
psql "$SUPABASE_DB_URL" -c "TRUNCATE TABLE public.rag_knowledge_base;"
echo "✓ rag_knowledge_base truncada"

# Para cada arquivo: splitter por h2 (## ...) ou ~500 tokens, embed, INSERT
TMP_PY=$(mktemp)
cat > "$TMP_PY" << 'PYEOF'
import os, sys, json, re, hashlib
import urllib.request

OPENAI_API_KEY = os.environ["OPENAI_API_KEY"]
SUPABASE_DB_URL = os.environ["SUPABASE_DB_URL"]

def embed(text):
    req = urllib.request.Request(
        "https://api.openai.com/v1/embeddings",
        method="POST",
        headers={
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        },
        data=json.dumps({
            "model": "text-embedding-3-small",
            "input": text,
        }).encode(),
    )
    with urllib.request.urlopen(req) as resp:
        body = json.loads(resp.read())
    return body["data"][0]["embedding"]

def split_md(content, source_file):
    """Split por h2 (## ...). Se chunk passar de ~1500 chars, sub-split por parágrafos."""
    chunks = []
    parts = re.split(r"\n## ", content)
    for i, raw in enumerate(parts):
        text = raw.strip()
        if not text:
            continue
        if i > 0:
            text = "## " + text
        title_match = re.match(r"#{1,2}\s+(.+)", text)
        title = title_match.group(1) if title_match else ""
        if len(text) <= 1500:
            chunks.append({"content": text, "title": title})
        else:
            paragraphs = text.split("\n\n")
            buffer = []
            buf_len = 0
            for p in paragraphs:
                if buf_len + len(p) > 1500 and buffer:
                    chunks.append({"content": "\n\n".join(buffer), "title": title})
                    buffer = [p]
                    buf_len = len(p)
                else:
                    buffer.append(p)
                    buf_len += len(p)
            if buffer:
                chunks.append({"content": "\n\n".join(buffer), "title": title})
    return chunks

def sql_quote(s):
    return "'" + s.replace("'", "''") + "'"

corpus_dir = sys.argv[1]
sql_out = sys.argv[2]

all_chunks = []
for root, _, files in os.walk(corpus_dir):
    for f in sorted(files):
        if not f.endswith(".md"):
            continue
        path = os.path.join(root, f)
        with open(path) as fh:
            content = fh.read()
        chunks = split_md(content, f)
        category = os.path.splitext(f)[0]
        for idx, ch in enumerate(chunks):
            all_chunks.append({
                "content": ch["content"],
                "metadata": {"category": category, "title": ch["title"]},
                "source_file": f,
                "chunk_index": idx,
            })

print(f"Total chunks: {len(all_chunks)}")

with open(sql_out, "w") as out:
    for i, c in enumerate(all_chunks):
        emb = embed(c["content"])
        emb_str = "[" + ",".join(f"{x:.6f}" for x in emb) + "]"
        out.write(
            "INSERT INTO public.rag_knowledge_base (content, embedding, metadata, source_file, chunk_index) VALUES ("
            f"{sql_quote(c['content'])}, "
            f"'{emb_str}'::vector, "
            f"{sql_quote(json.dumps(c['metadata']))}::jsonb, "
            f"{sql_quote(c['source_file'])}, "
            f"{c['chunk_index']});\n"
        )
        print(f"  {i+1}/{len(all_chunks)} {c['source_file']} #{c['chunk_index']}")
PYEOF

OUT_SQL=$(mktemp)
python3 "$TMP_PY" "$CORPUS_DIR" "$OUT_SQL"

echo "Aplicando INSERTs no Supabase..."
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f "$OUT_SQL"

rm -f "$TMP_PY" "$OUT_SQL"

echo "✓ Ingestão concluída"
psql "$SUPABASE_DB_URL" -t -c "SELECT count(*) FROM public.rag_knowledge_base;" | xargs -I{} echo "  Chunks ingeridos: {}"
