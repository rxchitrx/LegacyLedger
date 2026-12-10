import io
from uuid import uuid4

from PIL import Image
import psycopg
import pymupdf
import pytest

from legacyledger.config import PG_DSN, VAULT_DIR
from test_estate_lifecycle import add_test_account, assert_ok, certificate_pdf
from worker.main import process_due_releases, retry_claimant_proof_cleanup


def seeded_bank(client):
    return next(row for row in assert_ok(client.get("/claimants/me/assets")) if row["asset_id"] == 1)


def download_path(doc_id):
    return f"/documents/{doc_id}/download"


def vault_statement(owner, asset_id=None):
    return assert_ok(owner.post(
        "/owner/documents",
        data={"document_type": "BANK_STATEMENT", "asset_ids": str(asset_id) if asset_id else ""},
        files={"file": ("statement.txt", b"HDFC Bank Account Statement\nAccount No: 88221100", "text/plain")},
    ))


def new_asset(owner, **fields):
    return assert_ok(owner.post("/owner/assets", json={
        "institution_id": 1, "asset_type": "BANK_ACCOUNT", "raw_identifier": uuid4().hex, **fields,
    }))["asset_id"]


def test_released_documents_provenance_and_inline_download(make_client):
    claimant = make_client("meera.claimant")
    outsider_owner = make_client("priya.owner")
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        outsider_login, _ = add_test_account(cur, "CLAIMANT", "Outside Claimant")
    outsider = make_client(outsider_login, "demo-only")

    bank = seeded_bank(claimant)
    assert bank["owner_name"] == "Arjun Rao"
    assert bank["released_at"] and "4821" in bank["handoff_note"]
    assert bank["linked_doc_count"] == len(bank["released_documents"]) == 3

    files = assert_ok(claimant.get("/claimants/me/documents"))
    assert len(files) == 4
    assert {file["source_kind"] for file in files} == {"RELEASE_CERTIFICATE", "OWNER_VAULT"}
    assert all(file["uploaded_at"] and file["released_at"] and file["owner_name"] == "Arjun Rao" for file in files)
    certificate = next(file for file in files if file["source_kind"] == "RELEASE_CERTIFICATE")
    assert certificate["uploader_name"] == "Meera Rao"
    assert {asset["asset_id"] for asset in certificate["assets"]} == {1, 2}
    assert {"institution_name", "asset_type", "account_mask", "workflow_id"} <= certificate["assets"][0].keys()

    workflow = assert_ok(claimant.get(f"/workflows/{bank['workflow_id']}"))
    assert workflow["release_request_id"] == 1
    assert workflow["owner_name"] == bank["owner_name"]
    assert workflow["released_at"] == bank["released_at"]
    assert workflow["handoff_note"] == bank["handoff_note"]
    minor = next(n for n in workflow["nominations"] if n["is_minor"])
    assert minor["appointee_name"] == "Meera Rao" and float(minor["allocation_pct"]) == 40
    assert workflow["ownership_shares"][0]["display_name"] == "Arjun Rao"
    assert float(workflow["ownership_shares"][0]["ownership_share"]) == 100
    assert {doc["document_id"] for doc in workflow["documents"]} == {
        doc["document_id"] for doc in bank["released_documents"]
    }
    assert all(doc["uploader_name"] and doc["uploaded_at"] for doc in workflow["documents"])

    for file in files:
        path = download_path(file["document_id"])
        inline = claimant.get(path, params={"inline": "true"})
        attachment = claimant.get(path)
        assert inline.is_success and attachment.is_success
        assert inline.content == attachment.content
        assert inline.headers["content-disposition"] == f'inline; filename="{file["filename"]}"'
        assert attachment.headers["content-disposition"] == f'attachment; filename="{file["filename"]}"'
        if file is certificate:
            assert inline.headers["content-type"] == "application/pdf"
            with pymupdf.open(stream=inline.content) as pdf:
                assert "Arjun Rao" in pdf[0].get_text()
        else:
            assert inline.headers["content-type"] == "text/plain; charset=utf-8"
        assert outsider.get(path, params={"inline": "true"}).status_code == 403
        assert outsider_owner.get(path).status_code == 403
    assert assert_ok(outsider.get("/claimants/me/documents")) == []
    assert outsider.get(f"/workflows/{bank['workflow_id']}").status_code == 403
    assert outsider_owner.get("/claimants/me/documents").status_code == 403

    unreleased_doc = vault_statement(outsider_owner, 3)["document_id"]
    try:
        assert claimant.get(download_path(unreleased_doc), params={"inline": "true"}).status_code == 403
    finally:
        assert_ok(outsider_owner.delete(f"/owner/documents/{unreleased_doc}"))


