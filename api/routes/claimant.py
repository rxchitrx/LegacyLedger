import io
import logging
from pathlib import Path
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from PIL import Image
import psycopg
from pymongo.errors import PyMongoError
import pymupdf
from pydantic import BaseModel, Field

from api.routes import qa
from legacyledger.auth import get_current_user, lock_active_account
from legacyledger.config import COOKIE_NAME
from legacyledger.db import get_mongo_db, get_pg_conn, make_actor_ref, write_audit

from legacyledger.nlp.claim_walkthrough import (
    build_walkthrough_context, has_walkthrough_headings, render_walkthrough, walkthrough_request,
)
from legacyledger.nlp.languages import LANGUAGES, WorkflowLanguage, needs_native_script_rewrite
from legacyledger.nlp.query_normalizer import prepare_retrieval_query
from legacyledger.extraction.extractor import MAX_UPLOAD_BYTES
from legacyledger.storage.proof_cleanup import purge_claimant_proof
from legacyledger.storage.metadata import add_file_metadata
from legacyledger.storage.vault import delete_object, encrypt_and_store

router = APIRouter(tags=["Claimant Workflows & Privacy"])
log = logging.getLogger(__name__)

WORKFLOW_TRANSITIONS = {
    "PENDING": ("IN_PROGRESS", "DISPUTED", "WITHDRAWN"),
    "IN_PROGRESS": ("SUBMITTED_TO_INSTITUTION", "DISPUTED", "WITHDRAWN"),
    "SUBMITTED_TO_INSTITUTION": ("SETTLED", "DISPUTED", "WITHDRAWN"),
    "DISPUTED": ("RESUMED", "WITHDRAWN"),
}
CLAIM_PROOF_TYPES = {
    "CLAIM_FORM", "BRANCH_RECEIPT", "NOC_INDEMNITY", "SETTLEMENT_PROOF", "OTHER_CLAIM_PROOF",
}
EDITABLE_CHECKLIST_STATES = {"PENDING", "IN_PROGRESS"}


def _lock_workflow(cur, workflow_id: int, user: dict) -> str:
    lock_active_account(cur, user["account_id"])
    cur.execute(
        """
        SELECT w.status FROM workflow w JOIN workflow_permission wp USING (workflow_id)
        JOIN asset_release_notice n USING (notice_id)
        JOIN release_request r USING (request_id)
        JOIN estate_profile e ON e.estate_id = r.estate_id
        WHERE w.workflow_id = %s AND wp.claimant_person_id = %s AND wp.access_mode = 'READ_WRITE'
          AND n.outcome = 'RELEASED' AND r.status = 'APPROVED' AND e.status = 'RELEASE_APPROVED'
        FOR UPDATE OF w, wp
        """,
        (workflow_id, user["person_id"]),
    )
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=403, detail="This workflow is read-only or unavailable.")
    return row[0]


class WorkflowExplainIn(BaseModel):
    language: WorkflowLanguage = "english"


class ChecklistUpdateIn(BaseModel):
    status: str = Field(..., description="PENDING or COMPLETED (WAIVED is system-only per ADR 0037)")


