-- ============================================================
-- 006: Remaining Views, Document-Deletion Trigger (ADR 0012),
--      Per-Asset Savepoint Isolation & Auto-Checklists (ADR 0013)
-- ============================================================

-- 1. Schema hooks for ADR 0012 (doc status), ADR 0034 (lapse), ADR 0039 (optional docs)
ALTER TABLE asset
    ADD COLUMN IF NOT EXISTS documentation_status TEXT NOT NULL DEFAULT 'READY'
    CHECK (documentation_status IN ('READY', 'INCOMPLETE_DOCUMENTATION'));

ALTER TABLE workflow
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE document
    ADD COLUMN IF NOT EXISTS is_optional BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. TRIGGER 4: Document-Deletion Integrity Trigger (ADR 0012)
-- Demotes an ACTIVE asset to INCOMPLETE_DOCUMENTATION when its last proof link is deleted.
CREATE OR REPLACE FUNCTION fn_check_doc_deletion_integrity()
RETURNS TRIGGER AS $$
DECLARE
    v_remaining  INT;
    v_est_status TEXT;
BEGIN
    SELECT COUNT(*) INTO v_remaining
    FROM document_asset
    WHERE asset_id = OLD.asset_id;

    IF v_remaining = 0 THEN
        SELECT e.status INTO v_est_status
        FROM asset a
        JOIN estate_profile e ON e.estate_id = a.estate_id
        WHERE a.asset_id = OLD.asset_id;

        IF v_est_status NOT IN ('RELEASE_APPROVED', 'ARCHIVED') THEN
            UPDATE asset
            SET documentation_status = 'INCOMPLETE_DOCUMENTATION'
            WHERE asset_id = OLD.asset_id;

            INSERT INTO audit_event (action, actor_ref, target_type, target_ref)
            VALUES ('ASSET_DEMOTED_INCOMPLETE_DOCS', NULL, 'ASSET', OLD.asset_id::TEXT);
        END IF;
    END IF;

    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_document_deletion_integrity ON document_asset;
CREATE TRIGGER trg_document_deletion_integrity
AFTER DELETE ON document_asset
FOR EACH ROW
EXECUTE FUNCTION fn_check_doc_deletion_integrity();

-- 3. UPGRADED STORED PROCEDURE: Per-Asset Savepoint Isolation + Auto-Checklist (ADR 0013)
CREATE OR REPLACE PROCEDURE sp_execute_atomic_release(p_request_id BIGINT)
LANGUAGE plpgsql AS $$
DECLARE
    v_estate_id   BIGINT;
    v_req_status  TEXT;
    v_check       TEXT;
    v_asset       RECORD;
    v_claimant_id BIGINT;
    v_notice_id   BIGINT;
    v_wf_id       BIGINT;
