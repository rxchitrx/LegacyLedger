from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import psycopg
import pymupdf

from legacyledger.config import PG_DSN
from worker.main import process_claim_lifecycle, process_due_releases


def certificate_pdf(name: str) -> bytes:
    with pymupdf.open() as pdf:
        pdf.new_page().insert_text(
            (60, 60), f"Synthetic death certificate\nDeceased Name: {name}\n"
            "Certificate No: DEMO-2026-001\nDate of Death: 2000-01-01",
        )
        return pdf.tobytes()


def assert_ok(result):
    assert result.is_success, result.text
    return result.json()


def add_test_account(cur, role: str, name: str) -> tuple[str, int]:
    username = f"test-{uuid4().hex}"
    cur.execute(
        """
        WITH new_account AS (
            INSERT INTO account (username, password_hash, role)
            VALUES (%s, crypt('demo-only', gen_salt('bf')), %s) RETURNING account_id
        )
        INSERT INTO person (account_id, display_name)
        SELECT account_id, %s FROM new_account RETURNING person_id
        """,
        (username, role, name),
    )
    return username, cur.fetchone()[0]


def test_owner_to_claimant_lifecycle(make_client, monkeypatch):
    monkeypatch.setattr("api.routes.release.DEMO_AUTO_VERIFY", True)
    monkeypatch.setattr("worker.main.DEMO_AUTO_VERIFY", True)
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        owner_login, _ = add_test_account(cur, "OWNER", "Kiran Test")
        first_login, first_person = add_test_account(cur, "CLAIMANT", "First Claimant")
        second_login, second_person = add_test_account(cur, "CLAIMANT", "Second Claimant")
    owner = make_client(owner_login, "demo-only")
    first = make_client(first_login, "demo-only")
    second = make_client(second_login, "demo-only")

    assert assert_ok(owner.get("/owner/estate"))["estate"] is None
    created = assert_ok(owner.post("/owner/estate"))
    estate_id = created["estate"]["estate_id"]
    assert assert_ok(owner.post("/owner/estate"))["estate"]["estate_id"] == estate_id
    bank, fund = [
        assert_ok(owner.post("/owner/assets", json={
            "institution_id": institution, "asset_type": kind, "raw_identifier": uuid4().hex,
        }))["asset_id"]
        for kind, institution in (("BANK_ACCOUNT", 1), ("MUTUAL_FUND", 2))
    ]
    assert not any(asset["has_documents"] for asset in assert_ok(owner.get("/owner/estate"))["assets"])
    for asset_id, kind, draft, claimant, route in (
        (bank, "BANK_STATEMENT", b"HDFC Bank Account Statement\nAccount No: 88221100", first_person, "NOMINEE"),
        (fund, "MUTUAL_FUND_CAS", b"Mutual Fund Consolidated Account Statement\nFolio No: 77884422", second_person, "LEGAL_HEIR"),
    ):
        assert_ok(owner.post(
            "/owner/documents", data={"document_type": kind, "asset_ids": str(asset_id)},
            files={"file": ("statement.txt", draft, "text/plain")},
        ))
        assert_ok(owner.post(
            f"/owner/assets/{asset_id}/designations", json={"claimant_person_id": claimant, "claim_route": route},
        ))
    assert_ok(owner.post(f"/owner/assets/{bank}/nominations", json={
        "nominee_person_id": first_person, "allocation_pct": 100,
    }))
    assert all(
        asset["has_documents"] and asset["has_claimant"] and not asset["missing_nomination_detail"]
        for asset in assert_ok(owner.get("/owner/estate"))["assets"]
    )
    assert assert_ok(first.get("/claimants/me/assets")) == []
    assert assert_ok(second.get("/claimants/me/assets")) == []

    certificate = certificate_pdf("Kiran Test")

    def file_request(client):
        return client.post(
            "/claimant/release-requests", data={"estate_id": str(estate_id)},
            files={"certificate": ("certificate.pdf", certificate, "application/pdf")},
        )

    assert file_request(first).status_code == 409
    with psycopg.connect(PG_DSN) as conn:
        conn.execute("UPDATE estate_profile SET is_demo = TRUE WHERE estate_id = %s", (estate_id,))
    retry_client = make_client(first_login, "demo-only")
    with ThreadPoolExecutor(max_workers=2) as pool:
        first_result, retry_result = list(pool.map(file_request, (first, retry_client)))
    filed = assert_ok(first_result)
    request_id = filed["request_id"]
    assert assert_ok(retry_result)["request_id"] == request_id
    assert filed["certificate_check_outcome"] == "PASSED"
    assert filed["veto_deadline_at"] is not None
    assert assert_ok(file_request(first))["request_id"] == request_id
    assert file_request(second).status_code == 409
    assert owner.delete(f"/owner/assets/{bank}/designations/{first_person}").status_code == 409
    assert process_due_releases() == 0
    assert assert_ok(first.get("/claimants/me/assets")) == []

    with psycopg.connect(PG_DSN) as conn:
        conn.execute(
            "UPDATE release_request SET verified_at = NULL, veto_started_at = NULL, veto_deadline_at = NULL "
            "WHERE request_id = %s", (request_id,),
        )
    restarted = assert_ok(file_request(first))
    assert restarted["request_id"] == request_id and restarted["veto_deadline_at"] is not None

    with psycopg.connect(PG_DSN) as conn:
        conn.execute(
            "UPDATE release_request SET veto_deadline_at = NOW() - INTERVAL '1 second' WHERE request_id = %s",
            (request_id,),
        )
    with ThreadPoolExecutor(max_workers=2) as pool:
        runners = [pool.submit(process_due_releases) for _ in range(2)]
        assert sorted(runner.result() for runner in runners) == [0, 1]
    assert process_due_releases() == 0
    assert assert_ok(file_request(first))["request_id"] == request_id

    bank_grants = assert_ok(first.get("/claimants/me/assets"))
    fund_grants = assert_ok(second.get("/claimants/me/assets"))
    assert [grant["asset_id"] for grant in bank_grants] == [bank]
    assert [grant["asset_id"] for grant in fund_grants] == [fund]
    assert all(row["deferred_reason"] is None for row in assert_ok(owner.get("/release-summary"))["items"])
    bank_id = bank_grants[0]["workflow_id"]
    fund_id = fund_grants[0]["workflow_id"]
    bank_path, fund_path = f"/workflows/{bank_id}", f"/workflows/{fund_id}"
    bank_work = assert_ok(first.get(bank_path))
    fund_work = assert_ok(second.get(fund_path))
    assert bank_work["rule_version"] == "BANK_ACCOUNT-NOMINEE-v1"
    assert fund_work["rule_version"] == "MUTUAL_FUND-LEGAL_HEIR-v1"
    assert "rbi.org.in" in bank_work["next_item"]["source_url"]
    assert "amfiindia.com" in fund_work["next_item"]["source_url"]
    assert first.get(f"/documents/{bank_work['documents'][0]['document_id']}/download").is_success

    assert_ok(first.post(f"{bank_path}/status", json={"status": "DISPUTED", "note": "Institution requested a review."}))
    assert assert_ok(first.get(bank_path))["allowed_transitions"] == ["RESUMED", "WITHDRAWN"]
    assert_ok(first.post(f"{bank_path}/status", json={"status": "RESUMED", "note": "Institution confirmed the claim."}))
    for item in bank_work["checklist"]:
        result = first.patch(f"{bank_path}/checklist/{item['item_id']}", json={"status": "COMPLETED"})
        if item["status"] == "WAIVED":
            assert result.status_code == 404
        else:
            assert_ok(result)
    assert_ok(first.post(f"{bank_path}/status", json={"status": "SUBMITTED_TO_INSTITUTION"}))
    assert_ok(first.post(f"{bank_path}/status", json={"status": "SETTLED"}))
    assert assert_ok(first.get(bank_path))["allowed_transitions"] == []

    with psycopg.connect(PG_DSN) as conn:
        conn.execute("UPDATE workflow SET updated_at = NOW() - INTERVAL '1000 days' WHERE workflow_id = %s", (fund_id,))
    lapsed, archived = process_claim_lifecycle()
    assert lapsed >= 1 and archived >= 1
    assert assert_ok(second.get(fund_path))["status"] == "LAPSED"
    assert assert_ok(owner.get("/owner/estate"))["estate"]["status"] == "ARCHIVED"
    assert assert_ok(first.get(bank_path))["status"] == "SETTLED"