class WorkflowStatusIn(BaseModel):
    status: str
    note: str | None = Field(None, max_length=500)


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
            SELECT v.claimant_name, v.asset_id, v.asset_type, v.account_mask,
                   v.institution_name, v.workflow_id, v.workflow_status, v.access_mode,
                   pr.claim_route, owner.display_name AS owner_name, a.handoff_note,
                   a.branch_name, a.value_band, a.maturity_date,
                   COALESCE(r.veto_deadline_at, r.verified_at) AS released_at,
                   (SELECT COUNT(*) FROM checklist_item ci
                    WHERE ci.workflow_id = v.workflow_id AND ci.status IN ('COMPLETED', 'WAIVED')) AS resolved_items,
                   (SELECT COUNT(*) FROM checklist_item ci
                    WHERE ci.workflow_id = v.workflow_id) AS total_items,
                   (SELECT rr.title FROM checklist_item ci
                    JOIN rule_requirement rr ON rr.requirement_id = ci.requirement_id
                    WHERE ci.workflow_id = v.workflow_id AND ci.status = 'PENDING'
                    ORDER BY rr.required DESC, ci.item_id LIMIT 1) AS next_step_title,
                   COALESCE((
                    SELECT array_agg(rr.title ORDER BY rr.required DESC, ci.item_id)
                    FROM checklist_item ci
                    JOIN rule_requirement rr ON rr.requirement_id = ci.requirement_id
                    WHERE ci.workflow_id = v.workflow_id AND ci.status = 'PENDING'
                   ), '{}') AS pending_steps
            FROM v_authorized_claimant_assets v
            JOIN workflow w ON w.workflow_id = v.workflow_id
            JOIN process_rule pr ON pr.rule_id = w.rule_id
            JOIN asset a USING (asset_id)
            JOIN asset_release_notice n ON n.notice_id = w.notice_id
            JOIN release_request r USING (request_id)
            JOIN estate_profile e ON e.estate_id = r.estate_id
            JOIN person owner ON owner.person_id = e.owner_person_id
            WHERE v.claimant_person_id = %s
            ORDER BY v.asset_id;
            """,
            (user["person_id"],),
        )
        assets = _rows_to_dicts(cur)
        cur.execute(
            """
            SELECT workflow_id, document_id, document_type, source_kind
            FROM v_authorized_claimant_documents
            WHERE claimant_person_id = %s AND source_kind <> 'CLAIMANT_PROOF'
            ORDER BY document_id
            """,
            (user["person_id"],),
        )
        documents = _rows_to_dicts(cur)

    by_workflow = {asset["workflow_id"]: [] for asset in assets}
    for document in add_file_metadata(documents):
        workflow_id = document.pop("workflow_id")
        document.pop("uploaded_at")
        if workflow_id in by_workflow:
            by_workflow[workflow_id].append(document)
    for asset in assets:
        asset["released_documents"] = by_workflow[asset["workflow_id"]]
        asset["linked_doc_count"] = len(asset["released_documents"])
    return assets


@router.get("/claimants/me/documents")
def list_claimant_documents(user: dict = Depends(get_current_user)):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can list released documents")
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT document_id, document_type, source_kind, owner_name, uploader_name,
                   released_at, proof_uploaded_at, asset_id, workflow_id,
                   institution_name, asset_type, account_mask
            FROM v_authorized_claimant_documents
            WHERE claimant_person_id = %s
            ORDER BY document_id DESC, released_at DESC NULLS LAST, workflow_id
            """,
            (user["person_id"],),
        )
        rows = _rows_to_dicts(cur)

    documents = {}
    asset_fields = ("asset_id", "workflow_id", "institution_name", "asset_type", "account_mask")
    for row in rows:
        asset = {field: row.pop(field) for field in asset_fields}
        document = documents.setdefault(row["document_id"], {**row, "assets": []})
        document["assets"].append(asset)
    return add_file_metadata(list(documents.values()))


