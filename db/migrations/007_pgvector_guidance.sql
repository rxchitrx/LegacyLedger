-- ============================================================
-- 007: pgvector Guidance Chunks for Cited Claimant Q&A
--      (ADR 0003 & architecture-plan.md)
-- ============================================================
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS guidance_chunk (
    chunk_id     BIGSERIAL PRIMARY KEY,
    source_id    BIGINT NOT NULL REFERENCES guidance_source(source_id) ON DELETE CASCADE,
    asset_class  TEXT NOT NULL,
    section_ref  TEXT NOT NULL,
    content      TEXT NOT NULL,
    embedding    VECTOR(384) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_guidance_chunk_embedding
    ON guidance_chunk USING hnsw (embedding vector_cosine_ops);
