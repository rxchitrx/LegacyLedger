import logging

import psycopg
from pymongo.errors import PyMongoError

from legacyledger.db import get_mongo_db, get_pg_conn
from legacyledger.storage.vault import delete_object

log = logging.getLogger(__name__)


def purge_claimant_proof(document_id: int) -> None:
    try:
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT 1 FROM claimant_proof_cleanup WHERE document_id = %s FOR UPDATE SKIP LOCKED",
                (document_id,),
            )
            if not cur.fetchone():
                return

            mongo = get_mongo_db()
            versions = mongo["file_versions"]
            query = {"pg_document_id": document_id}
            for version in versions.find(query, {"vault_object_id": 1}):
                if version.get("vault_object_id"):
                    delete_object(version["vault_object_id"])
            versions.delete_many(query)
            mongo["extraction_candidates"].delete_many(query)
            cur.execute("DELETE FROM claimant_proof_cleanup WHERE document_id = %s", (document_id,))
    except (OSError, PyMongoError, psycopg.Error):
        log.exception("Vault document %s cleanup will be retried", document_id)


def retry_claimant_proof_cleanup() -> None:
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT document_id FROM claimant_proof_cleanup ORDER BY queued_at LIMIT 50")
        pending = cur.fetchall()
    for (document_id,) in pending:
        purge_claimant_proof(document_id)
