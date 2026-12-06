import os
import psycopg
import pytest
from fastapi.testclient import TestClient

from api.main import app
from legacyledger.config import MONGO_URI, PG_DSN
from legacyledger.db import get_mongo_db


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

    def _factory(username: str | None = None, password: str = "demo1234") -> TestClient:
        c = TestClient(app)
        clients.append(c)
        if username:
            res = c.post("/auth/login", json={"username": username, "password": password})
            assert res.status_code == 200, f"Login failed for {username}: {res.text}"
        return c

    yield _factory
    for c in clients:
        c.close()


@pytest.fixture(scope="session")
def demo_accounts():
    """Discovers one seeded OWNER and one seeded CLAIMANT username from PostgreSQL."""
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute("SELECT username FROM account WHERE role = 'OWNER' ORDER BY account_id LIMIT 1;")
        owner_row = cur.fetchone()
        cur.execute("SELECT username FROM account WHERE role = 'CLAIMANT' ORDER BY account_id LIMIT 1;")
        claimant_row = cur.fetchone()
    assert owner_row and claimant_row, "Run bash scripts/reset_demo.sh before running pytest"
    return {"owner": owner_row[0], "claimant": claimant_row[0]}