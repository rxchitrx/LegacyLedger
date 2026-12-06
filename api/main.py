from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import psycopg
from pymongo import MongoClient

from legacyledger.auth import (
    create_session,
    delete_session,
    get_current_user,
    verify_credentials,
)
from legacyledger.config import COOKIE_NAME, COOKIE_SECURE, MONGO_URI, PG_DSN, SESSION_TTL_HOURS

app = FastAPI(title="LegacyLedger API", version="0.2.0")

# Allow React dev server (Vite on :5173) to send HttpOnly cookies
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class LoginIn(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)


class NominationIn(BaseModel):
    asset_id: int
    nominee_person_id: int
    appointee_person_id: int | None = None
    allocation_pct: float = Field(..., gt=0, le=100)
    is_minor: bool = False


@app.post("/auth/login")
def login(payload: LoginIn, response: Response):
    user = verify_credentials(payload.username, payload.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid username or password")

    token = create_session(user["account_id"])
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=SESSION_TTL_HOURS * 3600,
    )
    return {"status": "authenticated", "user": user}


@app.get("/auth/me")
def me(user: dict = Depends(get_current_user)):
    return user


@app.post("/auth/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE_NAME)
    if token:
        delete_session(token)
    response.delete_cookie(COOKIE_NAME)
    return {"status": "logged_out"}


@app.get("/health")
def health_check():
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';")
        pg_tables = cur.fetchone()[0]
    candidates = MongoClient(MONGO_URI)["legacyledger"]["extraction_candidates"].count_documents({})
    return {"postgres_tables": pg_tables, "mongo_extraction_candidates": candidates, "status": "ok"}


@app.get("/claimants/me/assets")
def get_my_claimant_assets(user: dict = Depends(get_current_user)):
    if user["role"] != "CLAIMANT":
        raise HTTPException(status_code=403, detail="Only claimants can access this view")
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT claimant_name, asset_id, asset_type, account_mask,
                   institution_name, workflow_id, workflow_status, access_mode
            FROM v_authorized_claimant_assets
            WHERE claimant_person_id = %s
            ORDER BY asset_id;
            """,
            (user["person_id"],),
        )
        cols = [d[0] for d in cur.description]
        return [dict(zip(cols, row)) for row in cur.fetchall()]


@app.post("/nominations")
def create_nomination(payload: NominationIn, user: dict = Depends(get_current_user)):
    if user["role"] != "OWNER":
        raise HTTPException(status_code=403, detail="Only owners can manage nominations")
    try:
        with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO nomination
                    (asset_id, nominee_person_id, appointee_person_id, allocation_pct, is_minor)
                VALUES (%s, %s, %s, %s, %s);
                """,
                (
                    payload.asset_id,
                    payload.nominee_person_id,
                    payload.appointee_person_id,
                    payload.allocation_pct,
                    payload.is_minor,
                ),
            )
            conn.commit()
        return {"status": "created", "nomination": payload.model_dump()}
    except psycopg.Error as e:
        raise HTTPException(status_code=400, detail=str(e).strip())
