from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, SecretStr, field_validator
import psycopg
import re

from psycopg import sql

from legacyledger.auth import get_current_user, lock_active_account
from legacyledger.estate import EDITABLE_ESTATE_STATUSES, lock_editable_estate, require_estate_assets
from legacyledger.config import HMAC_KEY
from legacyledger.db import get_pg_conn, make_actor_ref, write_audit
from legacyledger.notifications import alert_transport_status, dispatch_safety_alerts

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


def _clean_optional_note(value):
    if not isinstance(value, str):
        return value
    cleaned = value.strip()
    return cleaned or None


class AssetMetadataIn(BaseModel):
    handoff_note: str | None = Field(None, max_length=1000)
    branch_name: str | None = Field(None, max_length=160)
    value_band: Literal["UNDER_5L", "BETWEEN_5L_15L", "OVER_15L", "UNKNOWN"] | None = None
    maturity_date: date | None = None

    @field_validator("handoff_note", "branch_name", mode="before")
    @classmethod
    def clean_optional_text(cls, value):
        return _clean_optional_note(value)

    @field_validator("maturity_date", mode="before")
    @classmethod
    def require_calendar_date(cls, value):
        if value is not None and not (isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value)):
            raise ValueError("Use a date in YYYY-MM-DD format.")
        return value


class AssetCreateIn(AssetMetadataIn):
    institution_id: int
    asset_type: str = Field(..., min_length=2)
    raw_identifier: str = Field(..., min_length=4, description="Masked on display and hashed at rest")


