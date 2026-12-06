from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
import psycopg

from legacyledger.auth import get_current_user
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


@router.get("/estate")
def get_owner_estate(user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT estate_id, owner_person_id, status FROM estate_profile WHERE owner_person_id = %s;",
            (user["person_id"],),
        )
        estate_row = cur.fetchone()
        if not estate_row:
            raise HTTPException(status_code=404, detail="Estate profile not found for this owner")
        estate = {"estate_id": estate_row[0], "owner_person_id": estate_row[1], "status": estate_row[2]}

        cur.execute(
            """
            SELECT a.asset_id, a.estate_id, a.institution_id, i.name AS institution_name,
                   a.asset_type, a.account_mask
            FROM asset a
            JOIN institution i ON i.institution_id = a.institution_id
            WHERE a.estate_id = %s
            ORDER BY a.asset_id;
            """,
            (estate["estate_id"],),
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
            (estate["estate_id"],),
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
            (estate["estate_id"],),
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
            (estate["estate_id"],),
        )
        ownership_shares = _rows_to_dicts(cur)

        cur.execute("SELECT institution_id, name FROM institution ORDER BY name;")
        institutions = _rows_to_dicts(cur)

        cur.execute("SELECT person_id, display_name FROM person ORDER BY person_id;")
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
    mask = _mask_identifier(payload.raw_identifier)
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT estate_id, status FROM estate_profile WHERE owner_person_id = %s;",
                (user["person_id"],),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Estate profile not found")
            estate_id, estate_status = row
            if estate_status in ("RELEASE_APPROVED", "ARCHIVED"):
                raise HTTPException(status_code=409, detail=f"Estate {estate_id} is frozen ({estate_status})")

            cur.execute(
                """
                INSERT INTO asset (estate_id, institution_id, asset_type, account_mask, identifier_hash)
                VALUES (%s, %s, %s, %s, encode(hmac(%s, %s, 'sha256'), 'hex'))
                RETURNING asset_id, account_mask;
                """,
                (estate_id, payload.institution_id, payload.asset_type, mask, payload.raw_identifier, HMAC_KEY),
            )
            asset_id, saved_mask = cur.fetchone()
            write_audit(cur, "ASSET_CREATED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "created", "asset_id": asset_id, "account_mask": saved_mask}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())


@router.patch("/assets/{asset_id}")
def update_asset(asset_id: int, payload: AssetUpdateIn, user: dict = Depends(_require_owner)):
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT a.asset_id FROM asset a
                JOIN estate_profile e ON e.estate_id = a.estate_id
                WHERE a.asset_id = %s AND e.owner_person_id = %s;
                """,
                (asset_id, user["person_id"]),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Asset not found in your estate")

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
            cur.execute(
                """
                INSERT INTO nomination (asset_id, nominee_person_id, appointee_person_id, allocation_pct, is_minor)
                VALUES (%s, %s, %s, %s, %s);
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
            cur.execute(
                """
                INSERT INTO designation (asset_id, claimant_person_id, claim_route)
                VALUES (%s, %s, %s);
                """,
                (asset_id, payload.claimant_person_id, payload.claim_route),
            )
            write_audit(cur, "DESIGNATION_ADDED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "created", "asset_id": asset_id, "designation": payload.model_dump()}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())
