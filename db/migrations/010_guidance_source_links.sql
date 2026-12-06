ALTER TABLE guidance_source
    ADD COLUMN IF NOT EXISTS url TEXT CHECK (url LIKE 'https://%');
