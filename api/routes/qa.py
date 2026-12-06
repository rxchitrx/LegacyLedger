import re
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from legacyledger.auth import get_current_user
from legacyledger.db import get_pg_conn, make_actor_ref, write_audit
from legacyledger.rag.embeddings import embed_text, to_pgvector_literal

router = APIRouter(prefix="/qa", tags=["Cited Guidance Q&A (pgvector)"])
AssetClass = Literal["BANK_ACCOUNT", "FIXED_DEPOSIT", "MUTUAL_FUND", "DEMAT_EQUITY", "INSURANCE", "PPF_EPF"]

# Generic question scaffolding occurs across the whole library.
_QUERY_FILLER = set(
    "a an the how what when where who why which is are can do does i my we me our to for of in "
    "on about if and or with please need needed require required should would will after upon "
    "happens tell documents document claim claims process steps procedure work get take".split()
)


class QaAskIn(BaseModel):
    question: str = Field(..., min_length=3, max_length=500)
    asset_class: AssetClass | None = None
    top_k: int = Field(5, ge=1, le=5)


@router.get("/sources")
def list_guidance_sources(user: dict = Depends(get_current_user)):
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT gs.source_id, gs.version, gs.url, COUNT(gc.chunk_id) AS chunk_count
            FROM guidance_source gs
            JOIN guidance_chunk gc ON gc.source_id = gs.source_id
            WHERE gs.url IS NOT NULL
            GROUP BY gs.source_id
            ORDER BY gs.version;
            """
        )
        return [
            {"source_id": source_id, "version": title, "url": url, "chunk_count": count}
            for source_id, title, url, count in cur.fetchall()
        ]


@router.post("/ask")
def ask_cited_guidance(payload: QaAskIn, user: dict = Depends(get_current_user)):
    terms = [
        word for word in re.findall(r"[a-z0-9]+", payload.question.lower())
        if len(word) > 1 and word not in _QUERY_FILLER
    ]
    if re.search(r"\bhow long\b|\bhow many days\b", payload.question, re.IGNORECASE):
        terms.extend(("timeline", "deadline"))
    citations = []
    if terms:
        keywords = " | ".join(dict.fromkeys(terms))
        query_vector = to_pgvector_literal(embed_text(" ".join(terms)))
        with get_pg_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                WITH query AS (
                    SELECT to_tsquery('english', %s) AS keywords, %s::vector AS embedding
                ), scored AS (
                    SELECT gc.chunk_id, gc.source_id, gs.version, gs.url, gc.asset_class,
                           gc.section_ref, gc.content,
                           1 - (gc.embedding <=> query.embedding) AS similarity,
                           ts_rank(
                               setweight(to_tsvector('english', gc.section_ref), 'A') ||
                               setweight(to_tsvector('english', replace(gc.asset_class, '_', ' ')), 'B') ||
                               setweight(to_tsvector('english', gc.content), 'C'),
                               query.keywords
                           ) AS keyword_rank
                    FROM guidance_chunk gc
                    JOIN guidance_source gs ON gs.source_id = gc.source_id
                    CROSS JOIN query
                    WHERE gs.url IS NOT NULL AND (%s::text IS NULL OR gc.asset_class = %s)
                ), ranked AS (
                    SELECT *, similarity + 0.8 * keyword_rank AS score
                    FROM scored
                    WHERE keyword_rank > 0 AND similarity >= 0.08
                )
                SELECT chunk_id, source_id, version, url, asset_class, section_ref, content, similarity
                FROM ranked
                WHERE score >= GREATEST(0.14, (SELECT max(score) FROM ranked) * 0.55)
                ORDER BY score DESC, chunk_id
                LIMIT %s;
                """,
                (keywords, query_vector, payload.asset_class, payload.asset_class, payload.top_k),
            )
            rows = cur.fetchall()
            write_audit(cur, "GUIDANCE_QA_QUERIED", make_actor_ref(user["account_id"]), "GUIDANCE_SOURCE", "pgvector")

        citations = [
            {
                "chunk_id": chunk_id,
                "source_id": source_id,
                "source_version": title,
                "source_url": url,
                "asset_class": asset_class,
                "section_ref": section,
                "content": content,
                "similarity": round(float(similarity), 4),
            }
            for chunk_id, source_id, title, url, asset_class, section, content, similarity in rows
        ]

    return {
        "question": payload.question,
        "answer_summary": citations[0]["content"] if citations else (
            "No close match in the guidance library. Try naming the asset and the issue, "
            "such as a minor nominee, missing nomination, or claim deadline."
        ),
        "note": "These summaries link to source material and do not change your claim checklist.",
        "citations": citations,
    }
