"""Install encrypted synthetic files for the sample owners and released assets."""
from datetime import datetime, timezone
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from cryptography.exceptions import InvalidTag

from legacyledger.db import get_mongo_db, get_pg_conn
from legacyledger.storage.vault import delete_object, encrypt_and_store, read_and_decrypt

FIXTURES = Path(__file__).resolve().parent / "fixtures"
OWNER_FILES = (
    (1, "BANK_STATEMENT", "arjun_hdfc_statement.txt"),
    (2, "MUTUAL_FUND_CAS", "arjun_cams_mf_cas.txt"),
    (1, "NOMINATION_FORM", "arjun_nomination_form.txt"),
)
HANDOFF_NOTES = {
    1: "Visit the HDFC Jayanagar servicing branch with the claim form, your identity documents and a certified copy of the death certificate. Ask about paperwork for Rohan's share as his recorded adult appointee. Quote the account ending 4821.",
    2: "Contact the CAMS service centre for the unit transmission form. Quote folio ending 9912 and bring your PAN, bank proof and a certified copy of the death certificate.",
    3: "Start at the HDFC branch that services the account ending 7771. Ask the branch to confirm the nomination record and which originals it needs.",
}


ASSET_METADATA = {
    1: ("HDFC Bank, Jayanagar Branch", "UNDER_5L", None),
    2: ("CAMS Investor Service Centre, Bengaluru", "UNDER_5L", None),
    3: ("HDFC Bank, Indiranagar Branch", "OVER_15L", "2028-06-30"),
}


def ensure_file(document_id, filename):
    versions = get_mongo_db()["file_versions"]
    data = (FIXTURES / filename).read_bytes()
    version_id = f"demo_vault_{filename}"
    identity = {"version_id": version_id, "pg_document_id": document_id}
    current = versions.find_one(identity)
    # Preserve any real upload already recorded for an existing document.
    previous = versions.find_one({
        "pg_document_id": document_id,
        "version_id": {"$nin": [version_id, "ver_2026_0001_v1"]},
        "vault_object_id": {"$exists": True},
    }, sort=[("uploaded_at", -1)])
    if previous and previous.get("vault_object_id"):
        try:
            read_and_decrypt(previous["vault_object_id"])
            return
        except (FileNotFoundError, InvalidTag):
            pass
    if current and current.get("vault_object_id"):
        try:
            if read_and_decrypt(current["vault_object_id"]) == data:
                return
        except (FileNotFoundError, InvalidTag):
            pass

    metadata = encrypt_and_store(data)
    try:
        versions.update_one(identity, {"$set": {
            **identity, "filename": filename, "uploaded_at": datetime.now(timezone.utc), **metadata,
        }}, upsert=True)
    except Exception:
        delete_object(metadata["vault_object_id"])
        raise
    if current and current.get("vault_object_id"):
        delete_object(current["vault_object_id"])


