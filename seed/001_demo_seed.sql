-- 1. Seeded Accounts (salted bcrypt hashes via pgcrypto)
--    arjun.owner    / owner_demo_pass    -> RELEASE_APPROVED (frozen) estate for Claimant & Freeze demo
--    meera.claimant / claimant_demo_pass -> Claimant with released workflows & ability to file new requests
--    priya.owner    / owner_demo_pass    -> ACTIVE (editable) estate for Owner CRUD, OCR, and live Veto demo
INSERT INTO account (username, password_hash, role) VALUES
    ('arjun.owner',    crypt('owner_demo_pass',    gen_salt('bf')), 'OWNER'),
    ('meera.claimant', crypt('claimant_demo_pass', gen_salt('bf')), 'CLAIMANT'),
    ('priya.owner',    crypt('owner_demo_pass',    gen_salt('bf')), 'OWNER');

-- 2. People (Owner 1, Adult Claimant/Nominee, Minor Nominee, Owner 2)
INSERT INTO person (account_id, display_name) VALUES
    (1, 'Arjun Rao'),
    (2, 'Meera Rao'),
    (NULL, 'Rohan Rao (Minor)'),
    (3, 'Priya Nair');

-- 3. Estate Profiles (1 estate per owner)
INSERT INTO estate_profile (owner_person_id, status, is_demo) VALUES
    (1, 'ACTIVE', TRUE),
    (4, 'ACTIVE', TRUE);

-- 4. Institutions
INSERT INTO institution (name) VALUES
    ('HDFC Bank Ltd.'),
    ('CAMS / HDFC Mutual Fund'),
    ('State Bank of India'),
    ('LIC of India');

-- 5. Assets (masked + keyed HMAC-SHA-256 hash via pgcrypto)
INSERT INTO asset (estate_id, institution_id, asset_type, account_mask, identifier_hash) VALUES
    (1, 1, 'BANK_ACCOUNT', 'XXXX-XXXX-4821',
     encode(hmac('HDFC-4821-SYNTHETIC', 'demo_local_hmac_key', 'sha256'), 'hex')),
    (1, 2, 'MUTUAL_FUND',  'XXXX-9912',
     encode(hmac('CAMS-9912-SYNTHETIC', 'demo_local_hmac_key', 'sha256'), 'hex')),
    (2, 1, 'BANK_ACCOUNT', 'XXXX-XXXX-7771',
     encode(hmac('PRIYA-7771-SYNTHETIC', 'demo_local_hmac_key', 'sha256'), 'hex'));

UPDATE asset SET documentation_status = 'INCOMPLETE_DOCUMENTATION' WHERE estate_id = 2;

-- 6. Designations & Ownership Shares
INSERT INTO designation (asset_id, claimant_person_id, claim_route) VALUES
    (1, 2, 'STATUTORY_NOMINEE'),
    (2, 2, 'STATUTORY_NOMINEE'),
    (3, 2, 'STATUTORY_NOMINEE');

INSERT INTO ownership_share (asset_id, person_id, ownership_share) VALUES
    (1, 1, 100.00),
    (2, 1, 100.00),
    (3, 4, 100.00);

-- 7. Nominations on Asset 1: 60% (Meera) + 40% (Rohan, minor with Meera as appointee) = 100%
INSERT INTO nomination (asset_id, nominee_person_id, appointee_person_id, allocation_pct, is_minor) VALUES
    (1, 2, NULL, 60.00, FALSE),
    (1, 3, 2,    40.00, TRUE);

-- 8. Document, Release Request, Notice, Rule, Workflow & Permission
INSERT INTO document (uploader_person_id, document_type) VALUES
    (2, 'DEATH_CERTIFICATE'),
    (1, 'BANK_STATEMENT'),
    (1, 'MUTUAL_FUND_CAS'),
    (1, 'NOMINATION_FORM');

INSERT INTO document_asset (document_id, asset_id) VALUES
    (2, 1), (3, 2), (4, 1);

INSERT INTO release_request (
    claimant_person_id, estate_id, certificate_document_id,
    status, certificate_check_outcome, veto_started_at, veto_deadline_at
) VALUES (
    2, 1, 1, 'APPROVED', 'PASSED', NOW() - INTERVAL '5 minutes', NOW() - INTERVAL '3 minutes'
);

INSERT INTO notification (request_id, channel, status) VALUES
    (1, 'IN_APP', 'DELIVERED'),
    (1, 'EMAIL', 'SIMULATED_LOGGED'),
    (1, 'WHATSAPP', 'SIMULATED_LOGGED');

INSERT INTO asset_release_notice (request_id, asset_id, outcome) VALUES
    (1, 1, 'RELEASED'),
    (1, 2, 'RELEASED');

INSERT INTO workflow (notice_id, rule_id, status)
SELECT n.notice_id, pr.rule_id, CASE WHEN a.asset_type = 'BANK_ACCOUNT' THEN 'IN_PROGRESS' ELSE 'PENDING' END
FROM asset_release_notice n JOIN asset a USING (asset_id)
JOIN process_rule pr ON pr.asset_class = a.asset_type AND pr.claim_route = 'NOMINEE' AND pr.is_current
ORDER BY n.notice_id;

INSERT INTO workflow_permission (workflow_id, claimant_person_id, access_mode)
SELECT workflow_id, 2, 'READ_WRITE' FROM workflow ORDER BY workflow_id;

INSERT INTO checklist_item (workflow_id, requirement_id, status)
SELECT w.workflow_id, rr.requirement_id,
       CASE WHEN rr.waiver IS NOT NULL THEN 'WAIVED' ELSE 'PENDING' END
FROM workflow w JOIN rule_requirement rr USING (rule_id)
ORDER BY w.workflow_id, rr.requirement_id;

-- 9. Freeze the released estate only after its assets and relationships exist.
UPDATE estate_profile SET status = 'RELEASE_APPROVED' WHERE estate_id = 1;

-- 10. Initial Audit Event
INSERT INTO audit_event (action, actor_ref, target_type, target_ref) VALUES
    ('ESTATE_RELEASE_APPROVED', NULL, 'ESTATE_PROFILE', '1');