BEGIN
    SELECT estate_id, status, certificate_check_outcome
    INTO v_estate_id, v_req_status, v_check
    FROM release_request
    WHERE request_id = p_request_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Release request % not found', p_request_id;
    END IF;
    IF v_req_status <> 'PENDING' OR v_check <> 'PASSED' THEN
        RAISE EXCEPTION 'Release request % is not eligible (status=%, check=%)',
            p_request_id, v_req_status, v_check;
    END IF;

    UPDATE release_request SET status = 'APPROVED' WHERE request_id = p_request_id;
    UPDATE estate_profile  SET status = 'RELEASE_APPROVED' WHERE estate_id = v_estate_id;

    FOR v_asset IN
        SELECT asset_id, documentation_status
        FROM asset
        WHERE estate_id = v_estate_id
        ORDER BY asset_id
    LOOP
        -- PL/pgSQL BEGIN...EXCEPTION creates a native per-asset SAVEPOINT subtransaction
        BEGIN
            SELECT claimant_person_id INTO v_claimant_id
            FROM designation
            WHERE asset_id = v_asset.asset_id
            LIMIT 1;

            IF v_claimant_id IS NULL OR v_asset.documentation_status <> 'READY' THEN
                INSERT INTO asset_release_notice (request_id, asset_id, outcome)
                VALUES (p_request_id, v_asset.asset_id, 'DEFERRED');
            ELSE
                INSERT INTO asset_release_notice (request_id, asset_id, outcome)
                VALUES (p_request_id, v_asset.asset_id, 'RELEASED')
                RETURNING notice_id INTO v_notice_id;

                INSERT INTO workflow (notice_id, rule_id, status)
                VALUES (v_notice_id, 1, 'PENDING')
                RETURNING workflow_id INTO v_wf_id;

                INSERT INTO workflow_permission (workflow_id, claimant_person_id, access_mode)
                VALUES (v_wf_id, v_claimant_id, 'READ_WRITE');

                -- Auto-populate deterministic checklist items from rule_requirement (ADR 0003, 0037)
                INSERT INTO checklist_item (workflow_id, requirement_id, status)
                SELECT v_wf_id,
                       rr.requirement_id,
                       CASE WHEN rr.waiver IS NOT NULL THEN 'WAIVED' ELSE 'PENDING' END
                FROM rule_requirement rr
                WHERE rr.rule_id = 1;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            -- Isolate unexpected per-asset failure without aborting healthy assets
            INSERT INTO asset_release_notice (request_id, asset_id, outcome)
            VALUES (p_request_id, v_asset.asset_id, 'DEFERRED');
        END;
    END LOOP;

    INSERT INTO audit_event (action, actor_ref, target_type, target_ref)
    VALUES ('ATOMIC_RELEASE_EXECUTED', NULL, 'ESTATE_PROFILE', v_estate_id::TEXT);
END;
$$;

-- 4. VIEW 2: Owner Asset Summary
CREATE OR REPLACE VIEW v_owner_asset_summary AS
SELECT
    e.estate_id,
    e.owner_person_id,
    e.status AS estate_status,
    a.asset_id,
    a.asset_type,
    a.account_mask,
    a.documentation_status,
    i.name AS institution_name,
    COALESCE((SELECT SUM(o.ownership_share) FROM ownership_share o WHERE o.asset_id = a.asset_id), 0) AS total_ownership_pct,
    COALESCE((SELECT SUM(n.allocation_pct)  FROM nomination n      WHERE n.asset_id = a.asset_id), 0) AS total_nomination_pct,
    (SELECT COUNT(*) FROM designation d    WHERE d.asset_id = a.asset_id) AS designated_claimants,
    (SELECT COUNT(*) FROM document_asset da WHERE da.asset_id = a.asset_id) AS linked_documents
FROM estate_profile e
JOIN asset a       ON a.estate_id = e.estate_id
JOIN institution i ON i.institution_id = a.institution_id;

-- 5. VIEW 3: Pending Claim Tasks (Claimant Action Queue)
CREATE OR REPLACE VIEW v_pending_claim_tasks AS
SELECT
    wp.claimant_person_id,
    p.display_name AS claimant_name,
    w.workflow_id,
    w.status AS workflow_status,
    a.asset_id,
    a.asset_type,
    a.account_mask,
    i.name AS institution_name,
    ci.item_id,
    ci.status AS item_status,
    rr.required,
    rr.waiver,
    pr.version AS rule_version
FROM workflow_permission wp
JOIN person p               ON p.person_id = wp.claimant_person_id
JOIN workflow w             ON w.workflow_id = wp.workflow_id
JOIN asset_release_notice n ON n.notice_id = w.notice_id
JOIN asset a                ON a.asset_id = n.asset_id
JOIN institution i          ON i.institution_id = a.institution_id
JOIN checklist_item ci      ON ci.workflow_id = w.workflow_id
JOIN rule_requirement rr    ON rr.requirement_id = ci.requirement_id
JOIN process_rule pr        ON pr.rule_id = w.rule_id
WHERE ci.status = 'PENDING';

-- 6. VIEW 4: Audit Activity Report
CREATE OR REPLACE VIEW v_audit_activity_report AS
SELECT
    event_id,
    occurred_at,
    action,
    COALESCE(actor_ref, 'SYSTEM') AS actor_label,
    target_type,
    target_ref
FROM audit_event
ORDER BY event_id DESC;
