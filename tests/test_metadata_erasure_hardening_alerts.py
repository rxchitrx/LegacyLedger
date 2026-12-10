import hashlib
import json
from pathlib import Path
from unittest.mock import MagicMock
from urllib.error import HTTPError
from uuid import uuid4

from fastapi.testclient import TestClient
import psycopg
from pymongo.errors import PyMongoError
import pytest

from api.main import app
from legacyledger import config
from legacyledger.auth import _hash_token
from legacyledger.db import get_pg_conn
from test_claimant_docs_and_owner_crud import download_path, new_asset, seeded_bank, vault_statement
from test_estate_lifecycle import add_test_account, assert_ok, certificate_pdf
from worker.main import cleanup_auth_state, retry_claimant_proof_cleanup


def account(make_client, role, name):
    with get_pg_conn() as conn, conn.cursor() as cur:
        username, person_id = add_test_account(cur, role, name)
    return make_client(username, "demo-only"), username, person_id


@pytest.fixture
def vault(make_client):
    client, username, person_id = account(make_client, "OWNER", "Feature Test Owner")
    vault_id = assert_ok(client.post("/owner/estate"))["estate"]["estate_id"]
    return client, username, person_id, vault_id


def erase(client):
    return client.post("/privacy/requests", json={"request_type": "DATA_ERASURE", "reason": "Exercise erasure"})


def file_objects(mongo, document_id) -> list[Path]:
    return [
        config.VAULT_DIR / f'{row["vault_object_id"]}.bin'
        for row in mongo["file_versions"].find({"pg_document_id": document_id})
    ]


def start_release(vault, claimant, claimant_id, ready_assets, monkeypatch):
    owner, _, _, vault_id = vault
    monkeypatch.setattr("api.routes.release.DEMO_AUTO_VERIFY", True)
    with get_pg_conn() as conn:
        conn.execute("UPDATE estate_profile SET is_demo = TRUE WHERE estate_id = %s", (vault_id,))
    for asset_id in ready_assets:
        assert_ok(owner.post(f"/owner/assets/{asset_id}/designations", json={
            "claimant_person_id": claimant_id, "claim_route": "LEGAL_HEIR",
        }))
    result = assert_ok(claimant.post(
        "/claimant/release-requests", data={"estate_id": vault_id},
        files={"certificate": ("certificate.pdf", certificate_pdf("Feature Test Owner"), "application/pdf")},
    ))
    assert result["certificate_check_outcome"] == "PASSED"
    return result["request_id"]


def finish_release(request_id):
    with get_pg_conn() as conn:
        conn.execute("UPDATE release_request SET veto_deadline_at = NOW() WHERE request_id = %s", (request_id,))
        conn.execute("CALL sp_execute_atomic_release(%s)", (request_id,))
        assert conn.execute("SELECT status FROM release_request WHERE request_id = %s", (request_id,)).fetchone()[0] == "APPROVED"


@pytest.fixture(autouse=True)
def simulate_transports(monkeypatch):
    monkeypatch.setattr(config, "ALERT_SMTP_HOST", "")
    monkeypatch.setattr(config, "ALERT_WEBHOOK_URL", "")


def test_asset_metadata_create_patch_clear_release_and_freeze(vault, make_client, monkeypatch):
    owner = vault[0]
    claimant, _, claimant_id = account(make_client, "CLAIMANT", "Metadata Claimant")
    metadata = {"branch_name": "HDFC Jayanagar", "value_band": "BETWEEN_5L_15L", "maturity_date": "2028-01-31"}
    asset_id = new_asset(owner, **{**metadata, "branch_name": "  HDFC Jayanagar  "})
    path = f"/owner/assets/{asset_id}"

    def owner_asset():
        return next(row for row in assert_ok(owner.get("/owner/estate"))["assets"] if row["asset_id"] == asset_id)

    assert {key: owner_asset()[key] for key in metadata} == metadata
    for invalid in ({"branch_name": "x" * 161}, {"value_band": "LARGE"}, {"maturity_date": "2026-02-30"},
                    {"maturity_date": "2026-02-01T00:00:00"}, {"maturity_date": 0}):
        assert owner.patch(path, json=invalid).status_code == 422
        assert owner.post("/owner/assets", json={
            "institution_id": 1, "asset_type": "BANK_ACCOUNT", "raw_identifier": uuid4().hex, **invalid,
        }).status_code == 422
    assert_ok(owner.patch(path, json={"branch_name": None, "maturity_date": None}))
    assert owner_asset()["branch_name"] is None and owner_asset()["maturity_date"] is None
    assert owner_asset()["value_band"] == metadata["value_band"]
    assert_ok(owner.patch(path, json={"value_band": None}))
    assert owner_asset()["value_band"] is None
    assert_ok(owner.patch(path, json=metadata))
    vault_statement(owner, asset_id)

    request_id = start_release(vault, claimant, claimant_id, [asset_id], monkeypatch)
    assert owner.patch(path, json={"branch_name": None}).status_code == 409
    finish_release(request_id)
    released = next(row for row in assert_ok(claimant.get("/claimants/me/assets")) if row["asset_id"] == asset_id)
    detail = assert_ok(claimant.get(f"/workflows/{released['workflow_id']}"))
    assert {key: released[key] for key in metadata} == metadata
    assert {key: detail[key] for key in metadata} == metadata
    assert owner.patch(path, json={"branch_name": None}).status_code == 409


