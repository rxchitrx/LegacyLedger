from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from api.routes import claimant, documents, owner, qa, release
from legacyledger.auth import (
    create_session,
    delete_session,
    get_current_user,
    verify_credentials,
)
from legacyledger.config import COOKIE_NAME, COOKIE_SECURE, SESSION_TTL_HOURS
from legacyledger.db import get_mongo_db, get_pg_conn, make_actor_ref, write_audit

app = FastAPI(title="LegacyLedger API", version="1.0.0")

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


@app.post("/auth/login", tags=["Authentication"])
def login(payload: LoginIn, response: Response):
    user = verify_credentials(payload.username, payload.password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid username or password")

    token = create_session(user["account_id"])
    with get_pg_conn() as conn, conn.cursor() as cur:
        write_audit(cur, "USER_SIGNED_IN", make_actor_ref(user["account_id"]), "ACCOUNT", str(user["account_id"]))
        conn.commit()

    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=SESSION_TTL_HOURS * 3600,
    )
    return {"status": "authenticated", "user": user}


@app.get("/auth/me", tags=["Authentication"])
def me(user: dict = Depends(get_current_user)):
    return user


@app.post("/auth/logout", tags=["Authentication"])
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE_NAME)
    if token:
        delete_session(token)
    response.delete_cookie(COOKIE_NAME)
    return {"status": "logged_out"}


@app.get("/health", tags=["System"])
def health_check():
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public';")
        pg_tables = cur.fetchone()[0]
    candidates = get_mongo_db()["extraction_candidates"].count_documents({})
    return {"postgres_tables": pg_tables, "mongo_extraction_candidates": candidates, "status": "ok"}


app.include_router(owner.router)
app.include_router(documents.router)
app.include_router(release.router)
app.include_router(claimant.router)
app.include_router(qa.router)
