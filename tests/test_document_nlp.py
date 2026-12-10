from datetime import date, timedelta
from pathlib import Path
from uuid import uuid4

import pymupdf
import pytest
from PIL import Image

from legacyledger.extraction import extractor
from legacyledger.extraction.extractor import DocumentValidationError, check_death_certificate, extract_statement_candidates
from legacyledger.nlp.doc_classifier import classify_document
from legacyledger.nlp.financial_ner import extract_financial_entities
from legacyledger.nlp.name_matcher import match_person_name


HINDI_CERTIFICATE = (
    "मृत्यु प्रमाण पत्र\n"
    "मृतक का नाम: अर्जुन राव\n"
    "पंजीकरण संख्या: MC/२०२६/४८२१\n"
    "मृत्यु की तिथि: १५/०३/२०२६"
)


@pytest.mark.parametrize(("kind", "english", "hindi"), [
    ("BANK_STATEMENT", "ICICI Bank Account Statement\nAccount No: 12345678\nClosing Balance: INR 25,00,000",
     "बैंक खाता विवरण\nखाता संख्या: १२३४५६७८\nसमापन शेष: ₹ ४,५०,०००"),
    ("MUTUAL_FUND_CAS", "CAMS Consolidated Account Statement\nHDFC Mutual Fund\nFolio No: 9912",
     "समेकित खाता विवरण\nम्यूचुअल फंड\nफोलियो संख्या: ९९१२"),
    ("INSURANCE_POLICY", "LIC of India Insurance Policy\nPolicy No: 12345678\nSum Assured: 1.2 Crore",
     "जीवन बीमा पॉलिसी\nपॉलिसी संख्या: १२३४५६७८\nबीमित राशि: १.२ करोड़"),
    ("FD_RECEIPT", "Axis Bank Fixed Deposit Receipt\nDeposit No: 12345678\nMaturity Date: 31/12/2027",
     "सावधि जमा रसीद\nजमा संख्या: १२३४५६७८\nपरिपक्वता की तिथि: ३१/१२/२०२७"),
    ("NOMINATION_FORM", "Nomination Form DA-1\nRegistered Nominee: Meera Sharma",
     "नामांकन प्रपत्र\nनामांकित व्यक्ति का नाम: मीरा शर्मा"),
    ("IDENTITY_PROOF", "Government of India\nAadhaar Card\n1234 5678 9012",
     "भारत सरकार\nआधार कार्ड\n१२३४ ५६७८ ९०१२"),
    ("DEATH_CERTIFICATE", "Certificate of Death\nDeceased Name: Arjun Rao\nRegistration No: MC-42",
     HINDI_CERTIFICATE),
])
def test_classifies_each_type_in_english_and_hindi(kind, english, hindi):
    for text in (english, hindi):
        result = classify_document(text)
        assert result["document_type"] == kind, result
        assert 0.45 <= result["confidence"] <= 1
        assert result["scores"][kind] == result["confidence"]
        assert result["method"] == "domain_cues+prototype_similarity"
        if kind != "DEATH_CERTIFICATE":
            extraction = extract_statement_candidates(text.encode(), "document.txt", "AUTO")
            assert extraction["detected_document_type"] == kind


@pytest.mark.parametrize("text", [
    "Ingredients: flour and sugar. Mix for 2 minutes.",
    "Store receipt\n2 packets of tea\nTotal: ₹ 340\nThank you for shopping.",
    "Insurance is a concept explained in this essay.",
    "123 !!! XYZ",
])
def test_classifier_rejects_unrelated_text(text):
    result = classify_document(text)
    assert result["document_type"] == "UNKNOWN"
    assert result["confidence"] <= 0.2


@pytest.mark.parametrize(("printed", "canonical"), [
    ("ICICI Bank", "ICICI Bank"), ("Axis Bank", "Axis Bank"), ("SBI", "State Bank of India"),
    ("Kotak Mahindra Bank", "Kotak Mahindra Bank"), ("LIC", "LIC of India"), ("Zerodha", "Zerodha"),
    ("CDSL", "CDSL"), ("Post Office", "India Post"), ("SBI Mutual Fund", "SBI Mutual Fund"),
    ("ICICI Prudential Mutual Fund", "ICICI Prudential Mutual Fund"), ("CAMS", "CAMS"),
    ("KFin Technologies", "KFintech"), ("Cedar Co-operative Bank", "Cedar Co-operative Bank"),
    ("EPFO", "EPFO"), ("आईसीआईसीआई बैंक", "ICICI Bank"),
])
def test_recognizes_financial_institutions(printed, canonical):
    result = extract_financial_entities(printed)
    assert result["summary"]["institution_name"] == canonical
    assert result["extracted_fields"][0]["page"] == 1
    assert 0 < result["extracted_fields"][0]["confidence"] <= 1


