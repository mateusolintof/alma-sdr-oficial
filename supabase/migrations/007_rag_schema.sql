-- Migration 007 — Schema RAG (Retrieval-Augmented Generation)
-- Idempotente. Depende de pgvector (migration 001).
--
-- 42 chunks (conteúdo proprietário Alma em rag/corpus/) são ingeridos via
-- scripts/ingest-rag.sh. Embeddings: OpenAI text-embedding-3-small (dim 1536).
-- Retrieval embutido no MARIANA_Agent (decisão D19, top-k=5 sempre).

CREATE TABLE IF NOT EXISTS public.rag_knowledge_base (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content text NOT NULL,
  embedding vector(1536),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_file text,
  chunk_index integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- metadata sugerido:
--   { "category": "sobre-a-alma|servicos|icp|faq|metodologia|cases",
--     "title": "...",
--     "tags": ["..."] }
