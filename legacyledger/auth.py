import hashlib
import json
import math
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request

from legacyledger import config
from legacyledger.db import get_pg_conn, write_audit


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _user(row) -> dict | None:
    if row:
        return dict(zip(("account_id", "person_id", "username", "display_name", "role"), row))
    return None


def _verify_credentials(cur, username: str, password: str) -> dict | None:
    cur.execute(
        """
        SELECT a.account_id, p.person_id, a.username, p.display_name, a.role
        FROM account a JOIN person p USING (account_id)
        WHERE a.username = %s AND NOT a.is_erased
          AND a.password_hash = crypt(%s, a.password_hash)
        FOR SHARE OF a
        """,
        (username, password),
    )
    return _user(cur.fetchone())


def verify_credentials(username: str, password: str) -> dict | None:
    with get_pg_conn() as conn, conn.cursor() as cur:
        return _verify_credentials(cur, username, password)


def _insert_session(cur, account_id: int) -> str:
    token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=config.SESSION_TTL_HOURS)
    cur.execute(
        "INSERT INTO user_session (session_token, account_id, expires_at) VALUES (%s, %s, %s)",
        (_hash_token(token), account_id, expires_at),
    )
    return token


def create_session(account_id: int) -> str:
    with get_pg_conn() as conn, conn.cursor() as cur:
        lock_active_account(cur, account_id)
        return _insert_session(cur, account_id)


def lock_active_account(cur, account_id: int, *, exclusive: bool = False) -> None:
    lock = "UPDATE" if exclusive else "SHARE"
    cur.execute(f"SELECT 1 FROM account WHERE account_id = %s AND NOT is_erased FOR {lock}", (account_id,))
    if not cur.fetchone():
        raise HTTPException(status_code=401, detail="Session expired or invalid")


def sign_in(username: str, password: str, client_ip: str) -> tuple[dict, str]:
    ip_key = f"ip:{client_ip}"
    account_key = "login:" + _hash_token(json.dumps([client_ip, username.lower()]))
    maximum = config.LOGIN_RATE_LIMIT_MAX
    window = timedelta(seconds=config.LOGIN_RATE_LIMIT_WINDOW_SECONDS)
    with get_pg_conn() as conn, conn.cursor() as cur:
        # Serialize sign-in attempts from this IP across API processes.
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (ip_key,))
        now = datetime.now(timezone.utc)
        cutoff = now - window
        cur.execute(
            """
            SELECT keys.rate_key, recent.attempted_at
            FROM (VALUES (%s, %s), (%s, %s)) AS keys(rate_key, maximum)
            CROSS JOIN LATERAL (
                SELECT attempted_at FROM login_attempt
                WHERE rate_key = keys.rate_key AND attempted_at > %s
                ORDER BY attempted_at DESC OFFSET (keys.maximum - 1) LIMIT 1
            ) recent
            """,
            (account_key, maximum, ip_key, maximum * 4, cutoff),
        )
        blocked = cur.fetchall()
        if blocked:
            retry_after = max(1, math.ceil((max(row[1] for row in blocked) + window - now).total_seconds()))
            write_audit(cur, "LOGIN_RATE_LIMITED", None, "AUTH", "sign-in")
            conn.commit()
            raise HTTPException(
                status_code=429,
                detail="Too many failed sign-in attempts. Wait a few minutes and try again.",
                headers={"Retry-After": str(retry_after)},
            )
        user = _verify_credentials(cur, username, password)
        if not user:
            cur.execute(
                "INSERT INTO login_attempt (rate_key, attempted_at) VALUES (%s, clock_timestamp()), (%s, clock_timestamp())",
                (account_key, ip_key),
            )
            conn.commit()
            raise HTTPException(status_code=401, detail="Invalid username or password")
        cur.execute("DELETE FROM login_attempt WHERE rate_key = %s AND attempted_at > %s", (account_key, cutoff))
        token = _insert_session(cur, user["account_id"])
        write_audit(cur, "USER_SIGNED_IN", f"acct:{user['account_id']}", "ACCOUNT", str(user["account_id"]))
        return user, token


def delete_session(token: str) -> None:
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM user_session WHERE session_token = %s", (_hash_token(token),))


def get_current_user(request: Request) -> dict:
    token = request.cookies.get(config.COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")

    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT a.account_id, p.person_id, a.username, p.display_name, a.role
            FROM user_session s JOIN account a USING (account_id)
            JOIN person p ON p.account_id = a.account_id
            WHERE s.session_token = %s AND s.expires_at > NOW() AND NOT a.is_erased
            """,
            (_hash_token(token),),
        )
        user = _user(cur.fetchone())
        if not user:
            raise HTTPException(status_code=401, detail="Session expired or invalid")
        return user
