from datetime import datetime, timezone
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field
import psycopg

from legacyledger.auth import get_current_user
from legacyledger.config import HMAC_KEY
from legacyledger.db import get_mongo_db, get_pg_conn, make_actor_ref, write_audit
from legacyledger.extraction.extractor import extract_statement_candidates
from legacyledger.storage.vault import delete_object, encrypt_and_store, read_and_decrypt

router = APIRouter(tags=["Documents & Extraction"])

ALLOWED_EXTENSIONS = (".pdf", ".png", ".jpg", ".jpeg", ".txt")
MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB


class ConfirmExtractionIn(BaseModel):
    institution_id: int
    asset_type: str = Field(..., min_length=2)
    raw_identifier: str = Field(..., min_length=4)


@router.post("/owner/documents")
async def upload_document(
    document_type: str = Form(...),
    asset_ids: str = Form("", description="Comma-separated asset IDs (optional M:N links)"),
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can upload estate documents")

    filename = file.filename or "upload.pdf"
    if not filename.lower().endswith(ALLOWED_EXTENSIONS):
        raise HTTPException(status_code=400, detail=f"Unsupported file type. Allowed: {ALLOWED_EXTENSIONS}")

    raw_bytes = await file.read()
    if not raw_bytes or len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="File must be non-empty and <= 10 MB")

    # 1. Encrypt and write to local AES-256-GCM vault (ADR 0017)
    vault_meta = encrypt_and_store(raw_bytes)
    vault_object_id = vault_meta["vault_object_id"]

    # 2. Insert canonical metadata into PostgreSQL (compensating vault cleanup on failure)
    linked_ids = [int(x.strip()) for x in asset_ids.split(",") if x.strip().isdigit()]
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "INSERT INTO document (uploader_person_id, document_type) VALUES (%s, %s) RETURNING document_id;",
                (user["person_id"], document_type),
            )
            document_id = cur.fetchone()[0]
            for aid in linked_ids:
                cur.execute(
                    "INSERT INTO document_asset (document_id, asset_id) VALUES (%s, %s) ON CONFLICT DO NOTHING;",
                    (document_id, aid),
                )
            write_audit(cur, "DOCUMENT_UPLOADED", make_actor_ref(user["account_id"]), "DOCUMENT", str(document_id))
            conn.commit()
    except psycopg.Error as exc:
        delete_object(vault_object_id)
        raise HTTPException(status_code=400, detail=str(exc).strip())

    # 3. Local-first extraction + MongoDB file_versions & extraction_candidates (ADR 0001)
    extraction = extract_statement_candidates(raw_bytes, filename)
    extraction_id = f"ext_{uuid.uuid4().hex[:12]}"
    version_id = f"ver_{uuid.uuid4().hex[:12]}"
    now = datetime.now(timezone.utc)

    mongo_db = get_mongo_db()
    mongo_db["file_versions"].insert_one(
        {
            "version_id": version_id,
            "pg_document_id": document_id,
            "filename": filename,
            "vault_object_id": vault_object_id,
            "encryption": vault_meta["encryption"],
            "sha256": vault_meta["sha256"],
            "size_bytes": vault_meta["size_bytes"],
            "uploaded_at": now,
        }
    )
    mongo_db["extraction_candidates"].insert_one(
        {
            "extraction_id": extraction_id,
            "pg_document_id": document_id,
            "owner_person_id": user["person_id"],
            "engine": extraction["engine"],
            "status": "PENDING_OWNER_REVIEW",
            "extracted_fields": extraction["extracted_fields"],
            "created_at": now,
        }
    )

    return {
        "document_id": document_id,
        "version_id": version_id,
        "extraction_id": extraction_id,
        "vault_object_id": vault_object_id,
        "extracted_fields": extraction["extracted_fields"],
        "engine": extraction["engine"],
    }


