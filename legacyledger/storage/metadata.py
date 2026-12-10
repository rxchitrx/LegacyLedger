from legacyledger.db import get_mongo_db


def latest_file_versions(document_ids) -> dict[int, dict]:
    ids = list(set(document_ids))
    if not ids:
        return {}
    versions = get_mongo_db()["file_versions"].aggregate([
        {"$match": {"pg_document_id": {"$in": ids}}},
        {"$sort": {"uploaded_at": -1, "_id": -1}},
        {"$group": {"_id": "$pg_document_id", "version": {"$first": "$$ROOT"}}},
    ])
    return {row["_id"]: row["version"] for row in versions}


def add_file_metadata(rows: list[dict]) -> list[dict]:
    versions = latest_file_versions(row["document_id"] for row in rows)
    for row in rows:
        document_id = row["document_id"]
        version = versions.get(document_id, {})
        row["filename"] = version.get("filename") or f"document_{document_id}"
        row["uploaded_at"] = row.pop("proof_uploaded_at", None) or version.get("uploaded_at")
    return rows