@router.get("/release-summary")
def get_release_summary(user: dict = Depends(get_current_user)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        if user["role"] == "CLAIMANT":
            cur.execute(
                """
                SELECT a.asset_id, a.asset_type, a.account_mask, i.name AS institution_name,
                       n.outcome AS release_outcome, n.deferred_reason, w.workflow_id, w.status AS workflow_status
                FROM workflow_permission wp
                JOIN v_authorized_claimant_assets scoped ON scoped.workflow_id = wp.workflow_id
                    AND scoped.claimant_person_id = wp.claimant_person_id
                JOIN workflow w ON w.workflow_id = wp.workflow_id
                JOIN asset_release_notice n ON n.notice_id = w.notice_id
                JOIN asset a ON a.asset_id = n.asset_id
                JOIN institution i ON i.institution_id = a.institution_id
                WHERE wp.claimant_person_id = %s
                ORDER BY a.asset_id;
                """,
                (user["person_id"],),
            )
            items = _rows_to_dicts(cur)
            cur.execute(
                """
                SELECT a.asset_id, a.asset_type, a.account_mask, i.name AS institution_name,
                       n.outcome AS release_outcome, n.deferred_reason,
                       NULL AS workflow_id, NULL AS workflow_status
                FROM asset_release_notice n JOIN release_request r USING (request_id)
                JOIN asset a USING (asset_id) JOIN institution i USING (institution_id)
                JOIN designation d USING (asset_id) JOIN estate_profile e ON e.estate_id = r.estate_id
                WHERE e.status IN ('RELEASE_APPROVED', 'ARCHIVED') AND d.claimant_person_id = %s AND n.outcome = 'DEFERRED' AND r.status = 'APPROVED'
                ORDER BY a.asset_id
                """,
                (user["person_id"],),
            )
            return {"scope": "CLAIMANT_ASSIGNED_ONLY", "items": items + _rows_to_dicts(cur)}

        cur.execute(
            """
            SELECT a.asset_id, a.asset_type, a.account_mask, i.name AS institution_name,
                   n.outcome AS release_outcome, n.deferred_reason, w.workflow_id, w.status AS workflow_status,
                   p.display_name AS claimant_name
            FROM estate_profile e
            JOIN asset a ON a.estate_id = e.estate_id
            JOIN institution i ON i.institution_id = a.institution_id
            LEFT JOIN asset_release_notice n ON n.asset_id = a.asset_id
            LEFT JOIN workflow w ON w.notice_id = n.notice_id
            LEFT JOIN workflow_permission wp ON wp.workflow_id = w.workflow_id
            LEFT JOIN person p ON p.person_id = wp.claimant_person_id
            WHERE e.owner_person_id = %s
            ORDER BY a.asset_id, w.workflow_id;
            """,
            (user["person_id"],),
        )
        return {"scope": "OWNER_FULL_ESTATE", "items": _rows_to_dicts(cur)}


def _read_workflow_snapshot(cur, workflow_id: int, claimant_id: int) -> dict:
    cur.execute(
        """
        SELECT w.workflow_id, w.status, pr.version AS rule_version, pr.claim_route,
               scoped.access_mode, scoped.claimant_name, w.dispute_note, w.resolution_note, w.lapse_reason,
               a.asset_id, a.asset_type, a.account_mask, scoped.institution_name, a.handoff_note,
               fn_claim_asset_class(a.asset_type) AS guidance_asset_class,
               a.branch_name, a.value_band, a.maturity_date,
               owner.display_name AS owner_name, r.request_id AS release_request_id,
               COALESCE(r.veto_deadline_at, r.verified_at) AS released_at, e.status AS vault_status
        FROM workflow w
        JOIN v_authorized_claimant_assets scoped ON scoped.workflow_id = w.workflow_id
        JOIN process_rule pr ON pr.rule_id = w.rule_id
        JOIN asset_release_notice n ON n.notice_id = w.notice_id
        JOIN asset a ON a.asset_id = n.asset_id
        JOIN release_request r ON r.request_id = n.request_id
        JOIN estate_profile e ON e.estate_id = r.estate_id
        JOIN person owner ON owner.person_id = e.owner_person_id
        WHERE w.workflow_id = %s AND scoped.claimant_person_id = %s;
        """,
        (workflow_id, claimant_id),
    )
    wf_row = cur.fetchone()
    if not wf_row:
        raise HTTPException(status_code=403, detail="Workflow not found or access denied")
    wf_cols = [d[0] for d in cur.description]
    workflow = dict(zip(wf_cols, wf_row))

    cur.execute(
        """
        SELECT c.item_id, c.status, rr.title, rr.description, rr.required, rr.waiver, rr.source_url
        FROM checklist_item c
        JOIN rule_requirement rr ON rr.requirement_id = c.requirement_id
        WHERE c.workflow_id = %s
        ORDER BY c.item_id;
        """,
        (workflow_id,),
    )
    workflow["checklist"] = _rows_to_dicts(cur)
    workflow["next_item"] = next(
        (item for item in workflow["checklist"] if item["required"] and item["status"] == "PENDING"),
        None,
    )
    can_write = (
        workflow.pop("vault_status") == "RELEASE_APPROVED"
        and workflow["access_mode"] == "READ_WRITE"
        and workflow["status"] in WORKFLOW_TRANSITIONS
    )
    workflow["can_upload_documents"] = can_write
    workflow["allowed_transitions"] = [
        status for status in WORKFLOW_TRANSITIONS.get(workflow["status"], ())
        if status != "SUBMITTED_TO_INSTITUTION" or workflow["next_item"] is None
    ] if can_write else []
    workflow["can_edit_checklist"] = can_write and workflow["status"] in EDITABLE_CHECKLIST_STATES

    cur.execute(
        """
        SELECT n.nominee_person_id, nominee.display_name AS nominee_name,
               n.appointee_person_id, appointee.display_name AS appointee_name,
               n.allocation_pct, n.is_minor
        FROM nomination n
        JOIN person nominee ON nominee.person_id = n.nominee_person_id
        LEFT JOIN person appointee ON appointee.person_id = n.appointee_person_id
        WHERE n.asset_id = %s ORDER BY n.nominee_person_id
        """,
        (workflow["asset_id"],),
    )
    workflow["nominations"] = _rows_to_dicts(cur)
    cur.execute(
        """
        SELECT o.person_id, p.display_name, o.ownership_share
        FROM ownership_share o JOIN person p USING (person_id)
        WHERE o.asset_id = %s ORDER BY o.person_id
        """,
        (workflow["asset_id"],),
    )
    workflow["ownership_shares"] = _rows_to_dicts(cur)

    cur.execute(
        """
        SELECT document_id, document_type, is_optional, source_kind, uploader_name,
               uploader_person_id, proof_uploaded_at
        FROM v_authorized_claimant_documents
        WHERE claimant_person_id = %s AND workflow_id = %s
        ORDER BY document_id
        """,
        (claimant_id, workflow_id),
    )
    workflow["documents"] = _rows_to_dicts(cur)
    return workflow


@router.post("/workflows/{workflow_id}/explain")
def explain_workflow(workflow_id: int, payload: WorkflowExplainIn, user: dict = Depends(get_current_user)):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can access claim workflows")
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        workflow = _read_workflow_snapshot(cur, workflow_id, user["person_id"])

    asset_class = workflow["guidance_asset_class"]
    asset = asset_class.replace("_", " ").lower()
    route = {
        "NOMINEE": "a registered nominee",
        "LEGAL_HEIR": "a legal heir without a nominee",
        "JOINT_HOLDER": "a surviving joint holder",
    }.get(workflow["claim_route"], (workflow["claim_route"] or "the recorded route").replace("_", " ").lower())
    query = f"{asset} deceased claim forms and documents for {route}"
    citations, _ = qa._retrieve_guidance(query, prepare_retrieval_query(query), asset_class, 2, known_claim=True)
    citations = [citation for citation in citations if qa._is_official_indian_url(citation["source_url"])]

    def redact(text: str) -> str:
        return qa._scrub_unofficial_urls(qa._redact_pii(text), allow_citations=False)

    explanation = None
    if qa.ZAI_API_KEY:
        explanation, _ = qa._call_zai_chat(
            walkthrough_request(payload.language), build_walkthrough_context(workflow, payload.language, redact), citations, [],
            enable_web_search=False, target_language=payload.language,
        )
        if explanation and (
            not has_walkthrough_headings(explanation, payload.language)
            or needs_native_script_rewrite(explanation, payload.language)
        ):
            explanation = None
    mode = "llm_grounded" if explanation else "template_fallback"
    if not explanation:
        explanation = render_walkthrough(workflow, payload.language, citations, redact)
    with get_pg_conn() as conn, conn.cursor() as cur:
        write_audit(cur, "WORKFLOW_EXPLAINED", make_actor_ref(user["account_id"]), "WORKFLOW", str(workflow_id))
    return {
        "workflow_id": workflow_id,
        "language": payload.language,
        "mode": mode,
        "explanation": explanation,
        "citations": citations,
        "disclaimer": LANGUAGES[payload.language].disclaimer,
    }


@router.get("/workflows/{workflow_id}")
def get_workflow_detail(workflow_id: int, user: dict = Depends(get_current_user)):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can access claim workflows")
    with get_pg_conn() as conn, conn.cursor() as cur:
        workflow = _read_workflow_snapshot(cur, workflow_id, user["person_id"])
        workflow.pop("guidance_asset_class")
        workflow.pop("claimant_name")
        documents = workflow.pop("documents")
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
            SELECT event_id, action, occurred_at, target_type, target_ref
            FROM audit_event
            WHERE (target_type = 'WORKFLOW' AND target_ref = %s)
               OR (target_type = 'CHECKLIST_ITEM' AND target_ref IN (
                   SELECT item_id::text FROM checklist_item WHERE workflow_id = %s
               ))
               OR (target_type = 'CORRECTION' AND target_ref IN (
                   SELECT correction_id::text FROM correction WHERE workflow_id = %s
               ))
            ORDER BY event_id DESC
            LIMIT 8;
            """,
            (str(workflow_id), workflow_id, workflow_id),
        )
        workflow["recent_activity"] = _rows_to_dicts(cur)

    workflow["documents"] = []
    workflow["claimant_documents"] = []
    for document in add_file_metadata(documents):
        uploader_id = document.pop("uploader_person_id")
        if document["source_kind"] == "CLAIMANT_PROOF":
            document["can_delete"] = workflow["can_upload_documents"] and uploader_id == user["person_id"]
            workflow["claimant_documents"].append(document)
        else:
            workflow["documents"].append(document)
    return workflow


def _require_proof_write(cur, workflow_id, user):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can manage claim proofs.")
    if _lock_workflow(cur, workflow_id, user) not in WORKFLOW_TRANSITIONS:
        raise HTTPException(status_code=409, detail="This claim workflow is closed.")


def _validate_claim_proof(raw: bytes, filename: str):
    if not raw or len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=422, detail="Upload a non-empty file of 10 MB or less.")
    extension = Path(filename).suffix.lower()
    image_formats = {".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG"}
    try:
        if extension == ".txt":
            return all(ord(c) >= 32 or c in "\t\n\r" for c in raw.decode("utf-8-sig"))
        if extension == ".pdf" and raw.startswith(b"%PDF-"):
            with pymupdf.open(stream=raw, filetype="pdf") as pdf:
                return not pdf.needs_pass and len(pdf) > 0
        if extension in image_formats:
            with Image.open(io.BytesIO(raw)) as image:
                if image.format == image_formats[extension]:
                    image.verify()
                    return True
    except (ValueError, OSError, pymupdf.FileDataError, Image.DecompressionBombError, SyntaxError):
        return False
    return False


@router.post("/workflows/{workflow_id}/documents", status_code=201)
def upload_claim_proof(
    workflow_id: int,
    document_type: str = Form(...),
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    versions = get_mongo_db()["file_versions"]
    version_id = f"ver_{uuid.uuid4().hex}"
    vault_object_id = None
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            _require_proof_write(cur, workflow_id, user)
            if document_type not in CLAIM_PROOF_TYPES:
                raise HTTPException(status_code=422, detail="Choose a supported claim proof type.")
            filename = Path((file.filename or "").replace(chr(92), "/")).name
            raw = file.file.read(MAX_UPLOAD_BYTES + 1)
            if not _validate_claim_proof(raw, filename):
                raise HTTPException(status_code=422, detail="Upload a valid PDF, PNG, JPEG, or UTF-8 text file.")
            cur.execute(
                "INSERT INTO document (uploader_person_id, document_type) VALUES (%s, %s) RETURNING document_id",
                (user["person_id"], document_type),
            )
            document_id = cur.fetchone()[0]
            cur.execute(
                "INSERT INTO workflow_document (workflow_id, document_id) VALUES (%s, %s) RETURNING uploaded_at",
                (workflow_id, document_id),
            )
            uploaded_at = cur.fetchone()[0]
            cur.execute("UPDATE workflow SET updated_at = NOW() WHERE workflow_id = %s", (workflow_id,))
            write_audit(cur, "CLAIMANT_DOCUMENT_UPLOADED", make_actor_ref(user["account_id"]), "DOCUMENT", str(document_id))
            vault_meta = encrypt_and_store(raw)
            vault_object_id = vault_meta["vault_object_id"]
            versions.insert_one({
                "version_id": version_id, "pg_document_id": document_id, "filename": filename,
                "uploaded_at": uploaded_at, **vault_meta,
            })
    except (psycopg.Error, PyMongoError, OSError, RuntimeError) as exc:
        if vault_object_id:
            try:
                delete_object(vault_object_id)
                versions.delete_one({"version_id": version_id})
            except (OSError, PyMongoError):
                log.exception("Could not roll back the claim proof upload for version %s", version_id)
        raise HTTPException(status_code=503, detail="The proof could not be saved. Try again.") from exc
    return {
        "document_id": document_id, "document_type": document_type, "filename": filename,
        "source_kind": "CLAIMANT_PROOF", "uploaded_at": uploaded_at, "can_delete": True,
    }


@router.delete("/workflows/{workflow_id}/documents/{document_id}")
def delete_claim_proof(workflow_id: int, document_id: int, user: dict = Depends(get_current_user)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        _require_proof_write(cur, workflow_id, user)
        cur.execute(
            """
            DELETE FROM document d USING workflow_document wd
            WHERE d.document_id = wd.document_id AND wd.workflow_id = %s
              AND d.document_id = %s AND d.uploader_person_id = %s
            RETURNING d.document_id
            """,
            (workflow_id, document_id, user["person_id"]),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Your claim proof was not found.")
        cur.execute("INSERT INTO claimant_proof_cleanup (document_id) VALUES (%s)", (document_id,))
        cur.execute("UPDATE workflow SET updated_at = NOW() WHERE workflow_id = %s", (workflow_id,))
        write_audit(cur, "CLAIMANT_DOCUMENT_DELETED", make_actor_ref(user["account_id"]), "DOCUMENT", str(document_id))

    purge_claimant_proof(document_id)
    return {"status": "deleted", "document_id": document_id}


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
        status = _lock_workflow(cur, workflow_id, user)
        if status not in EDITABLE_CHECKLIST_STATES:
            raise HTTPException(status_code=409, detail="Checklist changes are unavailable in this state.")

        cur.execute(
            "UPDATE checklist_item SET status = %s WHERE item_id = %s AND workflow_id = %s AND status <> 'WAIVED' RETURNING item_id;",
            (payload.status, item_id, workflow_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Checklist item not found")
        cur.execute("UPDATE workflow SET updated_at = NOW() WHERE workflow_id = %s", (workflow_id,))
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
    note = payload.note.strip() if payload.note else None
    with get_pg_conn() as conn, conn.cursor() as cur:
        previous = _lock_workflow(cur, workflow_id, user)
        if payload.status not in WORKFLOW_TRANSITIONS.get(previous, ()):
            raise HTTPException(status_code=409, detail="This status change is unavailable.")
        if payload.status in ("DISPUTED", "RESUMED") and (not note or len(note) < 3):
            raise HTTPException(status_code=422, detail="Enter a brief dispute or resolution note.")
        if payload.status == "SUBMITTED_TO_INSTITUTION":
            cur.execute(
                """
                SELECT 1 FROM checklist_item c JOIN rule_requirement rr USING (requirement_id)
                WHERE c.workflow_id = %s AND rr.required AND c.status = 'PENDING'
                """,
                (workflow_id,),
            )
            if cur.fetchone():
                raise HTTPException(status_code=409, detail="Complete the required checklist first.")
        status = "IN_PROGRESS" if payload.status == "RESUMED" else payload.status
        cur.execute(
            """
            UPDATE workflow SET status = %s, updated_at = NOW(),
                dispute_note = COALESCE(%s, dispute_note), resolution_note = COALESCE(%s, resolution_note)
            WHERE workflow_id = %s
            """,
            (status, note if status == "DISPUTED" else None, note if payload.status == "RESUMED" else None, workflow_id),
        )
        if status in ("SETTLED", "WITHDRAWN"):
            cur.execute("UPDATE workflow_permission SET access_mode = 'READ_ONLY' WHERE workflow_id = %s", (workflow_id,))
        write_audit(cur, f"WORKFLOW_{payload.status}", make_actor_ref(user["account_id"]), "WORKFLOW", str(workflow_id))
    return {"status": "updated", "workflow_id": workflow_id, "workflow_status": status}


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
        if _lock_workflow(cur, workflow_id, user) not in WORKFLOW_TRANSITIONS:
            raise HTTPException(status_code=409, detail="This workflow is closed.")

        cur.execute(
            """
            INSERT INTO correction (workflow_id, claimant_person_id, proposed_note, unverified)
            VALUES (%s, %s, %s, TRUE)
            RETURNING correction_id;
            """,
            (workflow_id, user["person_id"], payload.proposed_note),
        )
        correction_id = cur.fetchone()[0]
        cur.execute("UPDATE workflow SET updated_at = NOW() WHERE workflow_id = %s", (workflow_id,))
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


def _lock_and_check_retention(cur, user):
    person_id = user["person_id"]
    active_states = ["PENDING", "IN_PROGRESS", "SUBMITTED_TO_INSTITUTION", "DISPUTED"]
    if user["role"] == "CLAIMANT":
        cur.execute(
            """
            SELECT w.status FROM workflow w JOIN workflow_permission wp USING (workflow_id)
            WHERE wp.claimant_person_id = %s ORDER BY w.workflow_id FOR UPDATE OF w
            """,
            (person_id,),
        )
        return any(status in active_states for (status,) in cur.fetchall()), None

    cur.execute("SELECT estate_id, status FROM estate_profile WHERE owner_person_id = %s FOR UPDATE", (person_id,))
    vault = cur.fetchone()
    if not vault or vault[1] not in ("PENDING_VERIFICATION", "RELEASE_APPROVED"):
        return False, vault
    if vault[1] == "PENDING_VERIFICATION":
        return True, vault

    cur.execute(
        """
        SELECT EXISTS (
            SELECT 1 FROM release_request r JOIN asset_release_notice n USING (request_id)
            LEFT JOIN workflow w USING (notice_id)
            WHERE r.estate_id = %s AND r.status = 'APPROVED'
              AND (n.outcome = 'DEFERRED' OR w.status = ANY(%s))
        )
        """,
        (vault[0], active_states),
    )
    return cur.fetchone()[0], vault


def _erase_owner_data(cur, person_id, vault):
    document_ids = []
    if vault and vault[1] in ("ACTIVE", "DISPUTED"):
        vault_id = vault[0]
        cur.execute(
            """
            DELETE FROM document d WHERE d.uploader_person_id = %s
              AND NOT EXISTS (SELECT 1 FROM release_request r WHERE r.certificate_document_id = d.document_id)
            RETURNING document_id
            """,
            (person_id,),
        )
        document_ids = [row[0] for row in cur.fetchall()]
        cur.execute(
            """
            SELECT a.asset_id FROM asset a WHERE a.estate_id = %s
                AND NOT EXISTS (SELECT 1 FROM asset_release_notice n WHERE n.asset_id = a.asset_id)
            """,
            (vault_id,),
        )
        asset_ids = [row[0] for row in cur.fetchall()]
        if asset_ids:
            for table in ("document_asset", "nomination", "ownership_share", "designation", "asset"):
                cur.execute(f"DELETE FROM {table} WHERE asset_id = ANY(%s)", (asset_ids,))
        cur.execute(
            """
            DELETE FROM estate_profile e WHERE e.estate_id = %s
              AND NOT EXISTS (SELECT 1 FROM release_request r WHERE r.estate_id = e.estate_id)
              AND NOT EXISTS (SELECT 1 FROM asset a WHERE a.estate_id = e.estate_id)
            """,
            (vault_id,),
        )

    cur.execute(
        """
        UPDATE person p SET display_name = 'Erased User', contact_email = NULL, contact_phone = NULL
        WHERE p.created_by_owner_id = %s AND p.account_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM nomination n WHERE p.person_id IN (n.nominee_person_id, n.appointee_person_id))
          AND NOT EXISTS (SELECT 1 FROM ownership_share o WHERE o.person_id = p.person_id)
          AND NOT EXISTS (SELECT 1 FROM designation d WHERE d.claimant_person_id = p.person_id)
          AND NOT EXISTS (SELECT 1 FROM document d WHERE d.uploader_person_id = p.person_id)
          AND NOT EXISTS (SELECT 1 FROM estate_profile e WHERE e.owner_person_id = p.person_id)
          AND NOT EXISTS (SELECT 1 FROM release_request r WHERE r.claimant_person_id = p.person_id)
          AND NOT EXISTS (SELECT 1 FROM workflow_permission wp WHERE wp.claimant_person_id = p.person_id)
          AND NOT EXISTS (SELECT 1 FROM correction c WHERE c.claimant_person_id = p.person_id)
        """,
        (person_id,),
    )
    if vault:
        cur.execute(
            """
            UPDATE notification n SET delivery_detail = 'Sent via SMTP'
            FROM release_request r WHERE n.request_id = r.request_id AND r.estate_id = %s
              AND n.channel = 'EMAIL' AND n.delivery_detail LIKE 'Sent via SMTP to %%'
            """,
            (vault[0],),
        )
    return document_ids


def _execute_erasure(user, actor_ref, response):
    person_id = user["person_id"]
    account_id = user["account_id"]
    with get_pg_conn() as conn, conn.cursor() as cur:
        lock_active_account(cur, account_id, exclusive=True)
        blocked, vault = _lock_and_check_retention(cur, user)
        if blocked:
            write_audit(cur, "DPDP_ERASURE_BLOCKED_ACTIVE_WORKFLOW", actor_ref, "PERSON", str(person_id))
            conn.commit()
            raise HTTPException(
                status_code=409,
                detail="Erasure is blocked while an active claim or asset release requires retention.",
            )

        if user["role"] == "OWNER":
            document_ids = _erase_owner_data(cur, person_id, vault)
        else:
            cur.execute(
                """
                DELETE FROM document d WHERE d.uploader_person_id = %s
                  AND d.document_type <> 'DEATH_CERTIFICATE'
                  AND EXISTS (SELECT 1 FROM workflow_document wd WHERE wd.document_id = d.document_id)
                  AND NOT EXISTS (SELECT 1 FROM release_request r WHERE r.certificate_document_id = d.document_id)
                  AND NOT EXISTS (SELECT 1 FROM document_asset da WHERE da.document_id = d.document_id)
                RETURNING document_id
                """,
                (person_id,),
            )
            document_ids = [row[0] for row in cur.fetchall()]

        cur.executemany(
            "INSERT INTO claimant_proof_cleanup (document_id) VALUES (%s) ON CONFLICT DO NOTHING",
            [(doc_id,) for doc_id in document_ids],
        )
        cur.execute("DELETE FROM user_session WHERE account_id = %s", (account_id,))
        cur.execute(
            "UPDATE person SET display_name = 'Erased User', contact_email = NULL, contact_phone = NULL WHERE person_id = %s",
            (person_id,),
        )
        cur.execute(
            """
            UPDATE account SET is_erased = TRUE, password_hash = '!ERASED!',
                username = 'erased_' || account_id || '_' || substr(md5(random()::text || clock_timestamp()::text), 1, 8)
            WHERE account_id = %s
            """,
            (account_id,),
        )
        write_audit(cur, "DPDP_DATA_ERASURE_COMPLETED", actor_ref, "PERSON", str(person_id))
        cur.execute(
            """
            SELECT event_id, action, occurred_at, target_type, target_ref FROM audit_event
            WHERE actor_ref = %s ORDER BY event_id DESC LIMIT 50
            """,
            (actor_ref,),
        )
        recent_log = _rows_to_dicts(cur)
    for doc_id in document_ids:
        purge_claimant_proof(doc_id)
    response.delete_cookie(COOKIE_NAME)
    return {
        "status": "erased", "erased": True, "request_type": "DATA_ERASURE",
        "actor_ref": actor_ref, "recent_audit_log": recent_log, "export_bundle": None,
    }


@router.post("/privacy/requests")
def submit_privacy_request(payload: PrivacyRequestIn, response: Response, user: dict = Depends(get_current_user)):
    actor_ref = make_actor_ref(user["account_id"])
    if payload.request_type == "DATA_ERASURE":
        return _execute_erasure(user, actor_ref, response)
    with get_pg_conn() as conn, conn.cursor() as cur:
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
