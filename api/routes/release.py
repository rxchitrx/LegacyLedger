from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
import psycopg

from legacyledger.auth import get_current_user
from legacyledger.config import VETO_WINDOW_SECONDS
from legacyledger.db import get_mongo_db, get_pg_conn, make_actor_ref, write_audit
from legacyledger.extraction.extractor import check_death_certificate
from legacyledger.storage.vault import delete_object, encrypt_and_store

router = APIRouter(tags=["Release & Owner Veto"])


@router.get("/claimant/estates")
def list_estates_for_claimant(user: dict = Depends(get_current_user)):
    """Lists estates where this claimant is designated (for the Release Request estate picker)."""
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can list target estates")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT DISTINCT e.estate_id, p.display_name AS owner_name, e.status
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
            {"estate_id": r[0], "owner_name": r[1], "status": r[2]}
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
                   r.veto_started_at, r.veto_deadline_at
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


@router.post("/claimant/release-requests")
async def submit_release_request(
    estate_id: int = Form(...),
    certificate: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can submit a release request")

    raw_bytes = await certificate.read()
    filename = certificate.filename or "death_certificate.pdf"

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT e.status, p.display_name
            FROM estate_profile e
            JOIN person p ON p.person_id = e.owner_person_id
            WHERE e.estate_id = %s;
            """,
            (estate_id,),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Estate profile not found")
        estate_status, owner_name = row
        if estate_status in ("RELEASE_APPROVED", "ARCHIVED"):
            raise HTTPException(status_code=409, detail=f"Estate is already {estate_status}")

    passed, reason = check_death_certificate(raw_bytes, filename, owner_name)
    outcome = "PASSED" if passed else "FAILED"
    vault_meta = encrypt_and_store(raw_bytes)
    now = datetime.now(timezone.utc)
    veto_start = now if passed else None
    veto_deadline = (now + timedelta(seconds=VETO_WINDOW_SECONDS)) if passed else None

    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "INSERT INTO document (uploader_person_id, document_type) VALUES (%s, 'DEATH_CERTIFICATE') RETURNING document_id;",
                (user["person_id"],),
            )
            cert_doc_id = cur.fetchone()[0]

            cur.execute(
                """
                INSERT INTO release_request (
                    claimant_person_id, estate_id, certificate_document_id,
                    status, certificate_check_outcome, veto_started_at, veto_deadline_at
                )
                VALUES (%s, %s, %s, 'PENDING', %s, %s, %s)
                RETURNING request_id;
                """,
                (user["person_id"], estate_id, cert_doc_id, outcome, veto_start, veto_deadline),
            )
            request_id = cur.fetchone()[0]

            if passed:
                cur.execute(
                    "UPDATE estate_profile SET status = 'PENDING_VERIFICATION' WHERE estate_id = %s;",
                    (estate_id,),
                )
                cur.execute(
                    """
                    INSERT INTO notification (request_id, channel, status) VALUES
                        (%s, 'IN_APP', 'DELIVERED'),
                        (%s, 'EMAIL', 'SIMULATED_LOGGED'),
                        (%s, 'WHATSAPP', 'SIMULATED_LOGGED');
                    """,
                    (request_id, request_id, request_id),
                )

            write_audit(
                cur,
                f"RELEASE_REQUEST_{outcome}",
                make_actor_ref(user["account_id"]),
                "RELEASE_REQUEST",
                str(request_id),
            )
            conn.commit()
    except psycopg.Error as exc:
        delete_object(vault_meta["vault_object_id"])
        raise HTTPException(status_code=400, detail=str(exc).strip())

    get_mongo_db()["file_versions"].insert_one(
        {
            "version_id": f"ver_cert_{request_id}",
            "pg_document_id": cert_doc_id,
            "filename": filename,
            "vault_object_id": vault_meta["vault_object_id"],
            "encryption": vault_meta["encryption"],
            "sha256": vault_meta["sha256"],
            "uploaded_at": now,
        }
    )

    return {
        "request_id": request_id,
        "certificate_check_outcome": outcome,
        "reason": reason,
        "veto_started_at": veto_start,
        "veto_deadline_at": veto_deadline,
    }


@router.get("/owner/release-alerts")
def get_owner_release_alerts(user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can view release alerts")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT r.request_id, r.estate_id, r.status, r.certificate_check_outcome,
                   r.veto_started_at, r.veto_deadline_at, p.display_name AS claimant_name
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
                "SELECT notification_id, channel, status FROM notification WHERE request_id = %s ORDER BY notification_id;",
                (req["request_id"],),
            )
            req["notifications"] = [
                {"notification_id": r[0], "channel": r[1], "status": r[2]} for r in cur.fetchall()
            ]
        return requests


@router.post("/owner/release-requests/{request_id}/veto")
def veto_release_request(request_id: int, user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can veto a release request")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT r.estate_id, r.status, r.veto_deadline_at
            FROM release_request r
            JOIN estate_profile e ON e.estate_id = r.estate_id
            WHERE r.request_id = %s AND e.owner_person_id = %s
            FOR UPDATE OF r;
            """,
            (request_id, user["person_id"]),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Release request not found for your estate")

        estate_id, status, veto_deadline = row
        if status != "PENDING":
            raise HTTPException(status_code=409, detail=f"Request is already {status}")
        if veto_deadline is None or datetime.now(timezone.utc) >= veto_deadline:
            raise HTTPException(status_code=409, detail="Veto window has expired")

        cur.execute("UPDATE release_request SET status = 'CANCELLED_BY_VETO' WHERE request_id = %s;", (request_id,))
        cur.execute("UPDATE estate_profile SET status = 'DISPUTED' WHERE estate_id = %s;", (estate_id,))
        write_audit(cur, "OWNER_VETO_EXERCISED", make_actor_ref(user["account_id"]), "RELEASE_REQUEST", str(request_id))
        conn.commit()

    return {"status": "vetoed", "request_id": request_id, "estate_status": "DISPUTED"}
