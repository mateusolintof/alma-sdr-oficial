-- Migration 001 — Extensões Postgres
-- Idempotente. Reaplicar não quebra.
--
-- pgcrypto: gen_random_uuid() para IDs sem depender do uuid-ossp
-- vector: pgvector para embeddings RAG (dimensão 1536, text-embedding-3-small)

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;