def test_document_versions_validate_authorize_and_freeze(vault, make_client, mongo_db):
    owner, _, _, vault_id = vault
    outsider = make_client("priya.owner")
    claimant = make_client("meera.claimant")
    original = vault_statement(owner)
    document_id = original["document_id"]
    path = f"/owner/documents/{document_id}/versions"
    mongo_db["file_versions"].update_one({"pg_document_id": document_id}, {"$unset": {"version_number": ""}})
    assert assert_ok(owner.get(path))[0]["version_number"] == 1
    assert outsider.get(path).status_code == 404
    assert claimant.get(path).status_code == 403
    assert owner.post(path, files={"file": ("empty.txt", b"")}).status_code == 422
    assert owner.post(path, files={"file": ("invalid.pdf", b"not a PDF")}).status_code == 422
    assert owner.post(path, files={"file": ("large.txt", b"x" * (10 * 1024 * 1024 + 1))}).status_code == 422
    raw_v2 = b"HDFC Bank Account Statement\nAccount No: 88221101"
    raw_v3 = b"HDFC Bank Account Statement\nAccount No: 88221102"
    v2 = assert_ok(owner.post(path, files={"file": ("v2.txt", raw_v2)}))
    v3 = assert_ok(owner.post(path, files={"file": ("v3.txt", raw_v3)}))
    assert v2["version_number"] == 2 and v3["version_number"] == 3
    versions = assert_ok(owner.get(path))
    assert [version["version_number"] for version in versions] == [3, 2, 1]
    assert [version["is_latest"] for version in versions] == [True, False, False]
    assert versions[1]["sha256"] == hashlib.sha256(raw_v2).hexdigest()
    assert versions[1]["size_bytes"] == len(raw_v2) and versions[1]["uploaded_at"]
    counts = {row["document_id"]: row["version_count"] for row in assert_ok(owner.get("/owner/documents"))}
    assert counts[document_id] == 3
    assert owner.get(download_path(document_id)).content == raw_v3
    for inline in (False, True):
        res = owner.get(download_path(document_id), params={"version_id": v2["version_id"], "inline": str(inline).lower()})
        assert res.content == raw_v2
        assert res.headers["Content-Disposition"].startswith("inline" if inline else "attachment")
    other = vault_statement(owner)["document_id"]
    assert owner.get(download_path(other), params={"version_id": v2["version_id"]}).status_code == 404
    assert outsider.get(download_path(document_id), params={"version_id": v2["version_id"]}).status_code == 403
    assert claimant.get(download_path(document_id), params={"version_id": v2["version_id"]}).status_code == 403
    with get_pg_conn() as conn:
        conn.execute("UPDATE estate_profile SET status = 'PENDING_VERIFICATION' WHERE estate_id = %s", (vault_id,))
        assert conn.execute(
            "SELECT count(*) FROM audit_event WHERE action = 'DOCUMENT_VERSION_UPLOADED' AND target_ref = %s",
            (str(document_id),),
        ).fetchone()[0] == 2
    assert owner.post(path, files={"file": ("v4.txt", raw_v3)}).status_code == 409
    assert len(assert_ok(owner.get(path))) == 3