def test_proof_upload_permissions_and_storage(make_client, mongo_db):
    claimant = make_client("meera.claimant")
    owner = make_client("arjun.owner")
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        outsider_login, outsider_person = add_test_account(cur, "CLAIMANT", "Second Proof Reviewer")
    outsider = make_client(outsider_login, "demo-only")

    bank = seeded_bank(claimant)
    workflow_id = bank["workflow_id"]
    path = f"/workflows/{workflow_id}/documents"

    def upload(client, filename="counter-receipt.txt", content=b"Claim received at branch", kind="BRANCH_RECEIPT"):
        return client.post(path, data={"document_type": kind}, files={"file": (filename, content)})

    assert upload(owner).status_code == 403
    assert upload(outsider).status_code == 403
    assert upload(claimant, "unexpected.pdf", b"not a PDF").status_code == 422
    assert upload(claimant, content=b"").status_code == 422
    assert upload(claimant, content=b"x" * (10 * 1024 * 1024 + 1)).status_code == 422
    assert upload(claimant, kind="BANK_STATEMENT").status_code == 422

    for extension, image_format, mime in (("png", "PNG", "image/png"), ("jpeg", "JPEG", "image/jpeg")):
        image = io.BytesIO()
        Image.new("RGB", (5, 5), "white").save(image, format=image_format)
        uploaded = assert_ok(upload(claimant, f"receipt.{extension}", image.getvalue()))
        assert claimant.get(download_path(uploaded["document_id"]), params={"inline": "true"}).headers["content-type"] == mime
        assert_ok(claimant.delete(f'{path}/{uploaded["document_id"]}'))

    proof = assert_ok(upload(claimant))
    doc_id = proof["document_id"]
    assert proof["source_kind"] == "CLAIMANT_PROOF" and proof["uploaded_at"] and proof["can_delete"]
    version = mongo_db["file_versions"].find_one({"pg_document_id": doc_id})
    ciphertext = VAULT_DIR / f'{version["vault_object_id"]}.bin'
    assert ciphertext.is_file() and b"Claim received at branch" not in ciphertext.read_bytes()
    assert claimant.get(download_path(doc_id), params={"inline": "true"}).content == b"Claim received at branch"
    assert outsider.get(download_path(doc_id)).status_code == 403
    assert owner.get(download_path(doc_id)).status_code == 403
    assert claimant.delete(f"{path}/{bank['released_documents'][0]['document_id']}").status_code == 404
    assert any(file["document_id"] == doc_id for file in assert_ok(claimant.get("/claimants/me/documents")))

    with psycopg.connect(PG_DSN) as conn:
        conn.execute("INSERT INTO workflow_permission VALUES (%s, %s, 'READ_WRITE')", (workflow_id, outsider_person))
    try:
        assert outsider.get(download_path(doc_id)).is_success
        detail = assert_ok(outsider.get(f"/workflows/{workflow_id}"))
        assert detail["claimant_documents"][0]["can_delete"] is False
        assert outsider.delete(f"{path}/{doc_id}").status_code == 404
    finally:
        with psycopg.connect(PG_DSN) as conn:
            conn.execute("DELETE FROM workflow_permission WHERE workflow_id = %s AND claimant_person_id = %s",
                         (workflow_id, outsider_person))

    original_status = bank["workflow_status"]
    try:
        with psycopg.connect(PG_DSN) as conn:
            conn.execute("UPDATE workflow_permission SET access_mode = 'READ_ONLY' WHERE workflow_id = %s", (workflow_id,))
        assert upload(claimant).status_code == 403
        assert claimant.delete(f"{path}/{doc_id}").status_code == 403
        with psycopg.connect(PG_DSN) as conn:
            conn.execute("UPDATE workflow_permission SET access_mode = 'READ_WRITE' WHERE workflow_id = %s", (workflow_id,))
            conn.execute("UPDATE workflow SET status = 'SETTLED' WHERE workflow_id = %s", (workflow_id,))
        assert upload(claimant).status_code == 409
        assert claimant.delete(f"{path}/{doc_id}").status_code == 409
        assert claimant.get(download_path(doc_id)).is_success
    finally:
        with psycopg.connect(PG_DSN) as conn:
            conn.execute("UPDATE workflow_permission SET access_mode = 'READ_WRITE' WHERE workflow_id = %s", (workflow_id,))
            conn.execute("UPDATE workflow SET status = %s WHERE workflow_id = %s", (original_status, workflow_id))

    assert_ok(claimant.delete(f"{path}/{doc_id}"))
    assert claimant.get(download_path(doc_id)).status_code == 403
    assert not ciphertext.exists()
    assert mongo_db["file_versions"].find_one({"pg_document_id": doc_id}) is None
    with psycopg.connect(PG_DSN) as conn:
        assert conn.execute("SELECT 1 FROM workflow_document WHERE document_id = %s", (doc_id,)).fetchone() is None
        assert {row[0] for row in conn.execute(
            "SELECT action FROM audit_event WHERE target_type = 'DOCUMENT' AND target_ref = %s",
            (str(doc_id),),
        )} >= {"CLAIMANT_DOCUMENT_UPLOADED", "CLAIMANT_DOCUMENT_DELETED"}


