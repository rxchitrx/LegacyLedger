BEGIN;

ALTER TABLE estate_profile ADD COLUMN is_demo BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE release_request
    DROP CONSTRAINT release_request_status_check,
    ADD CHECK (status IN ('PENDING', 'APPROVED', 'CANCELLED_BY_VETO', 'SUPERSEDED')),
    ADD COLUMN verification_reference TEXT,
    ADD COLUMN verified_at TIMESTAMPTZ,
    ADD COLUMN demo_verification BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN check_reason TEXT,
    ADD COLUMN certificate_sha256 TEXT;

-- Keep the best active request per estate and preserve the historical rows.
WITH ranked AS (
    SELECT request_id, row_number() OVER (
        PARTITION BY estate_id ORDER BY (certificate_check_outcome = 'PASSED') DESC, request_id DESC
    ) AS position
    FROM release_request WHERE status = 'PENDING'
)
UPDATE release_request r SET status = 'SUPERSEDED'
FROM ranked WHERE r.request_id = ranked.request_id AND ranked.position > 1;

UPDATE release_request
SET veto_started_at = NULL, veto_deadline_at = NULL
WHERE status = 'PENDING';

UPDATE release_request r SET status = 'SUPERSEDED'
FROM estate_profile e
WHERE r.estate_id = e.estate_id AND r.status = 'PENDING'
  AND e.status IN ('RELEASE_APPROVED', 'DISPUTED', 'ARCHIVED');

CREATE UNIQUE INDEX release_one_pending_per_estate ON release_request (estate_id)
    WHERE status = 'PENDING';
CREATE INDEX release_due ON release_request (veto_deadline_at)
    WHERE status = 'PENDING' AND verified_at IS NOT NULL;

UPDATE asset a SET documentation_status = 'INCOMPLETE_DOCUMENTATION'
FROM estate_profile e
WHERE e.estate_id = a.estate_id AND e.status IN ('ACTIVE', 'PENDING_VERIFICATION')
  AND NOT EXISTS (SELECT 1 FROM document_asset da WHERE da.asset_id = a.asset_id);

ALTER TABLE asset_release_notice ADD COLUMN deferred_reason TEXT;
UPDATE asset_release_notice SET deferred_reason = 'This asset was deferred before a reason was recorded.'
WHERE outcome = 'DEFERRED';
ALTER TABLE workflow
    ADD COLUMN dispute_note TEXT,
    ADD COLUMN resolution_note TEXT,
    ADD COLUMN lapse_reason TEXT;
UPDATE workflow_permission wp SET access_mode = 'READ_ONLY'
FROM workflow w WHERE w.workflow_id = wp.workflow_id AND w.status IN ('SETTLED', 'LAPSED', 'WITHDRAWN');
ALTER TABLE process_rule ADD COLUMN asset_class TEXT, ADD COLUMN claim_route TEXT,
    ADD COLUMN is_current BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE rule_requirement ADD COLUMN source_url TEXT CHECK (source_url LIKE 'https://%');
CREATE UNIQUE INDEX process_rule_current_key ON process_rule (asset_class, claim_route)
    WHERE asset_class IS NOT NULL AND is_current;