@pytest.mark.parametrize("fail_in_mongo", [True, False])
def test_version_upload_compensates_storage_failure(vault, mongo_db, monkeypatch, fail_in_mongo):
    owner = vault[0]
    doc_id = vault_statement(owner)["document_id"]
    before = set(config.VAULT_DIR.glob("*.bin"))

    def fail(*args, **kwargs):
        if fail_in_mongo:
            raise PyMongoError("Test version insert failure")
        raise psycopg.Error("Test audit failure")

    if fail_in_mongo:
        monkeypatch.setattr(type(mongo_db["file_versions"]), "insert_one", fail)
    else:
        monkeypatch.setattr("api.routes.documents.write_audit", fail)
    result = owner.post(f"/owner/documents/{doc_id}/versions", files={"file": ("v2.txt", b"HDFC Account Statement\nAccount No: 88221101")})
    assert result.status_code == 503
    assert mongo_db["file_versions"].count_documents({"pg_document_id": doc_id}) == 1
    assert set(config.VAULT_DIR.glob("*.bin")) == before


def assert_erased(client, username, person_id, make_client, old_tokens):
    result = erase(client)
    data = assert_ok(result)
    assert data["erased"] and data["status"] == "erased" and data["export_bundle"] is None
    assert data["recent_audit_log"][0]["action"] == "DPDP_DATA_ERASURE_COMPLETED"
    assert "Max-Age=0" in result.headers["set-cookie"]
    assert client.cookies.get(config.COOKIE_NAME) is None
    fresh = make_client()
    for token in old_tokens:
        fresh.cookies.set(config.COOKIE_NAME, token)
        assert fresh.get("/auth/me").status_code == 401
    assert fresh.post("/auth/login", json={"username": username, "password": "demo-only"}).status_code == 401
    with get_pg_conn() as conn:
        row = conn.execute("""
            SELECT a.account_id, a.is_erased, a.username, a.password_hash,
                   p.display_name, p.contact_email, p.contact_phone
            FROM person p JOIN account a USING (account_id) WHERE p.person_id = %s
        """, (person_id,)).fetchone()
        account_id = row[0]
        assert row[1] and row[2].startswith(f"erased_{account_id}_")
        assert row[3:] == ("!ERASED!", "Erased User", None, None)
        assert data["actor_ref"] == f"acct:{account_id}"
        assert conn.execute("SELECT 1 FROM user_session WHERE account_id = %s", (account_id,)).fetchone() is None
        assert conn.execute("""
            SELECT 1 FROM audit_event WHERE action = 'DPDP_DATA_ERASURE_COMPLETED' AND actor_ref = %s
        """, (data["actor_ref"],)).fetchone()


def test_erasure_blocks_pending_active_and_deferred_then_purges_claimant_proof(vault, make_client, mongo_db, monkeypatch):
    owner = vault[0]
    claimant, username, claimant_id = account(make_client, "CLAIMANT", "Proof Erasure Claimant")
    ready_id = new_asset(owner)
    retained_doc_id = vault_statement(owner, ready_id)["document_id"]
    held_id = new_asset(owner)
    request_id = start_release(vault, claimant, claimant_id, [ready_id, held_id], monkeypatch)
    assert erase(owner).status_code == 409
    certificate = assert_ok(owner.get("/owner/release-alerts"))[0]["certificate_document_id"]
    finish_release(request_id)
    assert erase(owner).status_code == 409
    assert erase(claimant).status_code == 409
    for client in (owner, claimant):
        assert "DPDP_ERASURE_BLOCKED_ACTIVE_WORKFLOW" in {
            event["action"] for event in assert_ok(client.get("/privacy/audit"))["events"]
        }

    workflow_id = assert_ok(claimant.get("/claimants/me/assets"))[0]["workflow_id"]
    proof = assert_ok(claimant.post(f"/workflows/{workflow_id}/documents", data={"document_type": "CLAIM_FORM"},
                                   files={"file": ("claim.txt", b"Proof for erasure")}))
    proof_id = proof["document_id"]
    proof_paths = file_objects(mongo_db, proof_id)
    retained_paths = file_objects(mongo_db, retained_doc_id) + file_objects(mongo_db, certificate)
    with get_pg_conn() as conn:
        conn.execute("UPDATE workflow SET status = 'SETTLED' WHERE workflow_id = %s", (workflow_id,))
        conn.execute("UPDATE person SET contact_email = 'claim@example.com', contact_phone = '+911234567890' WHERE person_id = %s",
                     (claimant_id,))
    assert erase(owner).status_code == 409  # The unresolved deferred notice alone is a hold.
    assert proof_paths and len(retained_paths) == 2 and all(path.exists() for path in proof_paths + retained_paths)
    other_session = make_client(username, "demo-only")
    assert_erased(claimant, username, claimant_id, make_client,
                  [claimant.cookies[config.COOKIE_NAME], other_session.cookies[config.COOKIE_NAME]])
    assert not any(path.exists() for path in proof_paths)
    assert all(path.exists() for path in retained_paths)
    assert not mongo_db["file_versions"].find_one({"pg_document_id": proof_id})
    with get_pg_conn() as conn:
        assert conn.execute("SELECT 1 FROM workflow_document WHERE document_id = %s", (proof_id,)).fetchone() is None
        assert conn.execute("SELECT document_id FROM document WHERE document_id = ANY(%s)", ([retained_doc_id, certificate],)).rowcount == 2