@pytest.mark.parametrize(("line", "amount", "band"), [
    ("₹ 4,50,000", 450000, "UNDER_5L"),
    ("Rs. 12.5 Lakh", 1250000, "BETWEEN_5L_15L"),
    ("INR 25,00,000", 2500000, "OVER_15L"),
    ("Sum Assured: 1.2 Crore", 12000000, "OVER_15L"),
    ("Principal Amount: 12,50,000.00", 1250000, "BETWEEN_5L_15L"),
    ("Market Value: Rs 5 Lacs", 500000, "BETWEEN_5L_15L"),
    ("Current Value: 15,00,000", 1500000, "BETWEEN_5L_15L"),
    ("Closing Balance: १५,००,०००.०१", 1500000.01, "OVER_15L"),
])
def test_amounts_and_band_boundaries(line, amount, band):
    summary = extract_financial_entities(line)["summary"]
    assert summary == {"detected_amount": amount, "value_band": band}


@pytest.mark.parametrize("label", ["Account No.", "Folio No", "Policy Number", "Deposit ID", "Demat Account No", "PPF Account No", "UAN"])
def test_masks_indian_identifiers(label):
    entities = extract_financial_entities(f"{label}: XXXX-००९१")
    assert entities["summary"]["account_mask"] == "XXXX-0091"
    assert extract_financial_entities(f"{label}: 999988880091")["summary"]["account_mask"] == "XXXX-0091"


def test_extracts_page_attributed_metadata_and_prefers_labeled_amount():
    result = extract_financial_entities([
        "HDFC Bank\n₹ 250\nBranch: Jayanagar Branch (IFSC: HDFC0000123)",
        "Deposit Amount: ₹ 4,50,000\nDate of Maturity: 03-Mar-2028\n"
        "Name of Nominee: Meera Sharma (wife) 100%\nGuardian: Rohan Rao - brother"
    ])
    assert result["summary"] == {
        "institution_name": "HDFC Bank", "branch_name": "Jayanagar Branch (IFSC: HDFC0000123)",
        "detected_amount": 450000, "value_band": "UNDER_5L", "maturity_date": "2028-03-03",
        "nominee_name": "Meera Sharma", "appointee_name": "Rohan Rao",
    }
    assert {field["page"] for field in result["extracted_fields"] if field["field"] == "maturity_date"} == {2}
    assert extract_financial_entities("IFSC: SBIN0001234")["summary"]["branch_name"] == "IFSC: SBIN0001234"


def test_wrong_identifier_type_does_not_authorize_explicit_upload():
    with pytest.raises(DocumentValidationError, match="number matching"):
        extract_statement_candidates(b"HDFC Bank Account Statement\nPolicy No: 72833333", "statement.txt", "BANK_STATEMENT")


@pytest.mark.parametrize(("extracted", "expected"), [
    ("Arjun Rao", "Arjun Rao"), ("Arjun K. Rao", "Arjun Rao"), ("Arjun Rao", "Arjun K. Rao"),
    ("Rao, Arjun", "Arjun Rao"), ("Late Shri Arjun Rao", "Arjun Rao"), ("Smt. Priya Nair", "Priya Nair"),
    ("स्वर्गीय श्री अर्जुन राव", "Arjun Rao"), ("Arjun Ra0", "Arjun Rao"), ("Priya Na1r", "Priya Nair"),
    ("Arjnu Rao", "Arjun Rao"), ("प्रिया नायर", "Priya Nair"), ("ಶ್ರೀ ಅರ್ಜುನ್ ರಾವ್", "Arjun Rao"),
    ("திரு அர்ஜுன் ராவ்", "Arjun Rao"), ("శ్రీ అర్జున్ రావు", "Arjun Rao"), ("অর্জুন রাও", "Arjun Rao"),
    ("અર્જુન રાવ", "Arjun Rao"), ("അർജുൻ റാവു", "Arjun Rao"), ("ਅਰਜੁਨ ਰਾਵ", "Arjun Rao"),
])
def test_name_match_accepts_supported_variants(extracted, expected):
    result = match_person_name(extracted, expected)
    assert result["matched"] and result["score"] >= 0.9, result
    assert result["explanation"]
    if not extracted.isascii():
        assert result["method"] == "transliterated"
        assert result["transliterated"]


