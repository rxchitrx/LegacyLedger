import secrets
from datetime import datetime, timedelta, timezone
from fastapi import HTTPException, Request
import psycopg
from legacyledger.config import COOKIE_NAME, PG_DSN, SESSION_TTL_HOURS


def verify_credentials(username: str, password: str) -> dict | None:
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT a.account_id, p.person_id, a.username, p.display_name, a.role
            FROM account a
            JOIN person p ON p.account_id = a.account_id
            WHERE a.username = %s
              AND a.password_hash = crypt(%s, a.password_hash);
            """,
            (username, password),
        )
        row = cur.fetchone()
        if not row:
            return None
        return {
            "account_id": row[0],
            "person_id": row[1],
            "username": row[2],
            "display_name": row[3],
            "role": row[4],
        }


def create_session(account_id: int) -> str:
    token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=SESSION_TTL_HOURS)
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO user_session (session_token, account_id, expires_at) VALUES (%s, %s, %s);",
            (token, account_id, expires_at),
        )
        conn.commit()
    return token


def delete_session(token: str) -> None:
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM user_session WHERE session_token = %s;", (token,))
        conn.commit()


def get_current_user(request: Request) -> dict:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")

    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT a.account_id, p.person_id, a.username, p.display_name, a.role
            FROM user_session s
            JOIN account a ON a.account_id = s.account_id
            JOIN person p  ON p.account_id = a.account_id
            WHERE s.session_token = %s
              AND s.expires_at > NOW();
            """,
            (token,),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="Session expired or invalid")
        return {
            "account_id": row[0],
            "person_id": row[1],
            "username": row[2],
            "display_name": row[3],
            "role": row[4],
        }
