from legacyledger.db import get_mongo_db


def latest_file_versions(document_ids) -> dict[int, dict]:
    ids = list(set(document_ids))
    if not ids:
        return {}
    versions = get_mongo_db()["file_versions"].aggregate([
        {"$match": {"pg_document_id": {"$in": ids}}},
        {"$sort": {"uploaded_at": -1, "_id": -1}},
        {"$group": {"_id": "$pg_document_id", "version": {"$first": "$$ROOT"}, "version_count": {"$sum": 1}}},
    ])
    return {row["_id"]: {**row["version"], "version_count": row["version_count"]} for row in versions}


def file_version_history(document_id: int) -> list[dict]:
    fields = ("version_id", "version_number", "filename", "uploaded_at", "size_bytes", "sha256")
    versions = get_mongo_db()["file_versions"].find(
        {"pg_document_id": document_id}, {field: 1 for field in fields},
    ).sort([("uploaded_at", 1), ("_id", 1)])
    history = []
    for index, version in enumerate(versions, start=1):
        entry = {field: version.get(field) for field in fields}
        entry["version_number"] = version.get("version_number") or index
        entry["is_latest"] = False
        history.append(entry)
    if history:
        history[-1]["is_latest"] = True
    return history[::-1]


def add_file_metadata(rows: list[dict]) -> list[dict]:
    versions = latest_file_versions(row["document_id"] for row in rows)
    for row in rows:
        document_id = row["document_id"]
        version = versions.get(document_id, {})
        row["filename"] = version.get("filename") or f"document_{document_id}"
        row["uploaded_at"] = row.pop("proof_uploaded_at", None) or version.get("uploaded_at")
    return rows
