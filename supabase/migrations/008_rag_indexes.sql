-- Migration 008 — Indexes RAG (ivfflat para busca por similaridade)
-- Idempotente.
--
-- IMPORTANTE: ivfflat funciona melhor após ingestão dos chunks (vector cluster
-- com base nos dados reais). Se reaplicar após mudanças massivas no corpus,
-- considerar REINDEX ou recriar o index. Para 42 chunks lists=10 é OK.

CREATE INDEX IF NOT EXISTS rag_knowledge_base_embedding_ivfflat_idx
  ON public.rag_knowledge_base USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 10);

CREATE INDEX IF NOT EXISTS rag_knowledge_base_category_idx
  ON public.rag_knowledge_base ((metadata->>'category'));