CREATE FUNCTION fn_claim_asset_class(p_type TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT CASE upper(p_type)
        WHEN 'SAVINGS_ACCOUNT' THEN 'BANK_ACCOUNT'
        WHEN 'CURRENT_ACCOUNT' THEN 'BANK_ACCOUNT'
        WHEN 'FD' THEN 'FIXED_DEPOSIT'
        WHEN 'TERM_DEPOSIT' THEN 'FIXED_DEPOSIT'
        ELSE upper(p_type) END;
$$;

CREATE FUNCTION fn_claim_route(p_route TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT AS $$
    SELECT CASE upper(p_route) WHEN 'STATUTORY_NOMINEE' THEN 'NOMINEE' ELSE upper(p_route) END;
$$;

INSERT INTO process_rule (version, asset_class, claim_route) VALUES
    ('BANK_ACCOUNT-NOMINEE-v1', 'BANK_ACCOUNT', 'NOMINEE'),
    ('BANK_ACCOUNT-LEGAL_HEIR-v1', 'BANK_ACCOUNT', 'LEGAL_HEIR'),
    ('BANK_ACCOUNT-JOINT_HOLDER-v1', 'BANK_ACCOUNT', 'JOINT_HOLDER'),
    ('FIXED_DEPOSIT-NOMINEE-v1', 'FIXED_DEPOSIT', 'NOMINEE'),
    ('FIXED_DEPOSIT-LEGAL_HEIR-v1', 'FIXED_DEPOSIT', 'LEGAL_HEIR'),
    ('FIXED_DEPOSIT-JOINT_HOLDER-v1', 'FIXED_DEPOSIT', 'JOINT_HOLDER'),
    ('MUTUAL_FUND-NOMINEE-v1', 'MUTUAL_FUND', 'NOMINEE'),
    ('MUTUAL_FUND-LEGAL_HEIR-v1', 'MUTUAL_FUND', 'LEGAL_HEIR'),
    ('MUTUAL_FUND-JOINT_HOLDER-v1', 'MUTUAL_FUND', 'JOINT_HOLDER'),
    ('DEMAT_EQUITY-NOMINEE-v1', 'DEMAT_EQUITY', 'NOMINEE'),
    ('DEMAT_EQUITY-LEGAL_HEIR-v1', 'DEMAT_EQUITY', 'LEGAL_HEIR'),
    ('DEMAT_EQUITY-JOINT_HOLDER-v1', 'DEMAT_EQUITY', 'JOINT_HOLDER'),
    ('INSURANCE-NOMINEE-v1', 'INSURANCE', 'NOMINEE'),
    ('INSURANCE-LEGAL_HEIR-v1', 'INSURANCE', 'LEGAL_HEIR'),
    ('PPF_EPF-NOMINEE-v1', 'PPF_EPF', 'NOMINEE'),
    ('PPF_EPF-LEGAL_HEIR-v1', 'PPF_EPF', 'LEGAL_HEIR');

INSERT INTO rule_requirement (rule_id, title, description, required, source_url)
SELECT pr.rule_id, steps.title, steps.description, TRUE, steps.url
FROM process_rule pr
JOIN (VALUES
    ('BANK_ACCOUNT', 'Request the bank’s deceased-depositor claim form', 'https://rbi.org.in/scripts/NotificationUser.aspx?Id=13140&Mode=0'),
    ('FIXED_DEPOSIT', 'Confirm the term deposit payout or early withdrawal route', 'https://rbi.org.in/scripts/NotificationUser.aspx?Id=13140&Mode=0'),
    ('MUTUAL_FUND', 'Get the current unit transmission form from the AMC or transfer agent', 'https://www.amfiindia.com/investor/become-mf-distributor?zoneName=deathOfUnitHolder'),
    ('DEMAT_EQUITY', 'Request transmission instructions from the depository participant', 'https://www.sebi.gov.in/legal/circulars/jul-2026/ease-of-doing-investment-and-ease-of-doing-business-simplification-and-standardisation-of-the-framework-for-transmission-of-securities_103030.html'),
    ('INSURANCE', 'Notify the insurer using the policy number and request its death claim form', 'https://www.licindia.in/en/web/guest/download-forms'),
    ('PPF_EPF', 'Identify whether the account is PPF or EPF before choosing a claim form', 'https://www.nsiindia.gov.in/writereaddata/SchemeRules/PublicProvidentFundSchemeRule.pdf#page=5')
) AS asset(asset_class, first_step, url) ON asset.asset_class = pr.asset_class
JOIN (VALUES
    ('NOMINEE', 'Confirm your recorded nomination and identity documents', 'Check the institution’s nomination record and ask what identification or guardian documents it needs.'),
    ('LEGAL_HEIR', 'Confirm the estate or heirship documents the institution needs', 'Ask which route applies to your case, especially where there is no nominee, a will exists, or there are competing claims.'),
    ('JOINT_HOLDER', 'Confirm your joint holding and survivorship instructions', 'Ask the institution for its surviving-holder form and confirm how the account mandate affects the claim.')
) AS route(claim_route, title, description) ON route.claim_route = pr.claim_route
CROSS JOIN LATERAL (VALUES
    (1, asset.first_step, 'Use the current form and confirm the submission channel with the institution.', asset.url),
    (2, 'Prepare the death certificate and claimant identification', 'Check which originals, copies or attestations the institution accepts.', asset.url),
    (3, route.title, route.description, asset.url)
) AS steps(position, title, description, url)
ORDER BY pr.rule_id, steps.position;

-- EPF has a separate institution and set of forms from PPF.
INSERT INTO rule_requirement (rule_id, title, description, required, source_url)
SELECT pr.rule_id, 'If this is EPF, use the EPFO death claim forms',
       'Check Form 20 for provident fund, Form 10D for survivor pension and Form 5IF for EDLI when applicable.',
       FALSE, 'https://www.epfindia.gov.in/site_docs/PDFs/EPFOUnifiedPortal/Manual_CompositeClaimForm_New.pdf'
FROM process_rule pr
WHERE pr.asset_class = 'PPF_EPF'
  AND NOT EXISTS (SELECT 1 FROM rule_requirement rr WHERE rr.rule_id = pr.rule_id AND rr.title = 'If this is EPF, use the EPFO death claim forms');

-- Statutory nominee waives succession certificate / probate on commercial bank accounts (RBI Directions, ADR 0037).
INSERT INTO rule_requirement (rule_id, title, description, required, waiver, source_url)
SELECT pr.rule_id, 'Succession certificate or probate (waived for registered nominee)',
       'Waived automatically by process rule when a valid nominee is recorded and no court restraint exists.',
       FALSE, 'Registered nominee present',
       'https://rbi.org.in/scripts/NotificationUser.aspx?Id=13140&Mode=0'
FROM process_rule pr
WHERE pr.asset_class = 'BANK_ACCOUNT' AND pr.claim_route = 'NOMINEE'
  AND NOT EXISTS (SELECT 1 FROM rule_requirement rr WHERE rr.rule_id = pr.rule_id AND rr.waiver IS NOT NULL);

CREATE OR REPLACE VIEW v_authorized_claimant_assets AS
SELECT wp.claimant_person_id, p.display_name AS claimant_name, a.asset_id, a.asset_type,
       a.account_mask, i.name AS institution_name, w.workflow_id, w.status AS workflow_status, wp.access_mode
FROM workflow_permission wp
JOIN person p ON p.person_id = wp.claimant_person_id
JOIN workflow w ON w.workflow_id = wp.workflow_id
JOIN asset_release_notice n ON n.notice_id = w.notice_id
JOIN release_request r ON r.request_id = n.request_id
JOIN estate_profile e ON e.estate_id = r.estate_id
JOIN asset a ON a.asset_id = n.asset_id AND a.estate_id = e.estate_id
JOIN institution i ON i.institution_id = a.institution_id
WHERE r.status = 'APPROVED' AND n.outcome = 'RELEASED' AND e.status IN ('RELEASE_APPROVED', 'ARCHIVED');

CREATE OR REPLACE PROCEDURE sp_execute_atomic_release(p_request_id BIGINT)
LANGUAGE plpgsql AS $$
DECLARE
    v_estate estate_profile%ROWTYPE;
    v_request release_request%ROWTYPE;
    v_asset RECORD;
    v_claim RECORD;
    v_notice BIGINT;
    v_workflow BIGINT;
    v_reason TEXT;
BEGIN
    SELECT e.* INTO v_estate FROM estate_profile e
    JOIN release_request r ON r.estate_id = e.estate_id
    WHERE r.request_id = p_request_id FOR UPDATE OF e;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Release request not found';
    END IF;
    SELECT * INTO v_request FROM release_request WHERE request_id = p_request_id FOR UPDATE;
    IF v_request.status <> 'PENDING' OR v_estate.status <> 'PENDING_VERIFICATION'
       OR v_request.certificate_check_outcome <> 'PASSED'
       OR v_request.verified_at IS NULL OR v_request.veto_deadline_at IS NULL
       OR v_request.veto_deadline_at > clock_timestamp()
       OR (v_request.demo_verification AND NOT v_estate.is_demo)
       OR (NOT v_request.demo_verification AND v_request.verification_reference IS NULL) THEN
        RETURN;
    END IF;

    FOR v_asset IN SELECT * FROM asset WHERE estate_id = v_estate.estate_id ORDER BY asset_id LOOP
        BEGIN
            v_reason := CASE
                WHEN NOT EXISTS (SELECT 1 FROM designation WHERE asset_id = v_asset.asset_id)
                    THEN 'No claimant was assigned before release.'
                WHEN v_asset.documentation_status <> 'READY'
                    THEN 'Supporting documents are incomplete.'
                WHEN EXISTS (
                    SELECT 1 FROM designation d
                    LEFT JOIN process_rule pr ON pr.asset_class = fn_claim_asset_class(v_asset.asset_type)
                        AND pr.claim_route = fn_claim_route(d.claim_route) AND pr.is_current
                    WHERE d.asset_id = v_asset.asset_id AND pr.rule_id IS NULL
                ) THEN 'There is no checklist for the recorded claim route.'
                END;
            INSERT INTO asset_release_notice (request_id, asset_id, outcome, deferred_reason)
            VALUES (p_request_id, v_asset.asset_id,
                CASE WHEN v_reason IS NULL THEN 'RELEASED' ELSE 'DEFERRED' END, v_reason)
            RETURNING notice_id INTO v_notice;
            IF v_reason IS NULL THEN
                FOR v_claim IN
                    SELECT d.claimant_person_id, pr.rule_id FROM designation d
                    JOIN process_rule pr ON pr.asset_class = fn_claim_asset_class(v_asset.asset_type)
                        AND pr.claim_route = fn_claim_route(d.claim_route) AND pr.is_current
                    WHERE d.asset_id = v_asset.asset_id
                LOOP
                    INSERT INTO workflow (notice_id, rule_id) VALUES (v_notice, v_claim.rule_id)
                    RETURNING workflow_id INTO v_workflow;
                    INSERT INTO workflow_permission (workflow_id, claimant_person_id, access_mode)
                    VALUES (v_workflow, v_claim.claimant_person_id, 'READ_WRITE');
                    INSERT INTO checklist_item (workflow_id, requirement_id, status)
                    SELECT v_workflow, rr.requirement_id,
                           CASE WHEN rr.waiver IS NOT NULL THEN 'WAIVED' ELSE 'PENDING' END
                    FROM rule_requirement rr WHERE rr.rule_id = v_claim.rule_id;
                END LOOP;
            END IF;
        EXCEPTION WHEN OTHERS THEN
            INSERT INTO asset_release_notice (request_id, asset_id, outcome, deferred_reason)
            VALUES (p_request_id, v_asset.asset_id, 'DEFERRED', 'The system could not create the claim workflow.');
        END;
    END LOOP;

    UPDATE release_request SET status = 'APPROVED' WHERE request_id = p_request_id;
    UPDATE estate_profile SET status = 'RELEASE_APPROVED' WHERE estate_id = v_estate.estate_id;
    INSERT INTO audit_event (action, target_type, target_ref)
    VALUES ('ATOMIC_RELEASE_EXECUTED', 'ESTATE_PROFILE', v_estate.estate_id::TEXT);
END;
$$;

COMMIT;
