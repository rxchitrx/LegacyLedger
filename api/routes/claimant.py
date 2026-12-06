from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
import psycopg

from legacyledger.auth import get_current_user
from legacyledger.db import get_mongo_db, get_pg_conn, make_actor_ref, write_audit

router = APIRouter(tags=["Claimant Workflows & Privacy"])

ALLOWED_CLAIMANT_WORKFLOW_STATUSES = {
    "IN_PROGRESS",
    "SUBMITTED_TO_INSTITUTION",
    "SETTLED",
    "DISPUTED",
    "WITHDRAWN",
}


class ChecklistUpdateIn(BaseModel):
    status: str = Field(..., description="PENDING or COMPLETED (WAIVED is system-only per ADR 0037)")


class WorkflowStatusIn(BaseModel):
    status: str


class CorrectionIn(BaseModel):
    proposed_note: str = Field(..., min_length=3, description="Appended as unverified correction (ADR 0028)")


class PrivacyRequestIn(BaseModel):
    request_type: str = Field(..., pattern="^(DATA_ERASURE|DATA_EXPORT)$")
    reason: str = Field(..., min_length=3)


def _rows_to_dicts(cur) -> list[dict]:
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


@router.get("/claimants/me/assets")
def get_my_claimant_assets(user: dict = Depends(get_current_user)):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can access this view")
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT claimant_name, asset_id, asset_type, account_mask,
                   institution_name, workflow_id, workflow_status, access_mode
            FROM v_authorized_claimant_assets
            WHERE claimant_person_id = %s
            ORDER BY asset_id;
            """,
            (user["person_id"],),
        )
        return _rows_to_dicts(cur)


@router.get("/release-summary")
def get_release_summary(user: dict = Depends(get_current_user)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        if user["role"] == "CLAIMANT":
            cur.execute(
                """
                SELECT a.asset_id, a.asset_type, a.account_mask, i.name AS institution_name,
                       n.outcome AS release_outcome, w.workflow_id, w.status AS workflow_status
                FROM workflow_permission wp
                JOIN workflow w ON w.workflow_id = wp.workflow_id
                JOIN asset_release_notice n ON n.notice_id = w.notice_id
                JOIN asset a ON a.asset_id = n.asset_id
                JOIN institution i ON i.institution_id = a.institution_id
                WHERE wp.claimant_person_id = %s
                ORDER BY a.asset_id;
                """,
                (user["person_id"],),
            )
            return {"scope": "CLAIMANT_ASSIGNED_ONLY", "items": _rows_to_dicts(cur)}

        cur.execute(
            """
            SELECT a.asset_id, a.asset_type, a.account_mask, i.name AS institution_name,
                   n.outcome AS release_outcome, w.workflow_id, w.status AS workflow_status
            FROM estate_profile e
            JOIN asset a ON a.estate_id = e.estate_id
            JOIN institution i ON i.institution_id = a.institution_id
            LEFT JOIN asset_release_notice n ON n.asset_id = a.asset_id
            LEFT JOIN workflow w ON w.notice_id = n.notice_id
            WHERE e.owner_person_id = %s
            ORDER BY a.asset_id;
            """,
            (user["person_id"],),
        )
        return {"scope": "OWNER_FULL_ESTATE", "items": _rows_to_dicts(cur)}


@router.get("/workflows/{workflow_id}")
def get_workflow_detail(workflow_id: int, user: dict = Depends(get_current_user)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT w.workflow_id, w.status, pr.version AS rule_version,
                   a.asset_id, a.asset_type, a.account_mask, i.name AS institution_name
            FROM workflow w
            JOIN workflow_permission wp ON wp.workflow_id = w.workflow_id
            JOIN process_rule pr ON pr.rule_id = w.rule_id
            JOIN asset_release_notice n ON n.notice_id = w.notice_id
            JOIN asset a ON a.asset_id = n.asset_id
            JOIN institution i ON i.institution_id = a.institution_id
            WHERE w.workflow_id = %s AND wp.claimant_person_id = %s;
            """,
            (workflow_id, user["person_id"]),
        )
        wf_row = cur.fetchone()
        if not wf_row:
            raise HTTPException(status_code=403, detail="Workflow not found or access denied")
        wf_cols = [d[0] for d in cur.description]
        workflow = dict(zip(wf_cols, wf_row))

        cur.execute(
            """
            SELECT c.item_id, c.status, rr.title, rr.description, rr.required, rr.waiver
            FROM checklist_item c
            JOIN rule_requirement rr ON rr.requirement_id = c.requirement_id
            WHERE c.workflow_id = %s
            ORDER BY c.item_id;
            """,
            (workflow_id,),
        )
        workflow["checklist"] = _rows_to_dicts(cur)

        cur.execute(
            """
            SELECT correction_id, claimant_person_id, proposed_note, unverified
            FROM correction
            WHERE workflow_id = %s
            ORDER BY correction_id;
            """,
            (workflow_id,),
        )
        workflow["corrections"] = _rows_to_dicts(cur)

        cur.execute(
            """
            SELECT d.document_id, d.document_type, d.is_optional
            FROM document_asset da
            JOIN document d ON d.document_id = da.document_id
            WHERE da.asset_id = %s
            ORDER BY d.document_id;
            """,
            (workflow["asset_id"],),
        )
        doc_rows = cur.fetchall()

    mongo_db = get_mongo_db()
    documents = []
    for doc_id, doc_type, is_opt in doc_rows:
        ver = mongo_db["file_versions"].find_one({"pg_document_id": doc_id}, sort=[("uploaded_at", -1)])
        documents.append(
            {
                "document_id": doc_id,
                "document_type": doc_type,
                "is_optional": is_opt,
                "filename": ver.get("filename") if ver else f"document_{doc_id}",
            }
        )
    workflow["documents"] = documents
    return workflow


