from datetime import datetime, timezone
from pathlib import Path
import re
from urllib.parse import quote
import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import Field, field_validator
import psycopg
from pymongo.errors import PyMongoError

from api.routes.owner import AssetMetadataIn
from legacyledger.auth import get_current_user
from legacyledger.estate import lock_editable_estate, require_estate_assets
from legacyledger.config import HMAC_KEY
from legacyledger.db import get_mongo_db, get_pg_conn, make_actor_ref, write_audit
from legacyledger.extraction.extractor import (
    MAX_UPLOAD_BYTES,
    DocumentValidationError,
    extract_statement_candidates,
)
from legacyledger.nlp.doc_classifier import OWNER_DOCUMENT_TYPES
from legacyledger.nlp.financial_ner import institution_key
from legacyledger.nlp.name_matcher import match_person_name
from legacyledger.storage.metadata import file_version_history, latest_file_versions
from legacyledger.storage.proof_cleanup import purge_claimant_proof
from legacyledger.storage.vault import delete_object, encrypt_and_store, read_and_decrypt

router = APIRouter(tags=["Documents & Extraction"])


class ConfirmExtractionIn(AssetMetadataIn):
    institution_id: int
    asset_type: str = Field(..., min_length=2)
    raw_identifier: str = Field(..., min_length=4, max_length=80)

    @field_validator("raw_identifier")
    @classmethod
    def require_full_identifier(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 4 or re.search(r"[*•]|X{3,}", cleaned, re.IGNORECASE):
            raise ValueError("Enter the full identifier shown on the original document.")
        return cleaned


@router.get("/owner/documents")
def list_owner_documents(user: dict = Depends(get_current_user)):
    """Lists all owner documents with linked asset_ids and MongoDB filename metadata."""
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can list vault documents")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT d.document_id, d.document_type, d.is_optional,
                   COALESCE(array_agg(da.asset_id) FILTER (WHERE da.asset_id IS NOT NULL), '{}') AS asset_ids
            FROM document d
            LEFT JOIN document_asset da ON da.document_id = d.document_id
            WHERE d.uploader_person_id = %s
            GROUP BY d.document_id, d.document_type, d.is_optional
            ORDER BY d.document_id DESC;
            """,
            (user["person_id"],),
        )
        rows = cur.fetchall()

    versions = latest_file_versions(row[0] for row in rows)
    results = []
    for doc_id, doc_type, is_opt, asset_ids in rows:
        ver = versions.get(doc_id)
        results.append(
            {
                "document_id": doc_id,
                "document_type": doc_type,
                "is_optional": is_opt,
                "asset_ids": list(asset_ids),
                "filename": ver.get("filename") if ver else None,
                "version_id": ver.get("version_id") if ver else None,
                "version_count": ver["version_count"] if ver else 0,
                "uploaded_at": ver.get("uploaded_at") if ver else None,
            }
        )
    return results


@router.get("/owner/documents/{document_id}/versions")
def list_document_versions(document_id: int, user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can view vault document history")
    with get_pg_conn() as conn, conn.cursor() as cur:
        _require_owner_document(cur, document_id, user["person_id"])
    return file_version_history(document_id)


@router.post("/owner/documents/{document_id}/versions", status_code=201)
def upload_document_version(
    document_id: int, file: UploadFile = File(...), user: dict = Depends(get_current_user),
):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can upload vault document versions")

    versions = get_mongo_db()["file_versions"]
    identity = {"pg_document_id": document_id, "version_id": f"ver_{uuid.uuid4().hex}"}
    vault_meta = None
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            lock_editable_estate(cur, user["person_id"])
            document_type = _require_owner_document(cur, document_id, user["person_id"])
            if document_type == "DEATH_CERTIFICATE":
                raise HTTPException(status_code=409, detail="Release certificates cannot be replaced here.")
            filename = file.filename or "upload.pdf"
            raw_bytes = file.file.read(MAX_UPLOAD_BYTES + 1)
            try:
                extract_statement_candidates(raw_bytes, filename, document_type)
            except DocumentValidationError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

            history = file_version_history(document_id)
            number = max((version["version_number"] for version in history), default=0) + 1
            now = datetime.now(timezone.utc)
            vault_meta = encrypt_and_store(raw_bytes)
            versions.insert_one({
                **identity, "filename": filename, "version_number": number, "uploaded_at": now, **vault_meta,
            })
            write_audit(cur, "DOCUMENT_VERSION_UPLOADED", make_actor_ref(user["account_id"]), "DOCUMENT", str(document_id))
    except (OSError, psycopg.Error, PyMongoError) as exc:
        if vault_meta:
            try:
                versions.delete_one(identity)
            except PyMongoError:
                pass
            delete_object(vault_meta["vault_object_id"])
        raise HTTPException(status_code=503, detail="The new document version could not be saved. Try again.") from exc

    return {
        "version_id": identity["version_id"], "version_number": number, "filename": filename,
        "uploaded_at": now, "size_bytes": vault_meta["size_bytes"], "sha256": vault_meta["sha256"],
        "is_latest": True,
    }


@router.delete("/owner/documents/{document_id}")
def delete_owner_document(document_id: int, user: dict = Depends(get_current_user)):
    """Deletes an owner document (fires ADR 0012 integrity trigger on document_asset cascade)."""
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can delete vault documents")

    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            cur.execute(
                "SELECT document_id FROM document WHERE document_id = %s AND uploader_person_id = %s;",
                (document_id, user["person_id"]),
            )
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Document not found")

            cur.execute("INSERT INTO claimant_proof_cleanup (document_id) VALUES (%s) ON CONFLICT DO NOTHING",
                        (document_id,))
            cur.execute("DELETE FROM document WHERE document_id = %s;", (document_id,))
            write_audit(cur, "DOCUMENT_DELETED", make_actor_ref(user["account_id"]), "DOCUMENT", str(document_id))
            conn.commit()
    except psycopg.Error as exc:
        raise HTTPException(status_code=400, detail=exc.diag.message_primary or "The document change could not be saved.")

    purge_claimant_proof(document_id)

    return {"status": "deleted", "document_id": document_id}


def _consistency_warnings(cur, linked_ids: list[int], fields: list[dict]) -> list[str]:
    if not linked_ids:
        return []
    institutions = {institution_key(item["value"]) for item in fields if item["field"] == "institution_name"}
    suffixes = {item["value"][-4:].upper() for item in fields if item["field"] == "account_mask"}
    nominees = {item["value"] for item in fields if item["field"] == "nominee_name"}

    cur.execute(
        """
        SELECT a.asset_id, i.name, a.account_mask,
               ARRAY(SELECT p.display_name FROM nomination n
                     JOIN person p ON p.person_id = n.nominee_person_id
                     WHERE n.asset_id = a.asset_id)
        FROM asset a JOIN institution i ON i.institution_id = a.institution_id
        WHERE a.asset_id = ANY(%s)
        ORDER BY a.asset_id
        """,
        (linked_ids,),
    )
    warnings = []
    for asset_id, institution, account_mask, recorded_nominees in cur.fetchall():
        recorded_institutions = {institution_key(name) for name in re.split(r"\s+/\s+", institution)}
        if institutions and not institutions.intersection(recorded_institutions):
            warnings.append(f"The detected institution differs from the recorded institution for asset #{asset_id}.")
        if suffixes and account_mask and account_mask[-4:].upper() not in suffixes:
            warnings.append(f"The detected account or reference last four characters differ for asset #{asset_id}.")
        if nominees and recorded_nominees and not any(
            match_person_name(detected, recorded)["matched"]
            for detected in nominees for recorded in recorded_nominees
        ):
            warnings.append(f"The detected nominee name does not match the recorded nominations for asset #{asset_id}.")
    return warnings


@router.post("/owner/documents")
def upload_document(
    document_type: str = Form(...),
    asset_ids: str = Form("", description="Comma-separated asset IDs (optional M:N links)"),
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can upload vault documents")

    filename = file.filename or "upload.pdf"
    if document_type != "AUTO" and document_type not in OWNER_DOCUMENT_TYPES:
        raise HTTPException(status_code=422, detail="Choose a supported document type.")
    raw_bytes = file.file.read(MAX_UPLOAD_BYTES + 1)
    try:
        extraction = extract_statement_candidates(raw_bytes, filename, document_type)
    except DocumentValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    linked_ids = [int(x.strip()) for x in asset_ids.split(",") if x.strip().isdigit()]
    vault_object_id = None
    fields = extraction["extracted_fields"]
    extraction_id = f"ext_{uuid.uuid4().hex}" if (extraction["asset_type"] and not linked_ids) else None
    version_id = f"ver_{uuid.uuid4().hex}"
    now = datetime.now(timezone.utc)
    mongo_db = get_mongo_db()
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            require_estate_assets(cur, estate_id, linked_ids)
            warnings = _consistency_warnings(cur, linked_ids, fields)
            vault_meta = encrypt_and_store(raw_bytes)
            vault_object_id = vault_meta["vault_object_id"]
            cur.execute(
                "INSERT INTO document (uploader_person_id, document_type) VALUES (%s, %s) RETURNING document_id;",
                (user["person_id"], extraction["document_type"]),
            )
            document_id = cur.fetchone()[0]
            for aid in set(linked_ids):
                cur.execute("INSERT INTO document_asset (document_id, asset_id) VALUES (%s, %s)", (document_id, aid))
            if linked_ids:
                cur.execute("UPDATE asset SET documentation_status = 'READY' WHERE asset_id = ANY(%s)", (linked_ids,))
            write_audit(cur, "DOCUMENT_UPLOADED", make_actor_ref(user["account_id"]), "DOCUMENT", str(document_id))

            mongo_db["file_versions"].insert_one({
                "version_id": version_id, "pg_document_id": document_id, "filename": filename,
                "uploaded_at": now, "version_number": 1, **vault_meta,
            })
            if extraction_id:
                mongo_db["extraction_candidates"].insert_one({
                    "extraction_id": extraction_id, "pg_document_id": document_id,
                    "owner_person_id": user["person_id"], "engine": extraction["engine"],
                    "asset_type": extraction["asset_type"], "status": "PENDING_OWNER_REVIEW",
                    "extracted_fields": fields, "created_at": now,
                    "detected_document_type": extraction["detected_document_type"],
                    "classification_confidence": extraction["classification_confidence"],
                })
    except (psycopg.Error, PyMongoError) as exc:
        if vault_object_id:
            try:
                mongo_db["file_versions"].delete_one({"version_id": version_id})
                if extraction_id:
                    mongo_db["extraction_candidates"].delete_one({"extraction_id": extraction_id})
            except PyMongoError:
                pass
            delete_object(vault_object_id)
        raise HTTPException(status_code=503, detail="The document could not be saved. Try again.") from exc

    return {
        "document_id": document_id,
        "version_id": version_id,
        "extraction_id": extraction_id,
        "vault_object_id": vault_object_id,
        "extracted_fields": extraction["extracted_fields"],
        "engine": extraction["engine"],
        "detected_document_type": extraction["detected_document_type"],
        "classification_confidence": extraction["classification_confidence"],
        "consistency_warnings": warnings,
    }


@router.get("/owner/extractions")
def list_pending_extractions(user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can review extraction candidates")
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT document_id FROM document WHERE uploader_person_id = %s", (user["person_id"],))
        document_ids = [row[0] for row in cur.fetchall()]
    return list(get_mongo_db()["extraction_candidates"].find(
        {"status": "PENDING_OWNER_REVIEW", "pg_document_id": {"$in": document_ids}}, {"_id": 0},
    ))


@router.post("/owner/extractions/{extraction_id}/confirm")
def confirm_extraction(
    extraction_id: str,
    payload: ConfirmExtractionIn,
    user: dict = Depends(get_current_user),
):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can confirm extraction candidates")

    mongo_db = get_mongo_db()
    mask = f"XXXX-XXXX-{payload.raw_identifier[-4:]}"
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            estate_id = lock_editable_estate(cur, user["person_id"])
            cand = mongo_db["extraction_candidates"].find_one({
                "extraction_id": extraction_id, "status": "PENDING_OWNER_REVIEW",
            })
            if not cand:
                raise HTTPException(status_code=404, detail="Extraction candidate not found")
            _require_owner_document(cur, cand.get("pg_document_id"), user["person_id"])
            fields = cand.get("extracted_fields", [])
            has_identifier = bool(fields.get("account_mask")) if isinstance(fields, dict) else any(
                isinstance(field, dict) and field.get("field") == "account_mask" for field in fields
            )
            if not has_identifier:
                raise HTTPException(status_code=422, detail="Upload a statement with a readable identifier before confirming.")

            cur.execute(
                """
                INSERT INTO asset (estate_id, institution_id, asset_type, account_mask, identifier_hash,
                                   branch_name, value_band, maturity_date, handoff_note)
                VALUES (%s, %s, %s, %s, encode(hmac(%s, %s, 'sha256'), 'hex'), %s, %s, %s, %s)
                RETURNING asset_id;
                """,
                (estate_id, payload.institution_id, payload.asset_type, mask, payload.raw_identifier, HMAC_KEY,
                 payload.branch_name, payload.value_band, payload.maturity_date, payload.handoff_note),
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
        raise HTTPException(status_code=400, detail=exc.diag.message_primary or "The document change could not be saved.")

    mongo_db["extraction_candidates"].delete_one({"extraction_id": extraction_id})
    return {"status": "promoted", "asset_id": asset_id, "purged_extraction_id": extraction_id}


@router.delete("/owner/extractions/{extraction_id}")
def dismiss_extraction(extraction_id: str, user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can dismiss extraction candidates")
    candidates = get_mongo_db()["extraction_candidates"]
    pending = {"extraction_id": extraction_id, "status": "PENDING_OWNER_REVIEW"}
    with get_pg_conn() as conn, conn.cursor() as cur:
        lock_editable_estate(cur, user["person_id"])
        candidate = candidates.find_one(pending)
        if not candidate:
            raise HTTPException(status_code=404, detail="Extraction candidate not found")
        _require_owner_document(cur, candidate.get("pg_document_id"), user["person_id"])
        candidates.delete_one({"_id": candidate["_id"], **pending})
    return {"status": "dismissed", "extraction_id": extraction_id}


def _require_owner_document(cur, document_id, person_id):
    cur.execute(
        "SELECT document_type FROM document WHERE document_id = %s AND uploader_person_id = %s",
        (document_id, person_id),
    )
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Document not found")
    return row[0]


def _set_document_link(document_id, asset_id, user, *, link):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can update vault links")
    with get_pg_conn() as conn, conn.cursor() as cur:
        estate_id = lock_editable_estate(cur, user["person_id"])
        require_estate_assets(cur, estate_id, [asset_id])
        _require_owner_document(cur, document_id, user["person_id"])
        if link:
            cur.execute(
                "INSERT INTO document_asset (document_id, asset_id) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                (document_id, asset_id),
            )
        else:
            # The deletion integrity trigger checks remaining links and demotes the asset.
            cur.execute("DELETE FROM document_asset WHERE document_id = %s AND asset_id = %s", (document_id, asset_id))
        changed = cur.rowcount
        if link:
            cur.execute("UPDATE asset SET documentation_status = 'READY' WHERE asset_id = %s", (asset_id,))
        if changed:
            action = "DOCUMENT_LINKED" if link else "DOCUMENT_UNLINKED"
            write_audit(cur, action, make_actor_ref(user["account_id"]), "ASSET", str(asset_id))
    return {"document_id": document_id, "asset_id": asset_id, "status": "linked" if link else "unlinked"}


@router.post("/owner/documents/{document_id}/assets/{asset_id}")
def link_owner_document(document_id: int, asset_id: int, user: dict = Depends(get_current_user)):
    return _set_document_link(document_id, asset_id, user, link=True)


@router.delete("/owner/documents/{document_id}/assets/{asset_id}")
def unlink_owner_document(document_id: int, asset_id: int, user: dict = Depends(get_current_user)):
    return _set_document_link(document_id, asset_id, user, link=False)


MEDIA_TYPES = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".txt": "text/plain; charset=utf-8",
}


@router.get("/documents/{document_id}/download")
def download_document(
    document_id: int, inline: bool = False, version_id: str | None = None, user: dict = Depends(get_current_user),
):
    with get_pg_conn() as conn, conn.cursor() as cur:
        if user["role"] == "OWNER":
            cur.execute(
                """
                SELECT 1 FROM document d
                WHERE d.document_id = %s AND (
                    d.uploader_person_id = %s OR EXISTS (
                        SELECT 1 FROM release_request r JOIN estate_profile e USING (estate_id)
                        WHERE r.certificate_document_id = d.document_id AND e.owner_person_id = %s
                    )
                )
                """,
                (document_id, user["person_id"], user["person_id"]),
            )
        else:
            cur.execute(
                """
                SELECT 1 FROM v_authorized_claimant_documents
                WHERE document_id = %s AND claimant_person_id = %s LIMIT 1
                """,
                (document_id, user["person_id"]),
            )

        if not cur.fetchone():
            raise HTTPException(status_code=403, detail="Not authorized to download this document")

        if version_id is None:
            version = latest_file_versions([document_id]).get(document_id)
        else:
            version = get_mongo_db()["file_versions"].find_one({
                "pg_document_id": document_id, "version_id": version_id,
            })
        if not version or not version.get("vault_object_id"):
            raise HTTPException(status_code=404, detail="Encrypted file version not found in the vault")

        try:
            plaintext = read_and_decrypt(version["vault_object_id"])
        except FileNotFoundError:
            raise HTTPException(status_code=404, detail="Encrypted file missing from vault")

        write_audit(cur, "DOCUMENT_DOWNLOADED", make_actor_ref(user["account_id"]), "DOCUMENT", str(document_id))

    filename = Path((version.get("filename") or f"document_{document_id}.bin").replace(chr(92), "/")).name
    disposition = "inline" if inline else "attachment"
    fallback = re.sub(r'[^ -~]|["\\]', "_", filename)
    content_disposition = f'{disposition}; filename="{fallback}"'
    if fallback != filename:
        content_disposition += f"; filename*=UTF-8''{quote(filename, safe='')}"
    return Response(
        content=plaintext,
        media_type=MEDIA_TYPES.get(Path(filename).suffix.lower(), "application/octet-stream"),
        headers={
            "Content-Disposition": content_disposition,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