def main():
    with get_pg_conn() as conn, conn.cursor() as cur:
        # Require the exact sample accounts, asset masks and approved request.
        cur.execute("""
            SELECT r.certificate_document_id
            FROM release_request r JOIN estate_profile e USING (estate_id)
            JOIN person p ON p.person_id = e.owner_person_id
            JOIN account a USING (account_id)
            JOIN document d ON d.document_id = r.certificate_document_id
            WHERE r.request_id = 1 AND e.estate_id = 1 AND p.person_id = 1 AND e.is_demo
              AND a.username = 'arjun.owner' AND r.status = 'APPROVED'
              AND d.document_id = 1 AND d.document_type = 'DEATH_CERTIFICATE'
            FOR UPDATE OF e
        """)
        certificate = cur.fetchone()
        if not certificate:
            raise RuntimeError("The Arjun Rao demo release was not found.")
        cur.execute("""
            SELECT asset_id, estate_id, account_mask FROM asset
            WHERE asset_id IN (1, 2) ORDER BY asset_id
        """)
        if cur.fetchall() != [(1, 1, "XXXX-XXXX-4821"), (2, 1, "XXXX-9912")]:
            raise RuntimeError("The Arjun Rao demo assets were not found.")

        files = [(certificate[0], "arjun_death_certificate_sample.pdf")]
        missing = []
        for asset_id, document_type, filename in OWNER_FILES:
            cur.execute("""
                SELECT d.document_id FROM document_asset da JOIN document d USING (document_id)
                WHERE da.asset_id = %s AND d.uploader_person_id = 1 AND d.document_type = %s
                ORDER BY d.document_id LIMIT 1
            """, (asset_id, document_type))
            existing = cur.fetchone()
            if existing:
                files.append((existing[0], filename))
            else:
                missing.append((asset_id, document_type, filename))
        # Transactional DDL locks the link table while this targeted demo backfill runs.
        if missing:
            cur.execute("ALTER TABLE document_asset DISABLE TRIGGER trg_freeze_document_asset")
            for asset_id, document_type, filename in missing:
                cur.execute("""
                    INSERT INTO document (uploader_person_id, document_type)
                    VALUES (1, %s) RETURNING document_id
                """, (document_type,))
                document_id = cur.fetchone()[0]
                cur.execute("INSERT INTO document_asset VALUES (%s, %s)", (document_id, asset_id))
                files.append((document_id, filename))
            cur.execute("ALTER TABLE document_asset ENABLE TRIGGER trg_freeze_document_asset")

        cur.execute("""
            SELECT 1 FROM asset WHERE asset_id IN (1, 2)
            AND (handoff_note IS NULL OR branch_name IS NULL OR value_band IS NULL)
        """)
        if cur.fetchone():
            # Rollback restores the trigger too if any update or re-enable fails.
            cur.execute("ALTER TABLE asset DISABLE TRIGGER trg_freeze_asset")
            for asset_id in (1, 2):
                cur.execute("""
                    UPDATE asset SET handoff_note = COALESCE(handoff_note, %s),
                        branch_name = COALESCE(branch_name, %s),
                        value_band = COALESCE(value_band, %s),
                        maturity_date = COALESCE(maturity_date, %s)
                    WHERE asset_id = %s
                      AND (handoff_note IS NULL OR branch_name IS NULL OR value_band IS NULL)
                """, (HANDOFF_NOTES[asset_id], *ASSET_METADATA[asset_id], asset_id))
            cur.execute("ALTER TABLE asset ENABLE TRIGGER trg_freeze_asset")

        cur.execute("""
            UPDATE asset SET handoff_note = COALESCE(handoff_note, %s),
                branch_name = COALESCE(branch_name, %s), value_band = COALESCE(value_band, %s),
                maturity_date = COALESCE(maturity_date, %s)
            FROM estate_profile e
            JOIN person p ON p.person_id = e.owner_person_id JOIN account acc USING (account_id)
            WHERE asset.estate_id = e.estate_id AND e.is_demo AND acc.username = 'priya.owner'
              AND asset.asset_id = 3 AND asset.account_mask = 'XXXX-XXXX-7771'
              AND e.status IN ('ACTIVE', 'DISPUTED')
              AND (handoff_note IS NULL OR branch_name IS NULL OR value_band IS NULL OR maturity_date IS NULL)
        """, (HANDOFF_NOTES[3], *ASSET_METADATA[3]))

    for document_id, filename in files:
        ensure_file(document_id, filename)
    mongo = get_mongo_db()
    mongo["file_versions"].delete_many({
        "pg_document_id": certificate[0], "version_id": "ver_2026_0001_v1",
        "vault_object_id": "vault_aes256gcm_9f3a8c1b",
    })
    mongo["extraction_candidates"].delete_many({
        "pg_document_id": certificate[0], "extraction_id": "ext_2026_0001",
    })
    print(f"Verified {len(files)} encrypted demo vault files.")


if __name__ == "__main__":
    main()