class AssetUpdateIn(AssetMetadataIn):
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
        lock_active_account(cur, user["account_id"])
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
                   a.asset_type, a.account_mask, a.documentation_status, a.handoff_note,
                   a.branch_name, a.value_band, a.maturity_date,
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
            WHERE p.created_by_owner_id IS NULL OR p.created_by_owner_id = %s
            ORDER BY p.display_name
        """, (user["person_id"],))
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
                INSERT INTO asset (estate_id, institution_id, asset_type, account_mask, identifier_hash,
                                   documentation_status, handoff_note, branch_name, value_band, maturity_date)
                VALUES (%s, %s, %s, %s, encode(hmac(%s, %s, 'sha256'), 'hex'),
                        'INCOMPLETE_DOCUMENTATION', %s, %s, %s, %s)
                RETURNING asset_id, account_mask;
                """,
                (estate_id, payload.institution_id, payload.asset_type, mask, identifier, HMAC_KEY,
                 payload.handoff_note, payload.branch_name, payload.value_band, payload.maturity_date),
            )
            asset_id, saved_mask = cur.fetchone()
            write_audit(cur, "ASSET_CREATED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "created", "asset_id": asset_id, "account_mask": saved_mask}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=exc.diag.message_primary or "The asset change could not be saved.")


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
                    account_mask = COALESCE(%s, account_mask),
                    handoff_note = CASE WHEN %s THEN %s ELSE handoff_note END,
                    branch_name = CASE WHEN %s THEN %s ELSE branch_name END,
                    value_band = CASE WHEN %s THEN %s ELSE value_band END,
                    maturity_date = CASE WHEN %s THEN %s ELSE maturity_date END
                WHERE asset_id = %s;
                """,
                (payload.asset_type, payload.account_mask, "handoff_note" in payload.model_fields_set,
                 payload.handoff_note, "branch_name" in payload.model_fields_set, payload.branch_name,
                 "value_band" in payload.model_fields_set, payload.value_band,
                 "maturity_date" in payload.model_fields_set, payload.maturity_date, asset_id),
            )
            write_audit(cur, "ASSET_UPDATED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
        return {"status": "updated", "asset_id": asset_id}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=exc.diag.message_primary or "The asset change could not be saved.")


def _require_available_people(cur, owner_id: int, *person_ids: int | None):
    ids = {person_id for person_id in person_ids if person_id is not None}
    cur.execute(
        """
        SELECT person_id FROM person WHERE person_id = ANY(%s)
          AND (created_by_owner_id IS NULL OR created_by_owner_id = %s)
        """,
        (list(ids), owner_id),
    )
    if {row[0] for row in cur.fetchall()} != ids:
        raise HTTPException(status_code=404, detail="One or more people were not found in your asset vault.")


@router.post("/assets/{asset_id}/ownership")
def add_ownership_share(asset_id: int, payload: OwnershipShareIn, user: dict = Depends(_require_owner)):
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            require_estate_assets(cur, estate_id, [asset_id])
            _require_available_people(cur, user["person_id"], payload.person_id)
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
        raise HTTPException(status_code=400, detail=exc.diag.message_primary or "The asset change could not be saved.")


@router.post("/assets/{asset_id}/nominations")
def add_nomination(asset_id: int, payload: NominationIn, user: dict = Depends(_require_owner)):
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            require_estate_assets(cur, estate_id, [asset_id])
            _require_available_people(cur, user["person_id"], payload.nominee_person_id, payload.appointee_person_id)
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
        raise HTTPException(status_code=400, detail=exc.diag.message_primary or "The asset change could not be saved.")


@router.post("/assets/{asset_id}/designations")
def add_designation(asset_id: int, payload: DesignationIn, user: dict = Depends(_require_owner)):
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            require_estate_assets(cur, estate_id, [asset_id])
            _require_available_people(cur, user["person_id"], payload.claimant_person_id)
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
        raise HTTPException(status_code=400, detail=exc.diag.message_primary or "The asset change could not be saved.")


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
            _supersede_unassigned_requests(cur, estate_id, actor)
    return {"status": "removed"}


def _supersede_unassigned_requests(cur, estate_id: int, actor: str):
    cur.execute(
        """
        UPDATE release_request r SET status = 'SUPERSEDED'
        WHERE r.estate_id = %s AND r.status = 'PENDING'
          AND NOT EXISTS (
              SELECT 1 FROM designation d JOIN asset a USING (asset_id)
              WHERE a.estate_id = r.estate_id AND d.claimant_person_id = r.claimant_person_id
          )
        RETURNING request_id
        """,
        (estate_id,),
    )
    for (request_id,) in cur.fetchall():
        write_audit(cur, "RELEASE_REQUEST_SUPERSEDED", actor, "RELEASE_REQUEST", str(request_id))


@router.delete("/assets/{asset_id}")
def delete_asset(asset_id: int, user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        estate_id = lock_editable_estate(cur, user["person_id"])
        require_estate_assets(cur, estate_id, [asset_id])
        cur.execute("SELECT 1 FROM asset_release_notice WHERE asset_id = %s", (asset_id,))
        if cur.fetchone():
            raise HTTPException(status_code=409, detail="This asset has release history and cannot be deleted.")
        for table in ("document_asset", "nomination", "ownership_share", "designation", "asset"):
            cur.execute(sql.SQL("DELETE FROM {} WHERE asset_id = %s").format(sql.Identifier(table)), (asset_id,))
        actor = make_actor_ref(user["account_id"])
        _supersede_unassigned_requests(cur, estate_id, actor)
        write_audit(cur, "ASSET_DELETED", actor, "ASSET", str(asset_id))
    return {"status": "deleted", "asset_id": asset_id}


def _remove_asset_person(asset_id, person_id, table, column, action, user):
    with get_pg_conn() as conn, conn.cursor() as cur:
        estate_id = lock_editable_estate(cur, user["person_id"])
        require_estate_assets(cur, estate_id, [asset_id])
        cur.execute(
            sql.SQL("DELETE FROM {} WHERE asset_id = %s AND {} = %s").format(
                sql.Identifier(table), sql.Identifier(column),
            ),
            (asset_id, person_id),
        )
        if not cur.rowcount:
            raise HTTPException(status_code=404, detail="This person is not on the asset record.")
        write_audit(cur, action, make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
    return {"status": "removed"}


@router.delete("/assets/{asset_id}/nominations/{nominee_person_id}")
def remove_nomination(asset_id: int, nominee_person_id: int, user: dict = Depends(_require_owner)):
    return _remove_asset_person(asset_id, nominee_person_id, "nomination", "nominee_person_id", "NOMINATION_REMOVED", user)


@router.delete("/assets/{asset_id}/ownership/{person_id}")
def remove_ownership(asset_id: int, person_id: int, user: dict = Depends(_require_owner)):
    return _remove_asset_person(asset_id, person_id, "ownership_share", "person_id", "OWNERSHIP_SHARE_REMOVED", user)


class InstitutionIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value):
        return value.strip() if isinstance(value, str) else value


class PersonIn(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)
    create_claimant_account: bool = False
    username: str | None = Field(None, max_length=100)
    password: SecretStr | None = None

    @field_validator("display_name", "username", mode="before")
    @classmethod
    def strip_names(cls, value):
        return value.strip() if isinstance(value, str) else value


@router.post("/institutions")
def create_institution(payload: InstitutionIn, user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        lock_editable_estate(cur, user["person_id"])
        # Serialize case variants across different owners without changing existing institution IDs.
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(lower(%s), 17320))", (payload.name,))
        cur.execute(
            "SELECT institution_id, name FROM institution WHERE lower(name) = lower(%s) ORDER BY institution_id LIMIT 1",
            (payload.name,),
        )
        row = cur.fetchone()
        if row is None:
            cur.execute("INSERT INTO institution (name) VALUES (%s) RETURNING institution_id, name", (payload.name,))
            row = cur.fetchone()
            write_audit(cur, "INSTITUTION_CREATED", make_actor_ref(user["account_id"]), "INSTITUTION", str(row[0]))
    return {"institution_id": row[0], "name": row[1]}


@router.post("/people", status_code=201)
def create_person(payload: PersonIn, user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        lock_editable_estate(cur, user["person_id"])
        account_id = None
        role = None
        if payload.create_claimant_account:
            password = payload.password.get_secret_value() if payload.password else ""
            if not payload.username or not 8 <= len(password.encode()) <= 72:
                raise HTTPException(status_code=422, detail="Enter a username and a password between 8 and 72 bytes.")
            if "\x00" in password or "\x00" in payload.username:
                raise HTTPException(status_code=422, detail="Remove invalid characters from the login details.")
            cur.execute(
                """
                INSERT INTO account (username, password_hash, role)
                VALUES (%s, crypt(%s, gen_salt('bf')), 'CLAIMANT')
                ON CONFLICT (username) DO NOTHING RETURNING account_id, role
                """,
                (payload.username, password),
            )
            account = cur.fetchone()
            if not account:
                raise HTTPException(status_code=409, detail="That username is already in use.")
            account_id, role = account
        cur.execute(
            """
            INSERT INTO person (display_name, account_id, created_by_owner_id)
            VALUES (%s, %s, %s) RETURNING person_id
            """,
            (payload.display_name, account_id, user["person_id"]),
        )
        person_id = cur.fetchone()[0]
        write_audit(cur, "PERSON_CREATED", make_actor_ref(user["account_id"]), "PERSON", str(person_id))
    return {"person_id": person_id, "display_name": payload.display_name, "role": role}


class AlertSettingsIn(BaseModel):
    contact_email: str | None = Field(None, max_length=254)
    contact_phone: str | None = Field(None, max_length=30)

    @field_validator("contact_email", "contact_phone", mode="before")
    @classmethod
    def clean_contacts(cls, value):
        return _clean_optional_note(value)

    @field_validator("contact_email")
    @classmethod
    def validate_email(cls, value):
        if value and not re.fullmatch(r"[^\s@<>,;]+@[^\s@<>,;.]+(?:\.[^\s@<>,;.]+)+", value):
            raise ValueError("Enter a valid alert email address.")
        return value

    @field_validator("contact_phone")
    @classmethod
    def validate_phone(cls, value):
        if value and (
            not re.fullmatch(r"\+?[0-9 ()-]+", value) or not 7 <= sum(ch.isdigit() for ch in value) <= 15
        ):
            raise ValueError("Enter a phone number with 7 to 15 digits.")
        return value


@router.get("/alert-settings")
def get_alert_settings(user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT contact_email, contact_phone FROM person WHERE person_id = %s", (user["person_id"],))
        email, phone = cur.fetchone()
    return {"contact_email": email, "contact_phone": phone, **alert_transport_status()}


@router.patch("/alert-settings")
def update_alert_settings(payload: AlertSettingsIn, user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        lock_active_account(cur, user["account_id"])
        cur.execute("SELECT status FROM estate_profile WHERE owner_person_id = %s FOR UPDATE", (user["person_id"],))
        vault = cur.fetchone()
        if vault and vault[0] in ("RELEASE_APPROVED", "ARCHIVED"):
            raise HTTPException(status_code=409, detail="Alert contacts are locked after asset release.")
        cur.execute(
            """
            UPDATE person SET contact_email = CASE WHEN %s THEN %s ELSE contact_email END,
                contact_phone = CASE WHEN %s THEN %s ELSE contact_phone END
            WHERE person_id = %s RETURNING contact_email, contact_phone
            """,
            ("contact_email" in payload.model_fields_set, payload.contact_email,
             "contact_phone" in payload.model_fields_set, payload.contact_phone, user["person_id"]),
        )
        email, phone = cur.fetchone()
        write_audit(cur, "ALERT_SETTINGS_UPDATED", make_actor_ref(user["account_id"]), "PERSON", str(user["person_id"]))
    return {"contact_email": email, "contact_phone": phone, **alert_transport_status()}


@router.post("/alert-settings/test")
def test_safety_alert(user: dict = Depends(_require_owner)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        lock_active_account(cur, user["account_id"])
        cur.execute(
            "SELECT display_name, contact_email, contact_phone FROM person WHERE person_id = %s", (user["person_id"],),
        )
        name, email, phone = cur.fetchone()

    results = dispatch_safety_alerts(
        owner_name=name, contact_email=email, contact_phone=phone, request_id=None,
        claimant_name=None, veto_deadline_at=None, is_test=True,
    )
    with get_pg_conn() as conn, conn.cursor() as cur:
        write_audit(cur, "SAFETY_ALERT_TESTED", make_actor_ref(user["account_id"]), "PERSON", str(user["person_id"]))
    return {"results": results}