@router.get("/owner/extractions")
def list_pending_extractions(user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can review extraction candidates")
    mongo_db = get_mongo_db()
    docs = list(
        mongo_db["extraction_candidates"].find(
            {"status": "PENDING_OWNER_REVIEW"},
            {"_id": 0},
        )
    )
    return docs


@router.post("/owner/extractions/{extraction_id}/confirm")
def confirm_extraction(
    extraction_id: str,
    payload: ConfirmExtractionIn,
    user: dict = Depends(get_current_user),
):
    """Promotes owner-confirmed candidate to PostgreSQL ASSET & purges temp candidate (ADR 0041)."""
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can confirm extraction candidates")

    mongo_db = get_mongo_db()
    cand = mongo_db["extraction_candidates"].find_one({"extraction_id": extraction_id})
    if not cand:
        raise HTTPException(status_code=404, detail="Extraction candidate not found")

    mask = f"XXXX-XXXX-{payload.raw_identifier[-4:]}"
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT estate_id FROM estate_profile WHERE owner_person_id = %s;", (user["person_id"],))
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Estate profile not found")
            estate_id = row[0]

            cur.execute(
                """
                INSERT INTO asset (estate_id, institution_id, asset_type, account_mask, identifier_hash)
                VALUES (%s, %s, %s, %s, encode(hmac(%s, %s, 'sha256'), 'hex'))
                RETURNING asset_id;
                """,
                (estate_id, payload.institution_id, payload.asset_type, mask, payload.raw_identifier, HMAC_KEY),
            )
            asset_id = cur.fetchone()[0]
            if cand.get("pg_document_id"):
                cur.execute(
                    "INSERT INTO document_asset (document_id, asset_id) VALUES (%s, %s) ON CONFLICT DO NOTHING;",
                    (cand["pg_document_id"], asset_id),
                )
            write_audit(cur, "EXTRACTION_CONFIRMED", make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
            conn.commit()
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=str(exc).strip())

    # Purge temporary candidate per ADR 0041
    mongo_db["extraction_candidates"].delete_one({"extraction_id": extraction_id})
    return {"status": "promoted", "asset_id": asset_id, "purged_extraction_id": extraction_id}


@router.get("/documents/{document_id}/download")
def download_document(document_id: int, user: dict = Depends(get_current_user)):
    """RBAC-checked AES-256-GCM decrypt & audited download (ADR 0017, 0039)."""
    with get_pg_conn() as conn, conn.cursor() as cur:
        if user["role"] == "OWNER":
            cur.execute(
                "SELECT document_id FROM document WHERE document_id = %s AND uploader_person_id = %s;",
                (document_id, user["person_id"]),
            )
            allowed = cur.fetchone() is not None
        else:
            cur.execute(
                """
                SELECT 1
                FROM document_asset da
                JOIN asset_release_notice n ON n.asset_id = da.asset_id
                JOIN workflow w ON w.notice_id = n.notice_id
                JOIN workflow_permission wp ON wp.workflow_id = w.workflow_id
                WHERE da.document_id = %s AND wp.claimant_person_id = %s
                LIMIT 1;
                """,
                (document_id, user["person_id"]),
            )
            allowed = cur.fetchone() is not None

        if not allowed:
            raise HTTPException(status_code=403, detail="Not authorized to download this document")

        mongo_db = get_mongo_db()
        version = mongo_db["file_versions"].find_one(
            {"pg_document_id": document_id},
            sort=[("uploaded_at", -1)],
        )
        if not version:
            raise HTTPException(status_code=404, detail="Encrypted file version not found in MongoDB")

        try:
            plaintext = read_and_decrypt(version["vault_object_id"])
        except FileNotFoundError:
            raise HTTPException(status_code=404, detail="Encrypted file missing from vault")

        write_audit(cur, "DOCUMENT_DOWNLOADED", make_actor_ref(user["account_id"]), "DOCUMENT", str(document_id))
        conn.commit()

    filename = version.get("filename", f"document_{document_id}.bin")
    return Response(
        content=plaintext,
        media_type="application/octet-stream",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