@pytest.mark.parametrize("disk_outage", [False, True])
def test_owner_erasure_deletes_editable_vault_and_worker_retries_files(vault, make_client, mongo_db, monkeypatch, disk_outage):
    owner, username, person_id, vault_id = vault
    asset_id = new_asset(owner)
    assert_ok(owner.patch("/owner/alert-settings", json={"contact_email": "owner@example.com", "contact_phone": "+91 99887 76655"}))
    linked = vault_statement(owner, asset_id)["document_id"]
    unlinked = vault_statement(owner)
    doc_ids = [linked, unlinked["document_id"]]
    assert unlinked["extraction_id"]
    v2 = assert_ok(owner.post(f"/owner/documents/{linked}/versions", files={"file": ("v2.txt", b"HDFC Account Statement\nAccount No: 88221101")}))
    assert v2["version_number"] == 2
    paths = [path for doc_id in doc_ids for path in file_objects(mongo_db, doc_id)]
    assert len(paths) == 3 and all(path.exists() for path in paths)
    with get_pg_conn() as conn:
        family_id = conn.execute("INSERT INTO person (display_name, created_by_owner_id) VALUES ('Minor', %s) RETURNING person_id",
                                 (person_id,)).fetchone()[0]
        conn.execute("INSERT INTO nomination (asset_id, nominee_person_id, allocation_pct) VALUES (%s, %s, 100)", (asset_id, family_id))
        conn.execute("INSERT INTO ownership_share VALUES (%s, %s, 100)", (asset_id, person_id))
        conn.execute("INSERT INTO designation VALUES (%s, 2, 'LEGAL_HEIR')", (asset_id,))

    def unavailable(_):
        raise OSError("Test disk outage")

    with monkeypatch.context() as patch:
        if disk_outage:
            patch.setattr("legacyledger.storage.proof_cleanup.delete_object", unavailable)
        assert_erased(owner, username, person_id, make_client, [owner.cookies[config.COOKIE_NAME]])
        assert all(path.exists() == disk_outage for path in paths)
    with get_pg_conn() as conn:
        assert conn.execute("SELECT 1 FROM estate_profile WHERE estate_id = %s", (vault_id,)).fetchone() is None
        assert conn.execute("SELECT 1 FROM asset WHERE asset_id = %s", (asset_id,)).fetchone() is None
        assert conn.execute("SELECT 1 FROM document WHERE document_id = ANY(%s)", (doc_ids,)).fetchone() is None
        assert conn.execute("SELECT 1 FROM claimant_proof_cleanup WHERE document_id = ANY(%s)", (doc_ids,)).rowcount == (2 if disk_outage else 0)
        assert conn.execute("SELECT display_name FROM person WHERE person_id = %s", (family_id,)).fetchone()[0] == "Erased User"
    retry_claimant_proof_cleanup()
    assert not any(path.exists() for path in paths)
    for collection in ("file_versions", "extraction_candidates"):
        assert not mongo_db[collection].find_one({"pg_document_id": {"$in": doc_ids}})
    assert mongo_db["file_versions"].find_one({"pg_document_id": 1})


