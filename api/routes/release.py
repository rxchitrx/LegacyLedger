from datetime import datetime, timezone
import hashlib
import logging
from pathlib import Path

import psycopg
from pymongo.errors import PyMongoError
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile

from legacyledger.auth import get_current_user, lock_active_account
from legacyledger.config import DEMO_AUTO_VERIFY, VETO_WINDOW_SECONDS
from legacyledger.db import get_mongo_db, get_pg_conn, make_actor_ref, write_audit
from legacyledger.extraction.extractor import CERTIFICATE_EXTENSIONS, MAX_UPLOAD_BYTES, check_death_certificate
from legacyledger.notifications import IN_APP_DELIVERY_DETAIL, dispatch_safety_alerts
from legacyledger.storage.metadata import latest_file_versions
from legacyledger.storage.vault import delete_object, encrypt_and_store

router = APIRouter(tags=["Release & Owner Veto"])
log = logging.getLogger(__name__)


@router.get("/claimant/estates")
def list_estates_for_claimant(user: dict = Depends(get_current_user)):
    """Lists estates where this claimant is designated (for the Release Request estate picker)."""
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can list asset owners")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT DISTINCT e.estate_id, p.display_name AS owner_name, e.status, e.is_demo
            FROM estate_profile e
            JOIN person p ON p.person_id = e.owner_person_id
            JOIN asset a ON a.estate_id = e.estate_id
            JOIN designation d ON d.asset_id = a.asset_id
            WHERE d.claimant_person_id = %s
            ORDER BY e.estate_id;
            """,
            (user["person_id"],),
        )
        return [
            {"estate_id": r[0], "owner_name": r[1], "status": r[2], "demo_release_enabled": r[3] and DEMO_AUTO_VERIFY}
            for r in cur.fetchall()
        ]


@router.get("/claimant/release-requests")
def list_claimant_release_requests(user: dict = Depends(get_current_user)):
    """Allows claimants to track certificate check outcomes and active veto countdowns."""
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can view their release requests")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT r.request_id, r.estate_id, p.display_name AS owner_name,
                   r.status, r.certificate_check_outcome,
                   r.veto_started_at, r.veto_deadline_at, r.verified_at, r.check_reason, (r.certificate_sha256 IS NOT NULL) AS has_current_certificate
            FROM release_request r
            JOIN estate_profile e ON e.estate_id = r.estate_id
            JOIN person p ON p.person_id = e.owner_person_id
            WHERE r.claimant_person_id = %s
            ORDER BY r.request_id DESC;
            """,
            (user["person_id"],),
        )
        cols = [d[0] for d in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]


def _claimant_estate(cur, estate_id: int, claimant_id: int, *, lock: bool = False):
    if lock:
        cur.execute("SELECT estate_id FROM estate_profile WHERE estate_id = %s FOR UPDATE", (estate_id,))
    sql = """
        SELECT e.status, p.display_name, e.is_demo
        FROM estate_profile e JOIN person p ON p.person_id = e.owner_person_id
        WHERE e.estate_id = %s AND EXISTS (
            SELECT 1 FROM asset a JOIN designation d ON d.asset_id = a.asset_id
            WHERE a.estate_id = e.estate_id AND d.claimant_person_id = %s
        )
    """
    cur.execute(sql, (estate_id, claimant_id))
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Asset vault not found.")
    return row


def _start_demo_window(cur, request_id: int, estate_id: int, background_tasks: BackgroundTasks):
    cur.execute(
        """
        UPDATE release_request
        SET verified_at = NOW(), demo_verification = TRUE,
            veto_started_at = NOW(), veto_deadline_at = NOW() + %s * INTERVAL '1 second'
        WHERE request_id = %s
        RETURNING veto_started_at, veto_deadline_at
        """,
        (VETO_WINDOW_SECONDS, request_id),
    )
    window = cur.fetchone()
    cur.execute("UPDATE estate_profile SET status = 'PENDING_VERIFICATION' WHERE estate_id = %s", (estate_id,))
    cur.execute(
        """
        INSERT INTO notification (request_id, channel, status, delivery_detail)
        VALUES (%s, 'IN_APP', 'DELIVERED', %s)
        """,
        (request_id, IN_APP_DELIVERY_DETAIL),
    )
    background_tasks.add_task(_deliver_release_alerts, request_id, window[1])
    return window


