from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from legacyledger.auth import get_current_user
from legacyledger.db import get_pg_conn, make_actor_ref, write_audit
from legacyledger.rag.embeddings import embed_text, to_pgvector_literal

router = APIRouter(prefix="/qa", tags=["Cited Guidance Q&A (pgvector)"])


class QaAskIn(BaseModel):
    question: str = Field(..., min_length=3)
    asset_class: str | None = Field(None, description="Optional filter: BANK_ACCOUNT, MUTUAL_FUND, INSURANCE")
    top_k: int = Field(3, ge=1, le=5)


@router.get("/sources")
def list_guidance_sources(user: dict = Depends(get_current_user)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT gs.source_id, gs.version, COUNT(gc.chunk_id) AS chunk_count
            FROM guidance_source gs
            LEFT JOIN guidance_chunk gc ON gc.source_id = gs.source_id
            GROUP BY gs.source_id, gs.version
            ORDER BY gs.source_id;
            """
        )
        return [
            {"source_id": r[0], "version": r[1], "chunk_count": r[2]}
            for r in cur.fetchall()
        ]


@router.post("/ask")
def ask_cited_guidance(payload: QaAskIn, user: dict = Depends(get_current_user)):
    """
    pgvector cosine-similarity retrieval over approved RBI/SEBI/IRDAI guidance chunks.
    Returns strictly source-anchored citations; never invents checklist rules (ADR 0003).
    """
    q_vec = to_pgvector_literal(embed_text(payload.question))

    with get_pg_conn() as conn, conn.cursor() as cur:
        if payload.asset_class:
            cur.execute(
                """
                SELECT gc.chunk_id, gc.source_id, gs.version, gc.asset_class,
                       gc.section_ref, gc.content,
                       ROUND((1 - (gc.embedding <=> %s::vector))::numeric, 4) AS similarity
                FROM guidance_chunk gc
                JOIN guidance_source gs ON gs.source_id = gc.source_id
                WHERE gc.asset_class = %s
                ORDER BY gc.embedding <=> %s::vector
                LIMIT %s;
                """,
                (q_vec, payload.asset_class, q_vec, payload.top_k),
            )
        else:
            cur.execute(
                """
                SELECT gc.chunk_id, gc.source_id, gs.version, gc.asset_class,
                       gc.section_ref, gc.content,
                       ROUND((1 - (gc.embedding <=> %s::vector))::numeric, 4) AS similarity
                FROM guidance_chunk gc
                JOIN guidance_source gs ON gs.source_id = gc.source_id
                ORDER BY gc.embedding <=> %s::vector
                LIMIT %s;
                """,
                (q_vec, q_vec, payload.top_k),
            )

        rows = cur.fetchall()
        write_audit(cur, "GUIDANCE_QA_QUERIED", make_actor_ref(user["account_id"]), "GUIDANCE_SOURCE", "pgvector")
        conn.commit()

    citations = [
        {
            "chunk_id": r[0],
            "source_id": r[1],
            "source_version": r[2],
            "asset_class": r[3],
            "section_ref": r[4],
            "content": r[5],
            "similarity": float(r[6]),
        }
        for r in rows
    ]

    if not citations:
        summary = "No approved guidance passages found. Please seed guidance_chunk first."
    else:
        top = citations[0]
        summary = f"Based on {top['source_version']} ({top['section_ref']}): {top['content']}"

    return {
        "question": payload.question,
        "answer_summary": summary,
        "note": "Retrieved via PostgreSQL pgvector cosine similarity; deterministic checklists remain governed by PROCESS_RULE (ADR 0003).",
        "citations": citations,
    }