def test_failed_storage_cleanup_is_retried(make_client, mongo_db, monkeypatch):
    claimant = make_client("meera.claimant")
    workflow_id = seeded_bank(claimant)["workflow_id"]
    path = f"/workflows/{workflow_id}/documents"
    proof = assert_ok(claimant.post(
        path, data={"document_type": "CLAIM_FORM"},
        files={"file": ("claim.txt", b"Claim form")},
    ))
    doc_id = proof["document_id"]

    def unavailable(_object_id):
        raise OSError("Simulated unavailable vault")

    with monkeypatch.context() as patch:
        patch.setattr("legacyledger.storage.proof_cleanup.delete_object", unavailable)
        assert_ok(claimant.delete(f"{path}/{doc_id}"))
    assert claimant.get(download_path(doc_id)).status_code == 403
    assert mongo_db["file_versions"].find_one({"pg_document_id": doc_id})
    retry_claimant_proof_cleanup()
    assert mongo_db["file_versions"].find_one({"pg_document_id": doc_id}) is None
    with psycopg.connect(PG_DSN) as conn:
        assert conn.execute("SELECT 1 FROM claimant_proof_cleanup WHERE document_id = %s", (doc_id,)).fetchone() is None


def test_owner_reads_certificate_during_veto_and_claimant_sees_held_assets(make_client, monkeypatch):
    monkeypatch.setattr("api.routes.release.DEMO_AUTO_VERIFY", True)
    monkeypatch.setattr("worker.main.DEMO_AUTO_VERIFY", True)
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        owner_login, _ = add_test_account(cur, "OWNER", "Certificate Test Owner")
    owner = make_client(owner_login, "demo-only")
    meera = make_client("meera.claimant")
    unrelated = make_client("arjun.owner")
    estate_id = assert_ok(owner.post("/owner/estate"))["estate"]["estate_id"]
    ready_asset = new_asset(owner)
    held_asset = new_asset(owner)
    vault_statement(owner, ready_asset)
    for asset_id in (ready_asset, held_asset):
        assert_ok(owner.post(f"/owner/assets/{asset_id}/designations", json={
            "claimant_person_id": 2, "claim_route": "LEGAL_HEIR",
        }))
    with psycopg.connect(PG_DSN) as conn:
        conn.execute("UPDATE estate_profile SET is_demo = TRUE WHERE estate_id = %s", (estate_id,))

    pdf = certificate_pdf("Certificate Test Owner")
    request = assert_ok(meera.post(
        "/claimant/release-requests", data={"estate_id": estate_id},
        files={"certificate": ("certificate.pdf", pdf, "application/pdf")},
    ))
    assert request["certificate_check_outcome"] == "PASSED"
    alert = assert_ok(owner.get("/owner/release-alerts"))[0]
    assert alert["can_veto"] and alert["certificate_filename"] == "certificate.pdf" and alert["check_reason"]
    path = download_path(alert["certificate_document_id"])
    assert owner.get(path, params={"inline": "true"}).content == pdf
    assert owner.get(path).content == pdf
    assert unrelated.get(path).status_code == 403
    assert meera.get(path).status_code == 403

    with psycopg.connect(PG_DSN) as conn:
        conn.execute("UPDATE release_request SET veto_deadline_at = NOW() - INTERVAL '1 second' WHERE request_id = %s",
                     (request["request_id"],))
    assert process_due_releases() == 1

    summary = assert_ok(meera.get("/release-summary"))["items"]
    held = next(asset for asset in summary if asset["asset_id"] == held_asset)
    assert held["release_outcome"] == "DEFERRED" and held["workflow_id"] is None
    assert held["deferred_reason"] == "Supporting documents are incomplete."
    assert meera.get(path, params={"inline": "true"}).content == pdf
    assets = assert_ok(meera.get("/claimants/me/assets"))
    assert any(asset["asset_id"] == ready_asset for asset in assets)
    assert not any(asset["asset_id"] == held_asset for asset in assets)