def _deliver_release_alerts(request_id: int, deadline):
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT owner.display_name, owner.contact_email, owner.contact_phone,
                       claimant.display_name, owner.account_id
                FROM release_request r JOIN estate_profile e USING (estate_id)
                JOIN person owner ON owner.person_id = e.owner_person_id
                JOIN person claimant ON claimant.person_id = r.claimant_person_id
                WHERE r.request_id = %s
                """,
                (request_id,),
            )
            owner, email, phone, claimant, account_id = cur.fetchone()
        attempted_at = datetime.now(timezone.utc)
        outcomes = dispatch_safety_alerts(
            owner_name=owner, contact_email=email, contact_phone=phone, request_id=request_id,
            claimant_name=claimant, veto_deadline_at=deadline,
        )
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT is_erased FROM account WHERE account_id = %s FOR SHARE", (account_id,))
            erased = cur.fetchone()
            external = [row for row in outcomes if row["channel"] != "IN_APP"]
            if erased and erased[0]:
                for row in external:
                    if row["channel"] == "EMAIL" and row["status"] == "DELIVERED":
                        row["delivery_detail"] = "Sent via SMTP"
            cur.executemany(
                """
                INSERT INTO notification (request_id, channel, status, delivery_detail, attempted_at)
                VALUES (%s, %s, %s, %s, %s)
                """,
                [(request_id, row["channel"], row["status"], row["delivery_detail"], attempted_at) for row in external],
            )
    except psycopg.Error:
        log.exception("Could not record safety alerts for release request %s", request_id)


@router.post("/claimant/release-requests")
def submit_release_request(
    background_tasks: BackgroundTasks,
    estate_id: int = Form(...),
    certificate: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can file release requests.")

    filename = certificate.filename or "death_certificate.pdf"
    raw_bytes = certificate.file.read(MAX_UPLOAD_BYTES + 1)
    if not raw_bytes or len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=422, detail="Upload a non-empty file of 10 MB or less.")
    if Path(filename).suffix.lower() not in CERTIFICATE_EXTENSIONS:
        raise HTTPException(status_code=422, detail="Upload the certificate as a PDF, PNG, or JPEG.")

    with get_pg_conn() as conn, conn.cursor() as cur:
        _, owner_name, is_demo = _claimant_estate(cur, estate_id, user["person_id"])
        if not is_demo or not DEMO_AUTO_VERIFY:
            raise HTTPException(status_code=409, detail="Release is available for synthetic demo asset vaults only.")

    passed, reason = check_death_certificate(raw_bytes, filename, owner_name)
    outcome = "PASSED" if passed else "FAILED"
    digest = hashlib.sha256(raw_bytes).hexdigest()
    storage = get_mongo_db()["file_versions"]
    vault_meta = None
    version_id = None
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            lock_active_account(cur, user["account_id"])
            status, _, is_demo = _claimant_estate(cur, estate_id, user["person_id"], lock=True)
            if not is_demo or not DEMO_AUTO_VERIFY:
                raise HTTPException(status_code=409, detail="Release is available for synthetic demo asset vaults only.")
            cur.execute(
                """
                SELECT request_id, claimant_person_id, certificate_check_outcome, certificate_sha256,
                       check_reason, veto_started_at, veto_deadline_at, verified_at
                FROM release_request WHERE estate_id = %s
                  AND (status = 'PENDING' OR (status = 'APPROVED' AND certificate_sha256 = %s))
                ORDER BY request_id DESC LIMIT 1 FOR UPDATE
                """,
                (estate_id, digest),
            )
            existing = cur.fetchone()
            if existing:
                request_id, claimant, previous, previous_hash, previous_reason, started, deadline, verified = existing
                if claimant != user["person_id"]:
                    raise HTTPException(status_code=409, detail="This asset owner already has an active request.")
                if previous_hash == digest:
                    # A demo request filed before the upgrade needs an explicit retry.
                    if status == "PENDING_VERIFICATION" and previous == "PASSED" and not verified and passed:
                        started, deadline = _start_demo_window(cur, request_id, estate_id, background_tasks)
                        verified = started
                        write_audit(cur, "DEMO_VETO_WINDOW_STARTED", make_actor_ref(user["account_id"]),
                                    "RELEASE_REQUEST", str(request_id))
                    return {
                        "request_id": request_id, "certificate_check_outcome": previous, "reason": previous_reason,
                        "veto_started_at": started, "veto_deadline_at": deadline, "verified_at": verified,
                    }
                if previous == "PASSED" and previous_hash is not None:
                    raise HTTPException(status_code=409, detail="The current certificate has passed the basic checks.")

            if status not in ("ACTIVE", "PENDING_VERIFICATION"):
                raise HTTPException(status_code=409, detail="This asset vault is closed to new release requests.")

            vault_meta = encrypt_and_store(raw_bytes)
            cur.execute(
                """
                INSERT INTO document (uploader_person_id, document_type)
                VALUES (%s, 'DEATH_CERTIFICATE') RETURNING document_id
                """,
                (user["person_id"],),
            )
            document_id = cur.fetchone()[0]
            if existing:
                cur.execute(
                    """
                    UPDATE release_request
                    SET certificate_document_id = %s, certificate_check_outcome = %s,
                        certificate_sha256 = %s, check_reason = %s
                    WHERE request_id = %s
                    """,
                    (document_id, outcome, digest, reason, request_id),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO release_request (
                        claimant_person_id, estate_id, certificate_document_id,
                        certificate_check_outcome, certificate_sha256, check_reason
                    ) VALUES (%s, %s, %s, %s, %s, %s) RETURNING request_id
                    """,
                    (user["person_id"], estate_id, document_id, outcome, digest, reason),
                )
                request_id = cur.fetchone()[0]

            started, deadline = None, None
            if passed:
                started, deadline = _start_demo_window(cur, request_id, estate_id, background_tasks)
            write_audit(cur, f"RELEASE_REQUEST_{outcome}", make_actor_ref(user["account_id"]),
                        "RELEASE_REQUEST", str(request_id))
            version_id = vault_meta["vault_object_id"]
            storage.insert_one({
                "version_id": version_id, "pg_document_id": document_id, "filename": filename,
                "uploaded_at": datetime.now(timezone.utc), **vault_meta,
            })
    except (psycopg.Error, PyMongoError) as exc:
        if vault_meta:
            if version_id:
                try:
                    storage.delete_one({"version_id": version_id})
                except PyMongoError:
                    pass
            delete_object(vault_meta["vault_object_id"])
        raise HTTPException(status_code=503, detail="The certificate could not be saved. Try again.") from exc

    return {
        "request_id": request_id, "certificate_check_outcome": outcome, "reason": reason,
        "veto_started_at": started, "veto_deadline_at": deadline, "verified_at": started,
    }


