import psycopg
import pymupdf
import pytest
from uuid import uuid4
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


@pytest.mark.parametrize("window_started", [False, True])
def test_owner_veto_cancels_pending_release_request(make_client, demo_accounts, monkeypatch, window_started):
    monkeypatch.setattr("api.routes.release.DEMO_AUTO_VERIFY", True)
    owner_client = make_client(demo_accounts["owner"])
    claimant_client = make_client(demo_accounts["claimant"])

    estate_res = owner_client.get("/owner/estate")
    assert estate_res.status_code == 200
    estate_id = estate_res.json()["estate"]["estate_id"]

    with pymupdf.open() as unrelated:
        unrelated.new_page().insert_text((60, 60), "Ordinary bank statement")
        failed = claimant_client.post(
            "/claimant/release-requests",
            data={"estate_id": str(estate_id)},
            files={"certificate": ("statement.pdf", unrelated.tobytes(), "application/pdf")},
        )
    assert failed.status_code == 200, failed.text
    assert failed.json()["certificate_check_outcome"] == "FAILED"
    assert failed.json()["veto_deadline_at"] is None
    assert owner_client.get("/owner/estate").json()["estate"]["status"] == "ACTIVE"

    # Fetch owner display_name so check_death_certificate passes
    owner_me = owner_client.get("/auth/me").json()
    with pymupdf.open() as certificate:
        certificate.new_page().insert_text(
            (60, 60), f"Synthetic Death Certificate\nDeceased Name: {owner_me['display_name']}\n"
            "Certificate No: DEMO-1234\nDate of Death: 2000-01-01\n",
        )
        cert_bytes = certificate.tobytes()

    rel_res = claimant_client.post(
        "/claimant/release-requests",
        data={"estate_id": str(estate_id)},
        files={"certificate": ("death_cert.pdf", cert_bytes, "application/pdf")},
    )
    assert rel_res.status_code == 200, rel_res.text
    rel_data = rel_res.json()
    assert rel_data["certificate_check_outcome"] == "PASSED"
    request_id = rel_data["request_id"]
    assert request_id == failed.json()["request_id"]
    assert rel_data["veto_deadline_at"] is not None
    if not window_started:
        # Simulate an older request pending when the app was upgraded.
        with psycopg.connect(PG_DSN) as conn:
            conn.execute(
                "UPDATE release_request SET verified_at = NULL, veto_started_at = NULL, "
                "veto_deadline_at = NULL WHERE request_id = %s", (request_id,),
            )
    alert = next(row for row in owner_client.get("/owner/release-alerts").json() if row["request_id"] == request_id)
    assert alert["can_veto"] is True

    veto_res = owner_client.post(f"/owner/release-requests/{request_id}/veto")
    assert veto_res.status_code == 200, veto_res.text
    assert veto_res.json()["estate_status"] == "DISPUTED"

    estate = owner_client.get("/owner/estate").json()["estate"]
    assert estate["can_edit"] is True
    alert = next(row for row in owner_client.get("/owner/release-alerts").json() if row["request_id"] == request_id)
    assert alert["status"] == "CANCELLED_BY_VETO"
    assert alert["can_veto"] is False
    assert claimant_client.post(
        "/claimant/release-requests",
        data={"estate_id": str(estate_id)},
        files={"certificate": ("death_cert.pdf", cert_bytes, "application/pdf")},
    ).status_code == 409

    new_asset = owner_client.post("/owner/assets", json={
        "institution_id": 1, "asset_type": "BANK_ACCOUNT", "raw_identifier": uuid4().hex,
    })
    assert new_asset.is_success, new_asset.text

    # Restore the fixture estate for subsequent tests.
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM asset WHERE asset_id = %s", (new_asset.json()["asset_id"],))
        cur.execute("UPDATE estate_profile SET status = 'ACTIVE' WHERE estate_id = %s;", (estate_id,))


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
    assert data["citations"]
    assert data["citations"][0]["asset_class"] == "BANK_ACCOUNT"
    assert all(citation["source_url"].startswith("https://") for citation in data["citations"])

    off_topic = claimant_client.post("/qa/ask", json={"question": "How do I cook lasagna?"})
    assert off_topic.status_code == 200
    assert off_topic.json()["citations"] == []