def test_owner_crud_handoff_and_vault_links(make_client, mongo_db):
    owner = make_client("priya.owner")
    label = f"Test Bank {uuid4().hex}"
    institution = assert_ok(owner.post("/owner/institutions", json={"name": label}))
    assert assert_ok(owner.post("/owner/institutions", json={"name": f" {label.upper()} "})) == institution

    minor = assert_ok(owner.post("/owner/people", json={"display_name": "Minor Test"}))
    assert minor["role"] is None
    username = f"claimant-{uuid4().hex}"
    account = {"display_name": "Adult Test", "create_claimant_account": True,
               "username": username, "password": "test-claimant-password"}
    claimant = assert_ok(owner.post("/owner/people", json=account))
    assert claimant["role"] == "CLAIMANT"
    assert make_client(username, account["password"]).get("/auth/me").json()["person_id"] == claimant["person_id"]
    assert owner.post("/owner/people", json=account).status_code == 409

    asset_id = new_asset(owner, institution_id=institution["institution_id"], handoff_note="Take the original receipt.")
    path = f"/owner/assets/{asset_id}"

    def asset():
        return next(row for row in assert_ok(owner.get("/owner/estate"))["assets"] if row["asset_id"] == asset_id)

    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        unrelated_login, _ = add_test_account(cur, "OWNER", "Unrelated Family")
    unrelated_owner = make_client(unrelated_login, "demo-only")
    assert_ok(unrelated_owner.post("/owner/estate"))
    assert not {minor["person_id"], claimant["person_id"]} & {
        person["person_id"] for person in assert_ok(unrelated_owner.get("/owner/estate"))["people"]
    }
    unrelated_asset = new_asset(unrelated_owner)
    assert unrelated_owner.post(f"/owner/assets/{unrelated_asset}/ownership", json={
        "person_id": minor["person_id"], "ownership_share": 10,
    }).status_code == 404
    assert_ok(unrelated_owner.delete(f"/owner/assets/{unrelated_asset}"))

    assert asset()["handoff_note"] == "Take the original receipt."
    assert_ok(owner.patch(path, json={"handoff_note": "Ask for the claim form."}))
    assert_ok(owner.patch(path, json={"asset_type": "BANK_ACCOUNT"}))
    assert asset()["handoff_note"] == "Ask for the claim form."
    assert owner.patch(path, json={"handoff_note": "x" * 1001}).status_code == 422
    assert_ok(owner.patch(path, json={"handoff_note": None}))
    assert asset()["handoff_note"] is None

    nominee = {"nominee_person_id": minor["person_id"], "appointee_person_id": claimant["person_id"],
               "allocation_pct": 40, "is_minor": True}
    share = {"person_id": minor["person_id"], "ownership_share": 25}
    assert_ok(owner.post(f"{path}/nominations", json=nominee))
    assert_ok(owner.post(f"{path}/ownership", json=share))
    assert_ok(owner.delete(f"{path}/nominations/{minor['person_id']}"))
    assert_ok(owner.delete(f"{path}/ownership/{minor['person_id']}"))
    assert owner.delete(f"{path}/nominations/{minor['person_id']}").status_code == 404
    assert owner.delete(f"{path}/ownership/{minor['person_id']}").status_code == 404

    uploaded = vault_statement(owner)
    document_id = uploaded["document_id"]
    extraction_id = uploaded["extraction_id"]
    assert mongo_db["extraction_candidates"].find_one({"extraction_id": extraction_id})
    assert_ok(owner.delete(f"/owner/extractions/{extraction_id}"))
    assert mongo_db["extraction_candidates"].find_one({"extraction_id": extraction_id}) is None
    assert owner.get(download_path(document_id)).is_success

    link = f"/owner/documents/{document_id}/assets/{asset_id}"
    assert asset()["documentation_status"] == "INCOMPLETE_DOCUMENTATION"
    assert_ok(owner.post(link))
    assert_ok(owner.post(link))
    assert asset()["documentation_status"] == "READY"
    assert_ok(owner.delete(link))
    assert asset()["documentation_status"] == "INCOMPLETE_DOCUMENTATION"
    assert_ok(owner.post(link))
    assert_ok(owner.post(f"{path}/nominations", json=nominee))
    assert_ok(owner.post(f"{path}/ownership", json=share))
    assert_ok(owner.post(f"{path}/designations", json={"claimant_person_id": claimant["person_id"], "claim_route": "LEGAL_HEIR"}))
    assert_ok(owner.delete(path))
    records = assert_ok(owner.get("/owner/estate"))
    assert all(asset_id not in [row["asset_id"] for row in records[key]]
               for key in ("assets", "nominations", "ownership_shares", "designations"))
    assert owner.get(download_path(document_id)).is_success
    assert_ok(owner.delete(f"/owner/documents/{document_id}"))

    with psycopg.connect(PG_DSN) as conn:
        actions = {row[0] for row in conn.execute(
            "SELECT action FROM audit_event WHERE target_type = 'ASSET' AND target_ref = %s",
            (str(asset_id),),
        )}
        assert actions >= {"ASSET_DELETED", "NOMINATION_REMOVED", "OWNERSHIP_SHARE_REMOVED",
                           "DOCUMENT_LINKED", "DOCUMENT_UNLINKED", "ASSET_DEMOTED_INCOMPLETE_DOCS"}


