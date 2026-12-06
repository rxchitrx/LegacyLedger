from datetime import date, timedelta

import pymupdf
import pytest

from legacyledger.extraction.extractor import (
    DocumentValidationError,
    check_death_certificate,
    extract_statement_candidates,
)


def pdf_with_text(*pages: str) -> bytes:
    with pymupdf.open() as pdf:
        for text in pages:
            pdf.new_page().insert_text((60, 60), text)
        return pdf.tobytes()


@pytest.mark.parametrize(
    "certificate",
    [
        "Account statement\nAccount Holder: Priya Nair",
        "Death Certificate\nApplicant: Priya Nair\nDeceased Name: Rohan Rao",
        "Death Certificate\nDeceased Name: Priya Nair\nDate of Death: 2000-01-01",
        "Death Certificate\nDeceased Name: Priya Nair\nCertificate No: DEMO-42\nDate of Death: 31/02/2000",
        f"Death Certificate\nDeceased Name: Priya Nair\nCertificate No: DEMO-42\n"
        f"Date of Death: {(date.today() + timedelta(days=1)).isoformat()}",
    ],
)
def test_incomplete_or_wrong_certificate_fails(certificate):
    passed, _ = check_death_certificate(pdf_with_text(certificate), "scan.pdf", "Priya Nair")
    assert not passed


def test_matches_deceased_field_in_certificate():
    certificate = pdf_with_text(
        "Certificate of Death\nName of the deceased:  PRIYA  NAIR\n"
        "Registration No: DEMO/42\nDate of Death: 01/01/2000"
    )
    passed, _ = check_death_certificate(certificate, "certificate.pdf", "Priya Nair")
    assert passed


def test_rejects_non_pdf_bytes_with_pdf_extension():
    with pytest.raises(DocumentValidationError, match="not a PDF"):
        extract_statement_candidates(b"This is only text.", "statement.pdf", "BANK_STATEMENT")


def test_statement_requires_the_selected_document_type():
    statement = pdf_with_text("HDFC Bank Account Statement\nAccount No: 0123456789")
    with pytest.raises(DocumentValidationError, match="selected type"):
        extract_statement_candidates(statement, "statement.pdf", "INSURANCE_POLICY")


def test_masked_statement_preview_uses_actual_page_number():
    statement = pdf_with_text("HDFC Bank Account Statement", "Account No: 0123456789")
    result = extract_statement_candidates(statement, "statement.pdf", "BANK_STATEMENT")
    assert result["asset_type"] == "BANK_ACCOUNT"
    assert {"field": "account_mask", "value": "XXXX-6789", "page": 2} in result["extracted_fields"]