@pytest.mark.parametrize(("name", "expected"), [
    ("Rohan Rao", "Arjun Rao"), ("Meera Rao", "Arjun Rao"), ("रोहन राव", "Arjun Rao"),
    ("Priya Nair", "Arjun Rao"), ("Anil Nair", "Priya Nair"), ("Arjan Rao", "Arjun Rao"),
    ("Rohan Arjun Rao", "Arjun Rao"), ("Rao", "Arjun Rao"),
    ("Anila Nair", "Anil Nair"), ("Arjun Mohan Rao", "Arjun Prasad Rao"),
    ("Arjun Rao and Rohan Rao", "Arjun Rao"), ("Arjun Rao, Rohan Rao", "Rohan Rao"),
])
def test_name_match_rejects_family_members_and_missing_given_name(name, expected):
    assert not match_person_name(name, expected)["matched"]


@pytest.mark.parametrize("date_text, name, include_id", [
    ((date.today() + timedelta(days=3)).isoformat(), "Arjun Rao", True),
    ("2026-03-15", "Rohan Rao", True),
    ("2026-03-15", "Arjun Rao", False),
])
def test_certificate_rejects_invalid_fields(date_text, name, include_id):
    with pymupdf.open() as pdf:
        text = f"Death Certificate\nDeceased Name: {name}\nDate of Death: {date_text}"
        if include_id:
            text += "\nRegistration No: MC/2026/4821"
        pdf.new_page().insert_text((55, 55), text)
        passed, _ = check_death_certificate(pdf.tobytes(), "certificate.pdf", "Arjun Rao")
        assert not passed


def test_native_hindi_pdf_with_indic_numbers():
    fonts = [
        Path("/System/Library/Fonts/Supplemental/Devanagari Sangam MN.ttc"),
        Path("/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf"),
        Path("/usr/share/fonts/truetype/lohit-devanagari/Lohit-Devanagari.ttf"),
    ]
    font = next((file for file in fonts if file.is_file()), None)
    if font is None:
        pytest.skip("A Devanagari font is needed to generate a native-text test PDF.")
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        for index, line in enumerate(HINDI_CERTIFICATE.splitlines()):
            # Keep the Latin registration prefix in a separate span for fonts
            # that contain only Devanagari glyphs.
            before, sep, after = line.partition("MC")
            point = (50, 50 + 24 * index)
            page.insert_text(point, before, fontname="devanagari", fontfile=str(font), fontsize=16)
            if sep:
                width = pymupdf.Font(fontfile=str(font)).text_length(before, fontsize=16)
                offset = pymupdf.get_text_length(sep, fontsize=16)
                page.insert_text((point[0] + width, point[1]), sep, fontsize=16)
                page.insert_text((point[0] + width + offset, point[1]), after, fontname="devanagari", fontsize=16)
        raw = pdf.tobytes()
    passed, reason = check_death_certificate(raw, "certificate.pdf", "Arjun Rao")
    assert passed, reason
    assert "PyMuPDF; 100% transliterated name match" in reason
    assert not check_death_certificate(raw, "certificate.pdf", "Rohan Rao")[0]


def _render_certificate_png(text):
    with pymupdf.open() as pdf:
        page = pdf.new_page(width=595, height=300)
        page.insert_htmlbox(
            (36, 25, 550, 275), "<p>" + text.replace("\n", "<br>") + "</p>",
            css="p{font-size:24pt;line-height:1.45}",
        )
        return page.get_pixmap(dpi=220).tobytes("png")


