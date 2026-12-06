import re

try:
    import fitz  # PyMuPDF
except ImportError:
    fitz = None


def extract_text_from_bytes(file_bytes: bytes, filename: str) -> tuple[str, str]:
    """
    Local-first text extraction (ADR 0001 / architecture-plan.md).
    Uses PyMuPDF for PDFs, plain UTF-8 decode for .txt fixtures, and graceful fallback otherwise.
    """
    lower = filename.lower()
    if lower.endswith(".pdf") and fitz is not None:
        try:
            doc = fitz.open(stream=file_bytes, filetype="pdf")
            text = "\n".join(page.get_text("text") for page in doc).strip()
            doc.close()
            if text:
                return text, "PyMuPDF (local-first)"
        except Exception:
            pass
    try:
        decoded = file_bytes.decode("utf-8", errors="ignore").strip()
        if decoded:
            return decoded, "UTF-8 text parser (local-first)"
    except Exception:
        pass
    return "", "local-extractor (no readable text)"


def extract_statement_candidates(file_bytes: bytes, filename: str) -> dict:
    """Extracts candidate institution, masked account/folio, and nominee fields for MongoDB review."""
    text, engine = extract_text_from_bytes(file_bytes, filename)
    fields = []

    inst_match = re.search(
        r"(HDFC Bank(?: Ltd\.)?|State Bank of India|SBI|ICICI Bank|Axis Bank|CAMS\s*/\s*HDFC Mutual Fund|LIC of India)",
        text,
        re.IGNORECASE,
    )
    if inst_match:
        fields.append({"field": "institution_name", "value": inst_match.group(1), "confidence": 0.96, "page": 1})

    acc_match = re.search(r"(?:Account|Folio|Policy)\s*(?:No\.?|Number|#)?[:\s-]*([A-Z0-9-]{4,20})", text, re.IGNORECASE)
    if acc_match:
        raw = acc_match.group(1)
        masked = f"XXXX-{raw[-4:]}" if len(raw) >= 4 else f"XXXX-{raw}"
        fields.append({"field": "account_mask", "value": masked, "confidence": 0.95, "page": 1})

    nom_match = re.search(r"Nominee\s*(?:Name)?[:\s-]+([A-Za-z ]{3,40})", text, re.IGNORECASE)
    if nom_match:
        fields.append({"field": "nominee_name", "value": nom_match.group(1).strip(), "confidence": 0.92, "page": 1})

    return {
        "engine": engine,
        "readable": bool(text),
        "extracted_fields": fields,
    }


def check_death_certificate(file_bytes: bytes, filename: str, expected_owner_name: str) -> tuple[bool, str]:
    """
    Basic death-certificate presence, readability, and owner-name-match check (ADR 0032).
    """
    if not file_bytes:
        return False, "Empty file uploaded"

    text, _ = extract_text_from_bytes(file_bytes, filename)
    if not text:
        return False, "Certificate file is unreadable (no extractable text)"

    if expected_owner_name.lower() not in text.lower():
        return False, f"Owner name '{expected_owner_name}' not found in uploaded certificate"

    return True, "Certificate readable and owner name matched"