@router.patch("/workflows/{workflow_id}/checklist/{item_id}")
def update_checklist_item(
    workflow_id: int,
    item_id: int,
    payload: ChecklistUpdateIn,
    user: dict = Depends(get_current_user),
):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can update checklist progress")
    if payload.status == "WAIVED":
        raise HTTPException(status_code=403, detail="WAIVED status can only be applied by a versioned ProcessRule (ADR 0037)")
    if payload.status not in ("PENDING", "COMPLETED"):
        raise HTTPException(status_code=400, detail="Status must be PENDING or COMPLETED")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT 1 FROM workflow_permission WHERE workflow_id = %s AND claimant_person_id = %s;",
            (workflow_id, user["person_id"]),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=403, detail="No permission on this workflow")

        cur.execute(
            "UPDATE checklist_item SET status = %s WHERE item_id = %s AND workflow_id = %s RETURNING item_id;",
            (payload.status, item_id, workflow_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Checklist item not found")
        write_audit(cur, f"CHECKLIST_{payload.status}", make_actor_ref(user["account_id"]), "CHECKLIST_ITEM", str(item_id))
        conn.commit()
    return {"status": "updated", "item_id": item_id, "new_status": payload.status}


@router.post("/workflows/{workflow_id}/status")
def update_workflow_status(
    workflow_id: int,
    payload: WorkflowStatusIn,
    user: dict = Depends(get_current_user),
):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can update workflow status")
    if payload.status not in ALLOWED_CLAIMANT_WORKFLOW_STATUSES:
        raise HTTPException(status_code=400, detail=f"Allowed statuses: {sorted(ALLOWED_CLAIMANT_WORKFLOW_STATUSES)}")

    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT 1 FROM workflow_permission WHERE workflow_id = %s AND claimant_person_id = %s;",
                (workflow_id, user["person_id"]),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=403, detail="No permission on this workflow")

            cur.execute("UPDATE workflow SET status = %s, updated_at = NOW() WHERE workflow_id = %s;", (payload.status, workflow_id))
            write_audit(cur, f"WORKFLOW_{payload.status}", make_actor_ref(user["account_id"]), "WORKFLOW", str(workflow_id))
            conn.commit()
        return {"status": "updated", "workflow_id": workflow_id, "workflow_status": payload.status}
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())


