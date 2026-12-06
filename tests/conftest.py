import psycopg
import pytest
from fastapi.testclient import TestClient

from api.main import app
from legacyledger.config import PG_DSN
from legacyledger.db import get_mongo_db

SEED_PASSWORDS = {
    "arjun.owner": "owner_demo_pass",
    "priya.owner": "owner_demo_pass",
    "meera.claimant": "claimant_demo_pass",
}


@pytest.fixture()
def pg_conn():
    """Transactional PostgreSQL connection that rolls back changes after each test."""
    conn = psycopg.connect(PG_DSN, autocommit=False)
    try:
        yield conn
    finally:
        conn.rollback()
        conn.close()


@pytest.fixture()
def mongo_db():
    return get_mongo_db()


@pytest.fixture()
def make_client():
    """Factory returning isolated TestClient instances with independent cookie jars."""
    clients = []

    def _factory(username: str | None = None, password: str | None = None) -> TestClient:
        c = TestClient(app)
        clients.append(c)
        if username:
            pw = password or SEED_PASSWORDS.get(username, "owner_demo_pass")
            res = c.post("/auth/login", json={"username": username, "password": pw})
            assert res.status_code == 200, f"Login failed for {username}: {res.text}"
        return c

    yield _factory
    for c in clients:
        c.close()


@pytest.fixture(scope="session")
def demo_accounts():
    """Discovers an ACTIVE OWNER and a CLAIMANT username from PostgreSQL."""
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT a.username
            FROM account a
            JOIN person p ON p.account_id = a.account_id
            JOIN estate_profile e ON e.owner_person_id = p.person_id
            WHERE a.role = 'OWNER' AND e.status = 'ACTIVE'
            ORDER BY a.account_id LIMIT 1;
            """
        )
        owner_row = cur.fetchone()
        cur.execute("SELECT username FROM account WHERE role = 'CLAIMANT' ORDER BY account_id LIMIT 1;")
        claimant_row = cur.fetchone()
    assert owner_row and claimant_row, "Run bash scripts/reset_demo.sh before running pytest"
    return {"owner": owner_row[0], "claimant": claimant_row[0]}
