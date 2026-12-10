-- Untagged rows contain the legacy hash vector in embedding.
-- Newly seeded neural rows retain a separate hash vector for offline fallback.
ALTER TABLE guidance_chunk
    ADD COLUMN IF NOT EXISTS embedding_space TEXT,
    ADD COLUMN IF NOT EXISTS hash_embedding VECTOR(384);
