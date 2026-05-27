# rag/

Knowledge base da Agência Alma para RAG (Retrieval-Augmented Generation).

## Estrutura

```
rag/
├── README.md            (este arquivo)
├── corpus/              (gitignored — conteúdo proprietário Alma)
│   ├── sobre-a-alma.md
│   ├── servicos-prestados.md
│   ├── icp-segmentos.md
│   ├── politica-precificacao.md
│   ├── casos-de-sucesso.md
│   ├── faq-clientes.md
│   ├── metodologia.md
│   └── ... (42 chunks total — divididos por h2 OU ~500 tokens)
└── ingest/
    └── ingest.ts (TODO — Fase 7)
```

## Pré-requisitos

Marco / equipe Alma deve redigir 42 chunks em `corpus/` ANTES da Fase 7 (ingest RAG). Sugestão de categorias:
- Sobre a Alma (história, valores, equipe)
- Serviços prestados (oferta detalhada)
- ICP (perfis de cliente ideal)
- Política de preço (sem números explícitos no corpus — Mariana não cita valores)
- Casos de sucesso (3-5 cases recentes, com permissão dos clientes)
- FAQ (objeções comuns + respostas tonalizadas)
- Metodologia (como Alma trabalha — process)
- Diferenciais vs concorrentes

## Embedding

- Modelo: OpenAI `text-embedding-3-small`
- Dimensão: 1536
- Index pgvector: ivfflat

## Ingestão

```bash
bash scripts/ingest-rag.sh
```

Comportamento (TODO implementar):
1. TRUNCATE `rag_knowledge_base`
2. Para cada `.md` em `corpus/`:
   - Parse markdown → split por h2 ou 500 tokens
   - Para cada chunk: chama OpenAI embeddings → vetor 1536
   - INSERT em `rag_knowledge_base(content, embedding, metadata)`
3. Validar count final

## Retrieval em runtime

Embutido em `MARIANA_Agent` (decisão D19). Top-k=5 sempre. Min similarity threshold `settings.rag_min_similarity=0.75` — chunks abaixo descartados.

Mariana usa chunks como contexto, **nunca cita valores** (mesmo se chunk mencionar preço). Política Mariana: tira valores via prompt-level constraint.

## Atualização

Conteúdo mudou (Alma lançou serviço novo, FAQ atualizado)? Re-rodar `ingest-rag.sh` — destrutivo. Backup antes se quiser preservar histórico.