@router.post("/workflows/{workflow_id}/corrections")
def append_correction(
    workflow_id: int,
    payload: CorrectionIn,
    user: dict = Depends(get_current_user),
):
    """Append-only unverified correction persisting proposed_note (ADR 0028)."""
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can submit corrections")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT 1 FROM workflow_permission WHERE workflow_id = %s AND claimant_person_id = %s;",
            (workflow_id, user["person_id"]),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=403, detail="No permission on this workflow")

        cur.execute(
            """
            INSERT INTO correction (workflow_id, claimant_person_id, proposed_note, unverified)
            VALUES (%s, %s, %s, TRUE)
            RETURNING correction_id;
            """,
            (workflow_id, user["person_id"], payload.proposed_note),
        )
        correction_id = cur.fetchone()[0]
        write_audit(cur, "CORRECTION_APPENDED", make_actor_ref(user["account_id"]), "CORRECTION", str(correction_id))
        conn.commit()
    return {
        "status": "appended",
        "correction_id": correction_id,
        "proposed_note": payload.proposed_note,
        "unverified": True,
    }


@router.get("/privacy/audit")
def get_my_audit_log(user: dict = Depends(get_current_user)):
    """Read-only audit log for the authenticated user without triggering a DPDP request."""
    actor_ref = make_actor_ref(user["account_id"])
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT event_id, action, occurred_at, target_type, target_ref
            FROM audit_event
            WHERE actor_ref = %s
            ORDER BY event_id DESC
            LIMIT 50;
            """,
            (actor_ref,),
        )
        return {"actor_ref": actor_ref, "events": _rows_to_dicts(cur)}


@router.post("/privacy/requests")
def submit_privacy_request(payload: PrivacyRequestIn, user: dict = Depends(get_current_user)):
    actor_ref = make_actor_ref(user["account_id"])
    with get_pg_conn() as conn, conn.cursor() as cur:
        if payload.request_type == "DATA_ERASURE":
            cur.execute(
                """
                SELECT COUNT(*) FROM workflow w
                JOIN workflow_permission wp ON wp.workflow_id = w.workflow_id
                WHERE wp.claimant_person_id = %s
                  AND w.status IN ('PENDING', 'IN_PROGRESS', 'SUBMITTED_TO_INSTITUTION');
                """,
                (user["person_id"],),
            )
            active_claims = cur.fetchone()[0]
            if active_claims > 0:
                write_audit(cur, "DPDP_ERASURE_BLOCKED_ACTIVE_WORKFLOW", actor_ref, "PERSON", str(user["person_id"]))
                conn.commit()
                raise HTTPException(
                    status_code=409,
                    detail="Erasure blocked: active claim workflow(s) require retention under DPDP purpose limitation.",
                )

        write_audit(cur, f"DPDP_{payload.request_type}_LOGGED", actor_ref, "PERSON", str(user["person_id"]))
        conn.commit()

        cur.execute(
            """
            SELECT event_id, action, occurred_at, target_type, target_ref
            FROM audit_event
            WHERE actor_ref = %s
            ORDER BY event_id DESC
            LIMIT 50;
            """,
            (actor_ref,),
        )
        recent_log = _rows_to_dicts(cur)

        export_bundle = None
        if payload.request_type == "DATA_EXPORT":
            if user["role"] == "OWNER":
                cur.execute(
                    """
                    SELECT a.asset_id, a.asset_type, a.account_mask, i.name AS institution_name
                    FROM asset a
                    JOIN estate_profile e ON e.estate_id = a.estate_id
                    JOIN institution i ON i.institution_id = a.institution_id
                    WHERE e.owner_person_id = %s
                    ORDER BY a.asset_id;
                    """,
                    (user["person_id"],),
                )
            else:
                cur.execute(
                    """
                    SELECT asset_id, asset_type, account_mask, institution_name, workflow_id, workflow_status
                    FROM v_authorized_claimant_assets
                    WHERE claimant_person_id = %s
                    ORDER BY asset_id;
                    """,
                    (user["person_id"],),
                )
            scoped_assets = _rows_to_dicts(cur)
            export_bundle = {
                "profile": {
                    "account_id": user["account_id"],
                    "person_id": user["person_id"],
                    "username": user["username"],
                    "display_name": user["display_name"],
                    "role": user["role"],
                },
                "assets": scoped_assets,
                "audit_events": recent_log,
            }

    return {
        "status": "recorded",
        "request_type": payload.request_type,
        "actor_ref": actor_ref,
        "recent_audit_log": recent_log,
        "export_bundle": export_bundle,
    }