def test_session_hash_rate_limits_and_worker_cleanup(make_client, monkeypatch):
    owner, username, _ = account(make_client, "OWNER", "Rate Limit Owner")
    monkeypatch.setattr(config, "LOGIN_RATE_LIMIT_MAX", 3)
    session = owner.cookies[config.COOKIE_NAME]
    digest = _hash_token(session)
    expired_token = _hash_token(uuid4().hex)
    old_key = f"test-old:{uuid4().hex}"
    account_id = assert_ok(owner.get("/auth/me"))["account_id"]
    with get_pg_conn() as conn:
        assert conn.execute("SELECT session_token FROM user_session WHERE session_token = %s", (digest,)).fetchone() == (digest,)
        assert conn.execute("SELECT 1 FROM user_session WHERE session_token = %s", (session,)).fetchone() is None
        assert len(digest) == 64 and digest == hashlib.sha256(session.encode()).hexdigest()
        conn.execute("INSERT INTO user_session (session_token, account_id, expires_at) VALUES (%s, %s, NOW())",
                     (expired_token, account_id))
        conn.execute("INSERT INTO login_attempt (rate_key, attempted_at) VALUES (%s, NOW() - INTERVAL '2 days')",
                     (old_key,))

    client_ip = f"test-login-{uuid4().hex}"
    spray_ip = f"test-spray-{uuid4().hex}"
    login_path = "/auth/login"
    account_key = "login:" + _hash_token(json.dumps([client_ip, username.lower()]))
    with TestClient(app, client=(client_ip, 50000)) as fresh, TestClient(app, client=(spray_ip, 50000)) as spray:
        for _ in range(2):
            assert fresh.post(login_path, json={"username": username.upper(), "password": "bad"}).status_code == 401
        assert fresh.post(login_path, json={"username": username, "password": "demo-only"}).status_code == 200
        for _ in range(3):
            assert fresh.post(login_path, json={"username": username, "password": "bad"}).status_code == 401
        limited = fresh.post(login_path, json={"username": username, "password": "demo-only"})
        assert limited.status_code == 429 and 0 < int(limited.headers["Retry-After"]) <= config.LOGIN_RATE_LIMIT_WINDOW_SECONDS
        for _ in range(12):
            assert spray.post(login_path, json={"username": uuid4().hex, "password": "bad"}).status_code == 401
        assert spray.post(login_path, json={"username": uuid4().hex, "password": "bad"}).status_code == 429
        with get_pg_conn() as conn:
            conn.execute("UPDATE login_attempt SET attempted_at = NOW() - INTERVAL '2 days' WHERE rate_key = %s", (account_key,))
            assert conn.execute("SELECT 1 FROM audit_event WHERE action = 'LOGIN_RATE_LIMITED'").fetchone()
        assert fresh.post(login_path, json={"username": username, "password": "demo-only"}).status_code == 200

    sessions, attempts = cleanup_auth_state()
    assert sessions >= 1 and attempts >= 1
    with get_pg_conn() as conn:
        assert not conn.execute("SELECT 1 FROM user_session WHERE session_token = %s", (expired_token,)).fetchone()
        assert not conn.execute("SELECT 1 FROM login_attempt WHERE rate_key = %s", (old_key,)).fetchone()
        assert conn.execute("SELECT 1 FROM user_session WHERE session_token = %s", (digest,)).fetchone()


def test_pool_reuses_connection_clears_failed_transactions_and_separates_dsn(monkeypatch, make_client):
    def pid(conn):
        return conn.execute("SELECT pg_backend_pid()").fetchone()[0]

    with get_pg_conn() as conn:
        original_pid = pid(conn)
    with pytest.raises(psycopg.Error), get_pg_conn() as conn:
        assert pid(conn) == original_pid
        conn.execute("SELECT 1 / 0")
    assert make_client().get("/health").is_success
    with get_pg_conn() as conn:
        assert pid(conn) == original_pid

    with monkeypatch.context() as patch:
        alternate = psycopg.conninfo.make_conninfo(config.PG_DSN, application_name="pool-alternate")
        patch.setattr(config, "PG_DSN", alternate)
        with get_pg_conn() as conn:
            assert pid(conn) != original_pid
            assert conn.execute("SHOW application_name").fetchone() == ("pool-alternate",)
    with get_pg_conn() as conn:
        assert pid(conn) == original_pid


