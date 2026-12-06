"""
Seeds official RBI, SEBI, and IRDAI claim-settlement guidance passages into
PostgreSQL guidance_chunk with 384-dim pgvector embeddings.

Run: .venv/bin/python seed/003_seed_guidance_chunks.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from legacyledger.db import get_pg_conn
from legacyledger.rag.embeddings import embed_text, to_pgvector_literal

PASSAGES = [
    (
        "RBI-MasterDir-2025",
        "BANK_ACCOUNT",
        "RBI Master Direction §3.1 — Nominee Settlement",
        "For bank deposit accounts with a valid registered nominee, banks must settle the claim in favour of the nominee upon submission of the death certificate, claimant KYC, and claim form without insisting on a succession certificate or legal heirship proof.",
    ),
    (
        "RBI-MasterDir-2025",
        "BANK_ACCOUNT",
        "RBI Master Direction §3.2 — Threshold Indemnity Waiver",
        "Where a deceased depositor did not register a nominee and the account balance is below the bank's simplified threshold limit (typically Rs 5 lakh), banks may waive the indemnity bond and succession certificate based on simplified legal heir documentation.",
    ),
    (
        "RBI-MasterDir-2025",
        "BANK_ACCOUNT",
        "RBI Master Direction §3.3 — Joint Accounts (Either or Survivor)",
        "In joint bank accounts operated under an Either or Survivor (E or S) mandate, the surviving joint holder is entitled to receive the balance upon producing the death certificate of the deceased co-holder without requiring consent of legal heirs.",
    ),
    (
        "RBI-MasterDir-2025",
        "BANK_ACCOUNT",
        "RBI Master Direction §3.4 — Minor Nominee & Appointee",
        "When a registered nominee is a minor under 18 years of age, the bank releases the deposit proceeds to the adult appointee designated by the deceased account holder on behalf of the minor nominee.",
    ),
    (
        "RBI-MasterDir-2025",
        "BANK_ACCOUNT",
        "RBI Master Direction §4.1 — 15-Day Settlement SLA",
        "Banks are instructed to settle deceased-depositor claims and release funds to the eligible nominee or survivor within 15 calendar days from receipt of complete claim documents.",
    ),
    (
        "SEBI-CAS-2025",
        "MUTUAL_FUND",
        "SEBI Master Circular §17.6 — Mutual Fund Transmission (Nominee)",
        "For mutual fund folios held in single name with a registered nominee, transmission of units to the nominee requires Form T3, an attested death certificate, nominee KYC/PAN, and cancelled cheque via the RTA (CAMS or KFintech).",
    ),
    (
        "SEBI-CAS-2025",
        "MUTUAL_FUND",
        "SEBI Master Circular §17.7 — Consolidated Account Statement (CAS)",
        "A single Consolidated Account Statement (CAS) may cover multiple mutual fund folios across different AMCs; claimants can link one shared CAS statement across multiple asset records during estate claim preparation.",
    ),
    (
        "IRDAI-Claims-2025",
        "INSURANCE",
        "IRDAI Policyholders' Protection §14 — Life Insurance Death Claim",
        "For life insurance policies with a valid Section 39 nomination, the insurer must settle the death claim directly to the nominee upon verifying the original policy bond, death certificate, and claimant bank details.",
    ),
]


def seed() -> None:
    with get_pg_conn() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM guidance_chunk;")
        for version, asset_class, section_ref, content in PASSAGES:
            cur.execute("SELECT source_id FROM guidance_source WHERE version = %s;", (version,))
            row = cur.fetchone()
            if row:
                source_id = row[0]
            else:
                cur.execute(
                    "INSERT INTO guidance_source (version) VALUES (%s) RETURNING source_id;",
                    (version,),
                )
                source_id = cur.fetchone()[0]

            vec_lit = to_pgvector_literal(embed_text(f"{asset_class} {section_ref} {content}"))
            cur.execute(
                """
                INSERT INTO guidance_chunk (source_id, asset_class, section_ref, content, embedding)
                VALUES (%s, %s, %s, %s, %s::vector);
                """,
                (source_id, asset_class, section_ref, content, vec_lit),
            )
        conn.commit()
    print(f"Seeded {len(PASSAGES)} pgvector guidance chunks cleanly.")


if __name__ == "__main__":
    seed()
