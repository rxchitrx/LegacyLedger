import psycopg
from legacyledger.config import PG_DSN


def test_document_upload_extraction_confirm_and_delete(make_client, demo_accounts, mongo_db):
    owner_client = make_client(demo_accounts["owner"])

    sample_txt = b"HDFC Bank Ltd.\nAccount No: 9876543210\nNominee Name: Meera Sharma\n"
    upload_res = owner_client.post(
        "/owner/documents",
        data={"document_type": "BANK_STATEMENT", "asset_ids": ""},
        files={"file": ("hdfc_statement.txt", sample_txt, "text/plain")},
    )
    assert upload_res.status_code == 200, upload_res.text
    body = upload_res.json()
    doc_id = body["document_id"]
    ext_id = body["extraction_id"]

    assert mongo_db["extraction_candidates"].find_one({"extraction_id": ext_id}) is not None

    # Confirm extraction -> promotes asset in Postgres and purges candidate from MongoDB
    confirm_res = owner_client.post(
        f"/owner/extractions/{ext_id}/confirm",
        json={
            "institution_id": 1,
            "asset_type": "SAVINGS_ACCOUNT",
            "raw_identifier": "TEST-ACC-887766",
        },
    )
    assert confirm_res.status_code == 200, confirm_res.text
    created_asset_id = confirm_res.json()["asset_id"]
    assert mongo_db["extraction_candidates"].find_one({"extraction_id": ext_id}) is None

    # Delete uploaded document -> cleans up Postgres + MongoDB file_versions + vault file
    del_res = owner_client.delete(f"/owner/documents/{doc_id}")
    assert del_res.status_code == 200
    assert mongo_db["file_versions"].find_one({"pg_document_id": doc_id}) is None

    # Clean up created test asset directly in Postgres
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM audit_event WHERE FALSE;")  # no-op check
        cur.execute("DELETE FROM asset WHERE asset_id = %s;", (created_asset_id,))
        conn.commit()


def test_owner_veto_cancels_pending_release_request(make_client, demo_accounts):
    owner_client = make_client(demo_accounts["owner"])
    claimant_client = make_client(demo_accounts["claimant"])

    estate_res = owner_client.get("/owner/estate")
    assert estate_res.status_code == 200
    estate_id = estate_res.json()["estate"]["estate_id"]

    # Fetch owner display_name so check_death_certificate passes
    owner_me = owner_client.get("/auth/me").json()
    cert_bytes = f"Official Death Certificate\nDeceased Name: {owner_me['display_name']}\n".encode("utf-8")

    rel_res = claimant_client.post(
        "/claimant/release-requests",
        data={"estate_id": str(estate_id)},
        files={"certificate": ("death_cert.txt", cert_bytes, "text/plain")},
    )
    assert rel_res.status_code == 200, rel_res.text
    rel_data = rel_res.json()
    assert rel_data["certificate_check_outcome"] == "PASSED"
    request_id = rel_data["request_id"]

    veto_res = owner_client.post(f"/owner/release-requests/{request_id}/veto")
    assert veto_res.status_code == 200, veto_res.text
    assert veto_res.json()["estate_status"] == "DISPUTED"

    # Reset estate back to ACTIVE so subsequent tests see clean state
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute("UPDATE estate_profile SET status = 'ACTIVE' WHERE estate_id = %s;", (estate_id,))
        conn.commit()


def test_dpdp_erasure_blocked_when_claimant_has_active_workflow(make_client, demo_accounts):
    claimant_client = make_client(demo_accounts["claimant"])
    assets_res = claimant_client.get("/claimants/me/assets")
    assert assets_res.status_code == 200

    active = [a for a in assets_res.json() if a["workflow_status"] in ("PENDING", "IN_PROGRESS", "SUBMITTED_TO_INSTITUTION")]
    if active:
        res = claimant_client.post(
            "/privacy/requests",
            json={"request_type": "DATA_ERASURE", "reason": "Testing DPDP retention enforcement"},
        )
        assert res.status_code == 409


def test_pgvector_cited_guidance_qa(make_client, demo_accounts):
    claimant_client = make_client(demo_accounts["claimant"])
    res = claimant_client.post(
        "/qa/ask",
        json={"question": "What documents are needed for a bank account nominee claim?", "top_k": 2},
    )
    assert res.status_code == 200, res.text
    data = res.json()
    assert "citations" in data
    assert "answer_summary" in data