def test_real_bilingual_png_and_scanned_pdf_ocr():
    if not {"eng", "hin"} <= extractor._ocr_languages():
        pytest.skip("Tesseract eng and hin packs are required for OCR integration.")
    png = _render_certificate_png("Death Certificate\n" + HINDI_CERTIFICATE)
    pages, engine = extractor._extract_pages(png, "certificate.png")
    assert "Death Certificate" in pages[0]
    assert "अर्जुन राव" in pages[0]
    assert engine == "Tesseract OCR"
    assert check_death_certificate(png, "certificate.png", "Arjun Rao")[0]
    with pymupdf.open() as scanned:
        page = scanned.new_page(width=595, height=300)
        page.insert_image(page.rect, stream=png)
        passed, reason = check_death_certificate(scanned.tobytes(), "certificate.pdf", "Arjun Rao")
    assert passed, reason
    assert "PyMuPDF + Tesseract OCR" in reason


@pytest.mark.parametrize(("lang", "certificate"), [
    ("kan", "ಮರಣ ಪ್ರಮಾಣ ಪತ್ರ\nಮೃತರ ಹೆಸರು: ಅರ್ಜುನ್ ರಾವ್\nನೋಂದಣಿ ಸಂಖ್ಯೆ: 2026/4821\nಮರಣದ ದಿನಾಂಕ: 15/03/2026"),
    ("tam", "இறப்பு சான்றிதழ்\nஇறந்தவரின் பெயர்: அர்ஜுன் ராவ்\nபதிவு எண்: 2026/4821\nஇறந்த தேதி: 15/03/2026"),
    ("ben", "মৃত্যু শংসাপত্র\nমৃতের নাম: অর্জুন রাও\nনিবন্ধন নম্বর: 2026/4821\nমৃত্যুর তারিখ: 15/03/2026"),
])
def test_regional_ocr_uses_installed_pack(lang, certificate):
    if not {"eng", lang} <= extractor._ocr_languages():
        pytest.skip(f"Tesseract eng and {lang} packs are required for OCR integration.")
    passed, reason = check_death_certificate(_render_certificate_png(certificate), "certificate.png", "Arjun Rao")
    assert passed, reason
    assert "transliterated name match" in reason


def test_ocr_works_with_only_english_pack(monkeypatch):
    monkeypatch.setattr(extractor, "_ocr_languages", lambda: {"eng"})
    seen = []

    def read(image, *, lang, timeout):
        seen.append((lang, timeout))
        return "Bank Account Statement"

    monkeypatch.setattr(extractor.pytesseract, "image_to_string", read)
    with Image.new("L", (20, 20)) as image:
        assert extractor._ocr(image) == "Bank Account Statement"
    assert seen == [("eng", 12)]


def _upload(client, text, asset_ids="", document_type="AUTO"):
    return client.post(
        "/owner/documents", data={"document_type": document_type, "asset_ids": str(asset_ids)},
        files={"file": ("milestone-verification.txt", text.encode(), "text/plain")},
    )


