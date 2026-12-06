import io
import os
import re

try:
    import fitz  # PyMuPDF
except ImportError:
    fitz = None

try:
    from PIL import Image
    import pytesseract

    if os.path.exists("/opt/homebrew/bin/tesseract"):
        pytesseract.pytesseract.tesseract_cmd = "/opt/homebrew/bin/tesseract"
except ImportError:
    Image = None
    pytesseract = None


def _ocr_image_bytes(img_bytes: bytes) -> str:
    if Image is None or pytesseract is None:
        return ""
    img = Image.open(io.BytesIO(img_bytes))
    return pytesseract.image_to_string(img).strip()


def extract_text_from_bytes(file_bytes: bytes, filename: str) -> tuple[str, str]:
    """
    Two-tier local-first text & OCR extraction (architecture-plan.md):
    1. Text PDF -> PyMuPDF embedded text
    2. Scanned PDF (no embedded text) -> PyMuPDF 200-DPI rasterize + Tesseract OCR
    3. Direct image (.png/.jpg/.jpeg) -> Pillow + Tesseract OCR
    4. Plain .txt fixture -> UTF-8 decode
    """
    lower = filename.lower()

    if lower.endswith(".pdf") and fitz is not None:
        try:
            doc = fitz.open(stream=file_bytes, filetype="pdf")
            embedded_text = "\n".join(page.get_text("text") for page in doc).strip()
            if embedded_text:
                doc.close()
                return embedded_text, "PyMuPDF (local-first)"

            # Scanned PDF fallback: rasterize each page and run Tesseract OCR
            ocr_pages = []
            for page in doc:
                pix = page.get_pixmap(dpi=200)
                page_text = _ocr_image_bytes(pix.tobytes("png"))
                if page_text:
                    ocr_pages.append(page_text)
            doc.close()
            if ocr_pages:
                return "\n".join(ocr_pages).strip(), "PyMuPDF + Tesseract OCR (scanned PDF)"
        except Exception:
            pass

    if lower.endswith((".png", ".jpg", ".jpeg", ".webp", ".tiff")):
        try:
            ocr_text = _ocr_image_bytes(file_bytes)
            if ocr_text:
                return ocr_text, "Tesseract OCR (image)"
        except Exception:
            pass

    if lower.endswith(".txt"):
        decoded = file_bytes.decode("utf-8", errors="ignore").strip()
        if decoded:
            return decoded, "UTF-8 text parser (local-first)"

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

    acc_match = re.search(
        r"(?:Account|Folio|Policy)\s*(?:No\.?|Number|#)?[:\s-]*([A-Z0-9-]{4,20})",
        text,
        re.IGNORECASE,
    )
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
        "raw_char_count": len(text),
        "extracted_fields": fields,
    }


def check_death_certificate(file_bytes: bytes, filename: str, expected_owner_name: str) -> tuple[bool, str]:
    """Basic death-certificate presence, readability (including OCR), and owner-name-match check (ADR 0032)."""
    if not file_bytes:
        return False, "Empty file uploaded"

    text, engine = extract_text_from_bytes(file_bytes, filename)
    if not text:
        return False, f"Certificate file is unreadable via {engine}"

    if expected_owner_name.lower() not in text.lower():
        return False, f"Owner name '{expected_owner_name}' not found in uploaded certificate ({engine})"

    return True, f"Certificate readable ({engine}) and owner name matched"
