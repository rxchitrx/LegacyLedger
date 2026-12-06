from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
import psycopg
import re

from legacyledger.auth import get_current_user
from legacyledger.estate import EDITABLE_ESTATE_STATUSES, lock_editable_estate, require_estate_assets
from legacyledger.config import HMAC_KEY
from legacyledger.db import get_pg_conn, make_actor_ref, write_audit

router = APIRouter(prefix="/owner", tags=["Owner Portal"])


def _require_owner(user: dict = Depends(get_current_user)) -> dict:
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can access this resource")
    return user


def _mask_identifier(raw: str) -> str:
    cleaned = raw.strip()
    if len(cleaned) <= 4:
        return f"XXXX-{cleaned}"
    return f"XXXX-XXXX-{cleaned[-4:]}"


class AssetCreateIn(BaseModel):
    institution_id: int
    asset_type: str = Field(..., min_length=2)
    raw_identifier: str = Field(..., min_length=4, description="Masked on display; hashed via pgcrypto HMAC-SHA-256")


class AssetUpdateIn(BaseModel):
    asset_type: str | None = None
    account_mask: str | None = None


class OwnershipShareIn(BaseModel):
    person_id: int
    ownership_share: float = Field(..., gt=0, le=100)


class NominationIn(BaseModel):
    nominee_person_id: int
    appointee_person_id: int | None = None
    allocation_pct: float = Field(..., gt=0, le=100)
    is_minor: bool = False


class DesignationIn(BaseModel):
    claimant_person_id: int
    claim_route: str = Field(..., min_length=2)


def _rows_to_dicts(cur) -> list[dict]:
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


@router.post("/estate")
def setup_estate(user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO estate_profile (owner_person_id) VALUES (%s) "
            "ON CONFLICT (owner_person_id) DO NOTHING RETURNING estate_id",
            (user["person_id"],),
        )
        row = cur.fetchone()
        if row:
            write_audit(cur, "ESTATE_CREATED", make_actor_ref(user["account_id"]), "ESTATE_PROFILE", str(row[0]))
    return get_owner_estate(user)


@router.get("/estate")
def get_owner_estate(user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT estate_id, owner_person_id, status FROM estate_profile WHERE owner_person_id = %s;",
            (user["person_id"],),
        )
        estate_row = cur.fetchone()
        estate = None
        estate_id = None
        if estate_row:
            estate_id, owner_person_id, status = estate_row
            estate = {
                "estate_id": estate_id,
                "owner_person_id": owner_person_id,
                "status": status,
                "can_edit": status in EDITABLE_ESTATE_STATUSES,
            }

        cur.execute(
            """
            SELECT a.asset_id, a.estate_id, a.institution_id, i.name AS institution_name,
                   a.asset_type, a.account_mask, a.documentation_status,
                   EXISTS (SELECT 1 FROM document_asset da WHERE da.asset_id = a.asset_id) AS has_documents,
                   EXISTS (SELECT 1 FROM designation d WHERE d.asset_id = a.asset_id) AS has_claimant,
                   EXISTS (
                       SELECT 1 FROM designation d
                       WHERE d.asset_id = a.asset_id AND fn_claim_route(d.claim_route) = 'NOMINEE'
                         AND NOT EXISTS (
                             SELECT 1 FROM nomination n WHERE n.asset_id = a.asset_id
                               AND (n.nominee_person_id = d.claimant_person_id
                                    OR n.appointee_person_id = d.claimant_person_id)
                         )
                   ) AS missing_nomination_detail,
                   EXISTS (
                       SELECT 1 FROM designation d WHERE d.asset_id = a.asset_id AND NOT EXISTS (
                           SELECT 1 FROM process_rule pr WHERE pr.asset_class = fn_claim_asset_class(a.asset_type)
                             AND pr.claim_route = fn_claim_route(d.claim_route) AND pr.is_current
                       )
                   ) AS missing_checklist
            FROM asset a
            JOIN institution i ON i.institution_id = a.institution_id
            WHERE a.estate_id = %s
            ORDER BY a.asset_id;
            """,
            (estate_id,),
        )
        assets = _rows_to_dicts(cur)

        cur.execute(
            """
            SELECT n.asset_id, n.nominee_person_id, p1.display_name AS nominee_name,
                   n.appointee_person_id, p2.display_name AS appointee_name,
                   n.allocation_pct, n.is_minor
            FROM nomination n
            JOIN asset a ON a.asset_id = n.asset_id
            JOIN person p1 ON p1.person_id = n.nominee_person_id
            LEFT JOIN person p2 ON p2.person_id = n.appointee_person_id
            WHERE a.estate_id = %s
            ORDER BY n.asset_id, n.nominee_person_id;
            """,
            (estate_id,),
        )
        nominations = _rows_to_dicts(cur)

        cur.execute(
            """
            SELECT d.asset_id, d.claimant_person_id, p.display_name AS claimant_name, d.claim_route
            FROM designation d
            JOIN asset a ON a.asset_id = d.asset_id
            JOIN person p ON p.person_id = d.claimant_person_id
            WHERE a.estate_id = %s
            ORDER BY d.asset_id;
            """,
            (estate_id,),
        )
        designations = _rows_to_dicts(cur)

        cur.execute(
            """
            SELECT o.asset_id, o.person_id, p.display_name, o.ownership_share
            FROM ownership_share o
            JOIN asset a ON a.asset_id = o.asset_id
            JOIN person p ON p.person_id = o.person_id
            WHERE a.estate_id = %s
            ORDER BY o.asset_id;
            """,
            (estate_id,),
        )
        ownership_shares = _rows_to_dicts(cur)

        cur.execute("SELECT institution_id, name FROM institution ORDER BY name;")
        institutions = _rows_to_dicts(cur)

        cur.execute("""
            SELECT p.person_id, p.display_name, a.role
            FROM person p LEFT JOIN account a USING (account_id)
            ORDER BY p.display_name
        """)
        people = _rows_to_dicts(cur)

        return {
            "estate": estate,
            "assets": assets,
            "nominations": nominations,
            "designations": designations,
            "ownership_shares": ownership_shares,
            "institutions": institutions,
            "people": people,
        }


