from contextlib import contextmanager
import psycopg
from pymongo import MongoClient
from legacyledger.config import MONGO_URI, PG_DSN

_mongo_client: MongoClient | None = None


@contextmanager
def get_pg_conn():
    with psycopg.connect(PG_DSN) as conn:
        yield conn


def get_mongo_db():
    global _mongo_client
    if _mongo_client is None:
        _mongo_client = MongoClient(MONGO_URI)
    return _mongo_client["legacyledger"]


def make_actor_ref(account_id: int | None) -> str | None:
    """Pseudonymous actor reference for human actions; NULL for system worker (ADR 0041)."""
    if account_id is None:
        return None
    return f"acct:{account_id}"


def write_audit(cur, action: str, actor_ref: str | None, target_type: str, target_ref: str) -> None:
    cur.execute(
        """
        INSERT INTO audit_event (action, actor_ref, target_type, target_ref)
        VALUES (%s, %s, %s, %s);
        """,
        (action, actor_ref, target_type, str(target_ref)),
    )
