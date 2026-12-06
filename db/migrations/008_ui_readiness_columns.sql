-- ============================================================
-- 008: UI-Readiness Columns (Correction Notes & Checklist Labels)
-- ============================================================

-- 1. Persist claimant correction text on correction (ADR 0028)
ALTER TABLE correction
    ADD COLUMN IF NOT EXISTS proposed_note TEXT NOT NULL DEFAULT '';

-- 2. Human-readable labels on rule_requirement for UI checklists
ALTER TABLE rule_requirement
    ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT 'Claim Requirement',
    ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';

UPDATE rule_requirement
SET title = 'Certified Death Certificate & Claim Form (Annexure-A)',
    description = 'Submit attested death certificate along with the bank claim form and claimant KYC.'
WHERE requirement_id = 1 AND title = 'Claim Requirement';

UPDATE rule_requirement
SET title = 'Indemnity Bond (Threshold < Rs 5L)',
    description = 'Required only when deposit balance exceeds simplified RBI threshold; automatically waived below threshold.'
WHERE requirement_id = 2 AND title = 'Claim Requirement';