@router.get("/owner/release-alerts")
def get_owner_release_alerts(user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can view release alerts")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT r.request_id, r.estate_id, r.status, r.certificate_check_outcome,
                   r.veto_started_at, r.veto_deadline_at, r.verified_at, p.display_name AS claimant_name,
                   r.certificate_document_id, r.check_reason,
                   (r.status = 'PENDING' AND r.certificate_check_outcome = 'PASSED'
                       AND (r.veto_deadline_at IS NULL OR r.veto_deadline_at > clock_timestamp())) AS can_veto
            FROM release_request r
            JOIN estate_profile e ON e.estate_id = r.estate_id
            JOIN person p ON p.person_id = r.claimant_person_id
            WHERE e.owner_person_id = %s
            ORDER BY r.request_id DESC;
            """,
            (user["person_id"],),
        )
        cols = [d[0] for d in cur.description]
        requests = [dict(zip(cols, row)) for row in cur.fetchall()]

        for req in requests:
            cur.execute(
                "SELECT notification_id, channel, status, delivery_detail, attempted_at "
                "FROM notification WHERE request_id = %s ORDER BY notification_id;",
                (req["request_id"],),
            )
            req["notifications"] = [
                dict(zip((col.name for col in cur.description), row)) for row in cur.fetchall()
            ]
    versions = latest_file_versions(req["certificate_document_id"] for req in requests)
    for req in requests:
        req["certificate_filename"] = versions.get(req["certificate_document_id"], {}).get("filename")
    return requests


@router.post("/owner/release-requests/{request_id}/veto")
def veto_release_request(request_id: int, user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can veto a release request")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT estate_id FROM estate_profile WHERE owner_person_id = %s FOR UPDATE", (user["person_id"],))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Asset vault not found.")
        cur.execute(
            """
            SELECT r.estate_id, r.status, r.veto_deadline_at, r.certificate_check_outcome
            FROM release_request r
            JOIN estate_profile e ON e.estate_id = r.estate_id
            WHERE r.request_id = %s AND e.owner_person_id = %s
            FOR UPDATE OF r;
            """,
            (request_id, user["person_id"]),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Release request not found for your assets")

        estate_id, status, veto_deadline, check_outcome = row
        if status != "PENDING":
            raise HTTPException(status_code=409, detail=f"Request is already {status}")
        if check_outcome != "PASSED":
            raise HTTPException(status_code=409, detail="This request cannot proceed until the certificate is corrected.")
        if veto_deadline is not None and datetime.now(timezone.utc) >= veto_deadline:
            raise HTTPException(status_code=409, detail="Veto window has expired")

        cur.execute("UPDATE release_request SET status = 'CANCELLED_BY_VETO' WHERE request_id = %s;", (request_id,))
        cur.execute("UPDATE estate_profile SET status = 'DISPUTED' WHERE estate_id = %s;", (estate_id,))
        write_audit(cur, "OWNER_VETO_EXERCISED", make_actor_ref(user["account_id"]), "RELEASE_REQUEST", str(request_id))
        conn.commit()

    return {"status": "vetoed", "request_id": request_id, "estate_status": "DISPUTED"}


@router.post("/owner/estate/reactivate")
def reactivate_disputed_estate(user: dict = Depends(get_current_user)):
    """Allows an owner to restore a DISPUTED (vetoed) estate back to ACTIVE once ready."""
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can reactivate their asset vault")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT estate_id, status FROM estate_profile WHERE owner_person_id = %s FOR UPDATE;",
            (user["person_id"],),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Asset vault not found.")
        estate_id, status = row
        if status != "DISPUTED":
            raise HTTPException(status_code=409, detail="Only a vetoed (disputed) asset vault can be reactivated.")
        cur.execute("UPDATE estate_profile SET status = 'ACTIVE' WHERE estate_id = %s;", (estate_id,))
        write_audit(cur, "ESTATE_REACTIVATED", make_actor_ref(user["account_id"]), "ESTATE_PROFILE", str(estate_id))
        conn.commit()

    return {"status": "reactivated", "estate_id": estate_id, "estate_status": "ACTIVE"}