@pytest.mark.parametrize(("method", "path", "payload"), [
    ("DELETE", "/owner/assets/1", None),
    ("DELETE", "/owner/assets/1/nominations/2", None),
    ("DELETE", "/owner/assets/1/ownership/1", None),
    ("POST", "/owner/documents/2/assets/1", None),
    ("DELETE", "/owner/documents/2/assets/1", None),
    ("DELETE", "/owner/extractions/any", None),
    ("POST", "/owner/institutions", {"name": "Frozen Bank"}),
    ("POST", "/owner/people", {"display_name": "Frozen Person"}),
    ("PATCH", "/owner/assets/1", {"handoff_note": "Frozen"}),
    ("POST", "/owner/assets", {"institution_id": 1, "asset_type": "BANK_ACCOUNT", "raw_identifier": "frozen-test"}),
])
def test_frozen_owner_mutations_are_rejected(make_client, method, path, payload):
    owner = make_client("arjun.owner")
    response = owner.request(method, path, json=payload)
    assert response.status_code == 409, response.text


def test_document_asset_trigger_freezes_released_links(pg_conn):
    for statement in (
        "INSERT INTO document_asset (document_id, asset_id) VALUES (2, 2)",
        "UPDATE document_asset SET asset_id = 3 WHERE document_id = 2 AND asset_id = 1",
        "DELETE FROM document_asset WHERE document_id = 2 AND asset_id = 1",
    ):
        with pytest.raises(psycopg.errors.RaiseException, match="frozen"):
            with pg_conn.transaction():
                pg_conn.execute(statement)