def test_alert_settings_and_simulated_release_delivery(vault, make_client, monkeypatch):
    owner = vault[0]
    claimant = make_client("meera.claimant")
    assert claimant.get("/owner/alert-settings").status_code == 403
    assert not assert_ok(owner.get("/owner/alert-settings"))["smtp_configured"]
    assert owner.patch("/owner/alert-settings", json={"contact_email": "invalid"}).status_code == 422
    assert owner.patch("/owner/alert-settings", json={"contact_phone": "+91 a"}).status_code == 422
    saved = assert_ok(owner.patch("/owner/alert-settings", json={
        "contact_email": "  safety@example.com  ", "contact_phone": "+91 99887 76655",
    }))
    assert saved["contact_email"] == "safety@example.com"
    assert saved == assert_ok(owner.get("/owner/alert-settings"))
    results = assert_ok(owner.post("/owner/alert-settings/test"))["results"]
    assert [row["status"] for row in results] == ["DELIVERED", "SIMULATED_LOGGED", "SIMULATED_LOGGED"]
    assert all(row["delivery_detail"] for row in results)
    asset_id = new_asset(owner)
    vault_statement(owner, asset_id)
    request_id = start_release(vault, claimant, 2, [asset_id], monkeypatch)
    notifications = assert_ok(owner.get("/owner/release-alerts"))[0]["notifications"]
    assert {row["channel"]: row["status"] for row in notifications} == {
        "IN_APP": "DELIVERED", "EMAIL": "SIMULATED_LOGGED", "WHATSAPP": "SIMULATED_LOGGED",
    }
    assert all(row["attempted_at"] and row["delivery_detail"] for row in notifications)
    cleared = assert_ok(owner.patch("/owner/alert-settings", json={"contact_phone": None}))
    assert cleared["contact_phone"] is None and cleared["contact_email"] == saved["contact_email"]
    finish_release(request_id)
    assert owner.patch("/owner/alert-settings", json={"contact_email": None}).status_code == 409


def test_live_alert_delivery_and_sanitized_failure(vault, make_client, monkeypatch):
    owner = vault[0]
    claimant, _, claimant_id = account(make_client, "CLAIMANT", "Live Alert Claimant")
    monkeypatch.setattr(config, "ALERT_SMTP_HOST", "smtp.example.com")
    monkeypatch.setattr(config, "ALERT_SMTP_USE_TLS", True)
    monkeypatch.setattr(config, "ALERT_SMTP_USER", "smtp-test")
    monkeypatch.setattr(config, "ALERT_SMTP_PASSWORD", "private-password")
    webhook_url = "https://example.com/private-webhook"
    monkeypatch.setattr(config, "ALERT_WEBHOOK_URL", webhook_url)
    assert_ok(owner.patch("/owner/alert-settings", json={"contact_email": "safety@example.com", "contact_phone": "+919988776655"}))
    assert assert_ok(owner.get("/owner/alert-settings")) == {
        "contact_email": "safety@example.com", "contact_phone": "+919988776655",
        "smtp_configured": True, "webhook_configured": True,
    }
    smtp = MagicMock()
    urlopen = MagicMock()
    urlopen.return_value.__enter__.return_value.status = 202
    monkeypatch.setattr("legacyledger.notifications.smtplib.SMTP", smtp)
    monkeypatch.setattr("legacyledger.notifications.urlopen", urlopen)

    result = assert_ok(owner.post("/owner/alert-settings/test"))["results"]
    assert all(row["status"] == "DELIVERED" for row in result)
    assert json.loads(urlopen.call_args.args[0].data)["is_test"] is True
    client = smtp.return_value.__enter__.return_value
    client.starttls.assert_called_once()
    client.login.assert_called_once_with("smtp-test", "private-password")
    assert client.send_message.call_args.args[0]["To"] == "safety@example.com"
    urlopen.side_effect = HTTPError(webhook_url, 502, "private endpoint", {}, None)
    asset_id = new_asset(owner)
    vault_statement(owner, asset_id)
    request_id = start_release(vault, claimant, claimant_id, [asset_id], monkeypatch)
    payload = json.loads(urlopen.call_args.args[0].data)
    assert payload["request_id"] == request_id and payload["contact_phone"] == "+919988776655"
    assert payload["veto_deadline_at"] and payload["veto_url"].endswith("/owner/alerts") and not payload["is_test"]
    notices = {row["channel"]: row for row in assert_ok(owner.get("/owner/release-alerts"))[0]["notifications"]}
    assert notices["EMAIL"]["status"] == "DELIVERED" and "safety@example.com" in notices["EMAIL"]["delivery_detail"]
    assert notices["WHATSAPP"]["status"] == "FAILED"
    assert "private" not in notices["WHATSAPP"]["delivery_detail"]
    client.send_message.side_effect = OSError("private-password")
    failure = assert_ok(owner.post("/owner/alert-settings/test"))["results"][1]
    assert failure["status"] == "FAILED" and "private" not in failure["delivery_detail"]
    audit = assert_ok(owner.get("/privacy/audit"))["events"]
    assert {event["action"] for event in audit} >= {"SAFETY_ALERT_TESTED", "ALERT_SETTINGS_UPDATED"}
    assert seeded_bank(make_client("meera.claimant"))["branch_name"]