@router.post("/assets")
def create_asset(payload: AssetCreateIn, user: dict = Depends(_require_owner)):
    identifier = payload.raw_identifier.strip()
    if len(identifier) < 4:
        raise HTTPException(status_code=422, detail="Enter a complete account identifier.")
    mask = _mask_identifier(identifier)
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])

            cur.execute(
                """
                INSERT INTO asset (estate_id, institution_id, asset_type, account_mask, identifier_hash, documentation_status)
                VALUES (%s, %s, %s, %s, encode(hmac(%s, %s, 'sha256'), 'hex'), 'INCOMPLETE_DOCUMENTATION')
                RETURNING asset_id, account_mask;
                """,
                (estate_id, payload.institution_id, payload.asset_type, mask, identifier, HMAC_KEY),
            )
            asset_id, saved_mask = cur.fetchone()
            write_audit(cur, "ASSET_CREATED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "created", "asset_id": asset_id, "account_mask": saved_mask}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())


@router.patch("/assets/{asset_id}")
def update_asset(asset_id: int, payload: AssetUpdateIn, user: dict = Depends(_require_owner)):
    if payload.account_mask is not None and not re.fullmatch(r"(?:XXXX-){1,3}[A-Za-z0-9]{1,4}", payload.account_mask):
        raise HTTPException(status_code=422, detail="Keep the account identifier masked and show only the last four characters.")
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            require_estate_assets(cur, estate_id, [asset_id])

            if payload.asset_type is not None:
                cur.execute(
                    """
                    SELECT 1 FROM designation d
                    WHERE d.asset_id = %s AND NOT EXISTS (
                        SELECT 1 FROM process_rule pr
                        WHERE pr.asset_class = fn_claim_asset_class(%s)
                          AND pr.claim_route = fn_claim_route(d.claim_route)
                          AND pr.is_current
                    )
                    """,
                    (asset_id, payload.asset_type),
                )
                if cur.fetchone():
                    raise HTTPException(
                        status_code=409,
                        detail="Remove or update incompatible claimant routes before changing this asset's type.",
                    )

            cur.execute(
                """
                UPDATE asset
                SET asset_type = COALESCE(%s, asset_type),
                    account_mask = COALESCE(%s, account_mask)
                WHERE asset_id = %s;
                """,
                (payload.asset_type, payload.account_mask, asset_id),
            )
            write_audit(cur, "ASSET_UPDATED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "updated", "asset_id": asset_id}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())


@router.post("/assets/{asset_id}/ownership")
def add_ownership_share(asset_id: int, payload: OwnershipShareIn, user: dict = Depends(_require_owner)):
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            require_estate_assets(cur, estate_id, [asset_id])
            cur.execute(
                """
                INSERT INTO ownership_share (asset_id, person_id, ownership_share)
                VALUES (%s, %s, %s);
                """,
                (asset_id, payload.person_id, payload.ownership_share),
            )
            write_audit(cur, "OWNERSHIP_SHARE_ADDED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "created", "asset_id": asset_id, "ownership": payload.model_dump()}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())


@router.post("/assets/{asset_id}/nominations")
def add_nomination(asset_id: int, payload: NominationIn, user: dict = Depends(_require_owner)):
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            require_estate_assets(cur, estate_id, [asset_id])
            cur.execute(
                """
                INSERT INTO nomination (asset_id, nominee_person_id, appointee_person_id, allocation_pct, is_minor)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (asset_id, nominee_person_id) DO UPDATE SET
                    appointee_person_id = EXCLUDED.appointee_person_id,
                    allocation_pct = EXCLUDED.allocation_pct, is_minor = EXCLUDED.is_minor;
                """,
                (
                    asset_id,
                    payload.nominee_person_id,
                    payload.appointee_person_id,
                    payload.allocation_pct,
                    payload.is_minor,
                ),
            )
            write_audit(cur, "NOMINATION_ADDED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "created", "asset_id": asset_id, "nomination": payload.model_dump()}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())


@router.post("/assets/{asset_id}/designations")
def add_designation(asset_id: int, payload: DesignationIn, user: dict = Depends(_require_owner)):
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            require_estate_assets(cur, estate_id, [asset_id])
            cur.execute(
                "SELECT 1 FROM person p JOIN account a USING (account_id) "
                "WHERE p.person_id = %s AND a.role = 'CLAIMANT'",
                (payload.claimant_person_id,),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=422, detail="Choose a claimant account.")
            cur.execute(
                """
                SELECT 1 FROM asset a JOIN process_rule pr ON pr.asset_class = fn_claim_asset_class(a.asset_type)
                WHERE a.asset_id = %s AND pr.claim_route = fn_claim_route(%s) AND pr.is_current
                """,
                (asset_id, payload.claim_route),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=422, detail="Choose a claim route supported for this asset.")
            cur.execute(
                """
                INSERT INTO designation (asset_id, claimant_person_id, claim_route)
                VALUES (%s, %s, %s)
                ON CONFLICT (asset_id, claimant_person_id) DO UPDATE SET claim_route = EXCLUDED.claim_route;
                """,
                (asset_id, payload.claimant_person_id, payload.claim_route),
            )
            write_audit(cur, "DESIGNATION_ADDED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "created", "asset_id": asset_id, "designation": payload.model_dump()}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())


@router.delete("/assets/{asset_id}/designations/{claimant_id}")
def remove_designation(asset_id: int, claimant_id: int, user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        estate_id = lock_editable_estate(cur, user["person_id"])
        require_estate_assets(cur, estate_id, [asset_id])
        cur.execute(
            "DELETE FROM designation WHERE asset_id = %s AND claimant_person_id = %s",
            (asset_id, claimant_id),
        )
        if cur.rowcount:
            actor = make_actor_ref(user["account_id"])
            write_audit(cur, "DESIGNATION_REMOVED", actor, "ASSET", str(asset_id))
            cur.execute(
                """
                UPDATE release_request r SET status = 'SUPERSEDED'
                WHERE r.estate_id = %s AND r.claimant_person_id = %s AND r.status = 'PENDING'
                  AND NOT EXISTS (
                      SELECT 1 FROM designation d JOIN asset a USING (asset_id)
                      WHERE a.estate_id = r.estate_id AND d.claimant_person_id = r.claimant_person_id
                  )
                RETURNING request_id
                """,
                (estate_id, claimant_id),
            )
            for (request_id,) in cur.fetchall():
                write_audit(cur, "RELEASE_REQUEST_SUPERSEDED", actor, "RELEASE_REQUEST", str(request_id))
    return {"status": "removed"}