def test_auto_upload_creates_candidate_and_confirm_persists_metadata(make_client, demo_accounts, pg_conn, mongo_db):
    client = make_client(demo_accounts["owner"])
    suffix = uuid4().hex[:8]
    text = (
        f"HDFC Bank Fixed Deposit Receipt\nDeposit No: {suffix}9837\n"
        "Branch Name: Jayanagar Branch\nIFSC: HDFC0000123\n"
        "Principal Amount: INR 12,50,000\nMatures On: 31/12/2028"
    )
    response = _upload(client, text)
    assert response.status_code == 200, response.text
    result = response.json()
    asset_id = None
    try:
        assert result["detected_document_type"] == "FD_RECEIPT"
        assert result["classification_confidence"] >= 0.65
        assert result["consistency_warnings"] == []
        candidate = mongo_db["extraction_candidates"].find_one({"extraction_id": result["extraction_id"]})
        assert candidate["detected_document_type"] == "FD_RECEIPT"
        assert candidate["classification_confidence"] == result["classification_confidence"]
        assert candidate["asset_type"] == "FIXED_DEPOSIT"
        pg = pg_conn.execute("SELECT document_type FROM document WHERE document_id = %s", (result["document_id"],))
        assert pg.fetchone() == ("FD_RECEIPT",)
        extracted = {field["field"]: field["value"] for field in candidate["extracted_fields"]}
        metadata = {field: extracted[field] for field in ("branch_name", "value_band", "maturity_date")}
        confirm_url = f"/owner/extractions/{result['extraction_id']}/confirm"
        payload = {
            "institution_id": 1, "raw_identifier": f"{suffix}9837", "asset_type": candidate["asset_type"],
            **metadata, "handoff_note": "  Contact the branch.  ",
        }
        for invalid in ({"maturity_date": "31/12/2028"}, {"value_band": "INVALID"}, {"branch_name": "x" * 161}):
            assert client.post(confirm_url, json={**payload, **invalid}).status_code == 422
        confirmed = client.post(confirm_url, json=payload)
        assert confirmed.status_code == 200, confirmed.text
        asset_id = confirmed.json()["asset_id"]
        stored = pg_conn.execute(
            "SELECT branch_name, value_band, maturity_date, handoff_note FROM asset WHERE asset_id = %s", (asset_id,),
        ).fetchone()
        assert stored == ("Jayanagar Branch (IFSC: HDFC0000123)", "BETWEEN_5L_15L", date(2028, 12, 31), "Contact the branch.")
        assert mongo_db["extraction_candidates"].find_one({"extraction_id": result["extraction_id"]}) is None
    finally:
        assert client.delete(f"/owner/documents/{result['document_id']}").status_code == 200
        if asset_id:
            pg_conn.execute("DELETE FROM asset WHERE asset_id = %s", (asset_id,))
            pg_conn.commit()


@pytest.mark.parametrize("mismatch", [True, False])
def test_auto_link_upload_warns_on_differences_and_marks_ready(make_client, demo_accounts, pg_conn, mismatch):
    client = make_client(demo_accounts["owner"])
    data = client.get("/owner/estate").json()
    nominee = next(person for person in data["people"] if person["display_name"] == "Meera Rao")
    asset = client.post("/owner/assets", json={
        "institution_id": 1, "asset_type": "BANK_ACCOUNT", "raw_identifier": f"VERIFY-{uuid4().hex}-4821",
    })
    assert asset.status_code == 200, asset.text
    asset_id = asset.json()["asset_id"]
    result = None
    try:
        nomination = client.post(f"/owner/assets/{asset_id}/nominations", json={
            "nominee_person_id": nominee["person_id"], "allocation_pct": 100,
        })
        assert nomination.status_code == 200, nomination.text
        assert pg_conn.execute(
            "SELECT documentation_status FROM asset WHERE asset_id = %s", (asset_id,),
        ).fetchone() == ("INCOMPLETE_DOCUMENTATION",)
        name = "Rohan Rao" if mismatch else "मीरा राव"
        institution = "Axis Bank" if mismatch else "HDFC Bank"
        identifier = "202607450000" if mismatch else "202607454821"
        response = _upload(client, f"{institution} Account Statement\nAccount No: {identifier}\nNominee: {name}", asset_id)
        assert response.status_code == 200, response.text
        result = response.json()
        warnings = result["consistency_warnings"]
        if mismatch:
            assert len(warnings) == 3
            assert {word for word in ("institution", "last four", "nominee") if any(word in w for w in warnings)} == {
                "institution", "last four", "nominee",
            }
        else:
            assert warnings == []
        assert result["detected_document_type"] == "BANK_STATEMENT"
        assert result["extraction_id"] is None
        assert pg_conn.execute(
            "SELECT documentation_status FROM asset WHERE asset_id = %s", (asset_id,),
        ).fetchone() == ("READY",)
        assert pg_conn.execute(
            "SELECT asset_id FROM document_asset WHERE document_id = %s", (result["document_id"],),
        ).fetchone() == (asset_id,)
    finally:
        if result:
            assert client.delete(f"/owner/documents/{result['document_id']}").status_code == 200
        assert client.delete(f"/owner/assets/{asset_id}").status_code == 200



def test_auto_rejects_release_certificate_and_unknown_documents(make_client, demo_accounts):
    client = make_client(demo_accounts["owner"])
    for text, expected in (
        (HINDI_CERTIFICATE, "asset release request"),
        ("Grocery receipt\nTea ₹200", "Could not detect"),
    ):
        response = _upload(client, text)
        assert response.status_code == 422, response.text
        assert expected in response.json()["detail"]
