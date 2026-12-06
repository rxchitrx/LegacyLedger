-- ============================================================
-- 009: Enforce Estate Freeze on INSERT as well as UPDATE/DELETE (ADR 0015)
-- ============================================================

CREATE OR REPLACE FUNCTION fn_enforce_estate_freeze()
RETURNS TRIGGER AS $$
DECLARE
    v_estate_id BIGINT;
    v_status    TEXT;
    v_asset_id  BIGINT;
BEGIN
    IF TG_TABLE_NAME = 'asset' THEN
        v_estate_id := COALESCE(NEW.estate_id, OLD.estate_id);
    ELSE
        v_asset_id := COALESCE(NEW.asset_id, OLD.asset_id);
        SELECT estate_id INTO v_estate_id
        FROM asset
        WHERE asset_id = v_asset_id;
    END IF;

    SELECT status INTO v_status
    FROM estate_profile
    WHERE estate_id = v_estate_id;

    IF v_status IN ('RELEASE_APPROVED', 'ARCHIVED') THEN
        RAISE EXCEPTION 'Estate % is frozen (%): % on % is not permitted',
            v_estate_id, v_status, TG_OP, TG_TABLE_NAME;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_freeze_asset ON asset;
CREATE TRIGGER trg_freeze_asset
BEFORE INSERT OR UPDATE OR DELETE ON asset
FOR EACH ROW EXECUTE FUNCTION fn_enforce_estate_freeze();

DROP TRIGGER IF EXISTS trg_freeze_ownership ON ownership_share;
CREATE TRIGGER trg_freeze_ownership
BEFORE INSERT OR UPDATE OR DELETE ON ownership_share
FOR EACH ROW EXECUTE FUNCTION fn_enforce_estate_freeze();

DROP TRIGGER IF EXISTS trg_freeze_nomination ON nomination;
CREATE TRIGGER trg_freeze_nomination
BEFORE INSERT OR UPDATE OR DELETE ON nomination
FOR EACH ROW EXECUTE FUNCTION fn_enforce_estate_freeze();

DROP TRIGGER IF EXISTS trg_freeze_designation ON designation;
CREATE TRIGGER trg_freeze_designation
BEFORE INSERT OR UPDATE OR DELETE ON designation
FOR EACH ROW EXECUTE FUNCTION fn_enforce_estate_freeze();
