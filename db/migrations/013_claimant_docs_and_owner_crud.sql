BEGIN;

ALTER TABLE asset ADD COLUMN IF NOT EXISTS handoff_note TEXT;
ALTER TABLE person ADD COLUMN IF NOT EXISTS created_by_owner_id BIGINT REFERENCES person(person_id);
CREATE INDEX IF NOT EXISTS person_created_by_owner_idx ON person (created_by_owner_id);

-- Keep cleanup retryable across a database or filesystem interruption.
CREATE TABLE IF NOT EXISTS claimant_proof_cleanup (
    document_id BIGINT PRIMARY KEY,
    queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workflow_document (
    workflow_id BIGINT NOT NULL REFERENCES workflow(workflow_id) ON DELETE CASCADE,
    document_id BIGINT NOT NULL REFERENCES document(document_id) ON DELETE CASCADE,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workflow_id, document_id)
);
CREATE INDEX IF NOT EXISTS workflow_document_document_idx ON workflow_document (document_id);
CREATE INDEX IF NOT EXISTS document_asset_asset_idx ON document_asset (asset_id);

-- Protect the original link as well as its destination if it is moved.
CREATE OR REPLACE FUNCTION fn_freeze_vault_links() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
    affected_assets BIGINT[];
BEGIN
    affected_assets := CASE TG_OP
        WHEN 'INSERT' THEN ARRAY[NEW.asset_id]
        WHEN 'DELETE' THEN ARRAY[OLD.asset_id]
        ELSE ARRAY[OLD.asset_id, NEW.asset_id]
    END;
    IF EXISTS (
        SELECT 1 FROM asset a JOIN estate_profile e USING (estate_id)
        WHERE a.asset_id = ANY(affected_assets)
          AND e.status IN ('RELEASE_APPROVED', 'ARCHIVED')
    ) THEN
        RAISE EXCEPTION 'Released asset vault links are frozen';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS trg_freeze_document_asset ON document_asset;
CREATE TRIGGER trg_freeze_document_asset BEFORE INSERT OR UPDATE OR DELETE ON document_asset
FOR EACH ROW EXECUTE FUNCTION fn_freeze_vault_links();

-- Both listing and download use the same grant and document provenance.
CREATE OR REPLACE VIEW v_authorized_claimant_documents AS
SELECT v.claimant_person_id, v.workflow_id, v.asset_id, v.institution_name, v.asset_type,
       v.account_mask, d.document_id, d.document_type, d.is_optional,
       owner.display_name AS owner_name, uploader.display_name AS uploader_name,
       COALESCE(r.veto_deadline_at, r.verified_at) AS released_at,
       links.source_kind, links.proof_uploaded_at, d.uploader_person_id
FROM v_authorized_claimant_assets v
JOIN workflow w USING (workflow_id)
JOIN asset_release_notice n USING (notice_id)
JOIN release_request r USING (request_id)
JOIN estate_profile e ON e.estate_id = r.estate_id
JOIN person owner ON owner.person_id = e.owner_person_id
CROSS JOIN LATERAL (
    SELECT da.document_id, 'OWNER_VAULT'::TEXT AS source_kind, NULL::TIMESTAMPTZ AS proof_uploaded_at
    FROM document_asset da JOIN document source USING (document_id)
    WHERE da.asset_id = v.asset_id AND source.uploader_person_id = e.owner_person_id
      AND da.document_id <> r.certificate_document_id
    UNION ALL
    SELECT r.certificate_document_id, 'RELEASE_CERTIFICATE', NULL::TIMESTAMPTZ
    UNION ALL
    SELECT wd.document_id, 'CLAIMANT_PROOF', wd.uploaded_at
    FROM workflow_document wd JOIN document proof USING (document_id)
    JOIN person author ON author.person_id = proof.uploader_person_id
    JOIN account author_account ON author_account.account_id = author.account_id
    WHERE wd.workflow_id = v.workflow_id AND author_account.role = 'CLAIMANT'
) links
JOIN document d ON d.document_id = links.document_id
JOIN person uploader ON uploader.person_id = d.uploader_person_id;

-- Refresh existing checklist copy as well as fresh installations.
UPDATE rule_requirement SET title = 'Confirm the heirship documents the institution needs'
WHERE title = 'Confirm the estate or heirship documents the institution needs';
UPDATE release_request SET check_reason = 'The deceased-name field could not be matched to the asset owner.'
WHERE check_reason = 'The deceased-name field could not be matched to the estate owner.';

COMMIT;
