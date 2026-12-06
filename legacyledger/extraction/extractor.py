import io
import re
import unicodedata
from datetime import date, datetime
from pathlib import Path

import pymupdf
import pytesseract
from PIL import Image, ImageOps, UnidentifiedImageError


MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PDF_PAGES = 20
MAX_IMAGE_PIXELS = 24_000_000
_IMAGE_FORMATS = {".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG"}
CERTIFICATE_EXTENSIONS = (".pdf", *_IMAGE_FORMATS)
_UPLOAD_EXTENSIONS = (*CERTIFICATE_EXTENSIONS, ".txt")


class DocumentValidationError(ValueError):
    pass


def _ocr(image: Image.Image) -> str:
    try:
        return pytesseract.image_to_string(ImageOps.exif_transpose(image), timeout=12).strip()
    except (RuntimeError, pytesseract.TesseractError, pytesseract.TesseractNotFoundError) as exc:
        raise DocumentValidationError("OCR could not read the scan. Try a clear image or a text PDF.") from exc


def _extract_pages(file_bytes: bytes, filename: str) -> tuple[list[str], str]:
    if not file_bytes or len(file_bytes) > MAX_UPLOAD_BYTES:
        raise DocumentValidationError("Upload a non-empty file of 10 MB or less.")
    extension = Path(filename).suffix.lower()
    if extension not in _UPLOAD_EXTENSIONS:
        raise DocumentValidationError("Upload a PDF, PNG, JPEG, or UTF-8 text file.")
    try:
        if extension == ".txt":
            text = file_bytes.decode("utf-8-sig")
            if any(ord(char) < 32 and char not in "\t\n\r" for char in text):
                raise DocumentValidationError("The text file contains binary data.")
            return [text], "UTF-8 text"

        if extension in _IMAGE_FORMATS:
            with Image.open(io.BytesIO(file_bytes)) as image:
                if image.format != _IMAGE_FORMATS[extension]:
                    raise DocumentValidationError("The image format does not match its extension.")
                if image.width * image.height > MAX_IMAGE_PIXELS:
                    raise DocumentValidationError("Upload an image of 24 megapixels or less.")
                return [_ocr(image)], "Tesseract OCR"

        if not file_bytes.startswith(b"%PDF-"):
            raise DocumentValidationError("The file is not a PDF.")
        with pymupdf.open(stream=file_bytes, filetype="pdf") as document:
            if document.needs_pass:
                raise DocumentValidationError("Upload a PDF without password protection.")
            if not 1 <= len(document) <= MAX_PDF_PAGES:
                raise DocumentValidationError("Upload a PDF with 1 to 20 pages.")
            pages = []
            used_ocr = False
            for page in document:
                embedded = page.get_text(sort=True).strip()
                # A scanned page can still have a selectable page number or header.
                has_text = len(re.findall(r"[^\W\d_]{2,}", embedded)) >= 12
                if has_text or (embedded and not page.get_image_info()):
                    pages.append(embedded)
                    continue
                bounds = page.rect
                dpi = min(200, int(72 * (MAX_IMAGE_PIXELS / (bounds.width * bounds.height)) ** 0.5))
                if dpi < 72:
                    raise DocumentValidationError("The PDF page is too large to scan.")
                raster = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
                with Image.frombytes("L", (raster.width, raster.height), raster.samples) as image:
                    pages.append(_ocr(image) or embedded)
                used_ocr = True
            return pages, "PyMuPDF + Tesseract OCR" if used_ocr else "PyMuPDF"
    except DocumentValidationError:
        raise
    except (UnicodeDecodeError, UnidentifiedImageError, Image.DecompressionBombError,
            pymupdf.FileDataError, OSError, ValueError) as exc:
        raise DocumentValidationError("The file is damaged or does not match its extension.") from exc


_STATEMENT_PATTERNS = {
    "BANK_STATEMENT": (r"account", r"\b(?:bank|account statement)\b"),
    "MUTUAL_FUND_CAS": (r"folio", r"\b(?:mutual fund|consolidated account statement|CAS)\b"),
    "INSURANCE_POLICY": (r"policy", r"\b(?:insurance|insurer|policy schedule|LIC)\b"),
    "FD_RECEIPT": (r"(?:deposit|receipt|account|FD)", r"\b(?:fixed deposit|term deposit|FD receipt)\b"),
}
_SUPPORTING_PATTERNS = {
    "NOMINATION_FORM": r"\b(?:nomination|nominee)\b",
    "IDENTITY_PROOF": r"\b(?:aadhaar|aadhar|passport|PAN|driving licen[cs]e|voter|election commission|identity card)\b",
}


def extract_statement_candidates(file_bytes: bytes, filename: str, document_type: str) -> dict:
    pages, engine = _extract_pages(file_bytes, filename)
    text = "\n".join(pages)
    if not re.search(r"[^\W\d_]{2,}", text):
        raise DocumentValidationError("No readable text found. Upload a sharper scan or a text PDF.")

    if document_type in _SUPPORTING_PATTERNS:
        if not re.search(_SUPPORTING_PATTERNS[document_type], text, re.IGNORECASE):
            raise DocumentValidationError("The file does not contain the expected text for this document type.")
        return {"engine": engine, "extracted_fields": []}

    label, marker = _STATEMENT_PATTERNS[document_type]
    identifier = re.compile(
        rf"\b{label}[ \t]*(?:no\.?|number|id|#)[ \t]*[:#-]?[ \t]*"
        r"([A-Z0-9*•-]{4,30}(?:/[A-Z0-9-]+)?)(?=$|[\s,;)\]])", re.IGNORECASE | re.MULTILINE,
    )
    fields = []
    seen = set()
    for page_no, page in enumerate(pages, start=1):
        for match in identifier.finditer(page):
            value = match[1].rstrip("-")
            if len(value) >= 4 and any(char.isdigit() for char in value) and value not in seen:
                seen.add(value)
                fields.append({"field": "account_mask", "value": f"XXXX-{value[-4:]}", "page": page_no})
    if not fields or not re.search(marker, text, re.IGNORECASE):
        raise DocumentValidationError("The file needs a readable account, folio, policy, or deposit number matching the selected type.")

    for field, pattern in (
        ("institution_name", r"\b(HDFC Bank(?: Ltd\.)?|State Bank of India|SBI|ICICI Bank|Axis Bank|CAMS\s*/\s*HDFC Mutual Fund|LIC of India)\b"),
        ("nominee_name", r"\bNominee(?:[ \t]+Name)?[ \t]*:[ \t]*([^\r\n]+)"),
    ):
        for page_no, page in enumerate(pages, start=1):
            match = re.search(pattern, page, re.IGNORECASE)
            if match:
                fields.append({"field": field, "value": match[1].strip(), "page": page_no})
                break
    asset_type = {
        "BANK_STATEMENT": "BANK_ACCOUNT", "MUTUAL_FUND_CAS": "MUTUAL_FUND",
        "INSURANCE_POLICY": "INSURANCE", "FD_RECEIPT": "FIXED_DEPOSIT",
    }[document_type]
    return {"engine": engine, "extracted_fields": fields, "asset_type": asset_type}


def _normalized_name(name: str) -> str:
    normalized = unicodedata.normalize("NFKC", name).casefold()
    normalized = re.sub(r"^(?:mr|mrs|ms|shri|smt|late)\.?\s+", "", normalized)
    return " ".join(re.findall(r"[^\W\d_]+", normalized))


def check_death_certificate(file_bytes: bytes, filename: str, expected_owner_name: str) -> tuple[bool, str]:
    """Check document fields for the demo release flow."""
    if Path(filename).suffix.lower() not in CERTIFICATE_EXTENSIONS:
        return False, "Upload the certificate as a PDF, PNG, or JPEG."
    try:
        pages, engine = _extract_pages(file_bytes, filename)
    except DocumentValidationError as exc:
        return False, str(exc)
    text = "\n".join(pages)
    if not re.search(r"\b(?:death\s+certificate|certificate\s+of\s+death)\b", text, re.IGNORECASE):
        return False, "Could not find a death certificate heading. Upload a clear copy of the certificate."

    names = re.findall(
        r"^[ \t]*(?:deceased[ \t]+name|name[ \t]+of[ \t]+(?:the[ \t]+)?deceased(?:[ \t]+person)?)[ \t]*[:\-]?[ \t]*([^\r\n]+)",
        text, re.IGNORECASE | re.MULTILINE,
    )
    if not names or {_normalized_name(name.strip()) for name in names} != {_normalized_name(expected_owner_name)}:
        return False, "The deceased-name field could not be matched to the estate owner."

    registration_id = re.search(
        r"\b(?:certificate|registration|certificate\s+registration)\s*(?:no\.?|number|#)[ \t]*[:\-]?[ \t]*([A-Z0-9][A-Z0-9/\-]{2,})",
        text, re.IGNORECASE,
    )
    if not registration_id or not any(char.isdigit() for char in registration_id[1]):
        return False, "Could not read a certificate or registration number."

    death_date = re.search(
        r"\b(?:date[ \t]+of[ \t]+death|death[ \t]+date)[ \t]*[:\-]?[ \t]*([^\r\n]+)",
        text, re.IGNORECASE,
    )
    if death_date:
        value = re.sub(r"\s+", " ", death_date[1].strip())
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d %B %Y", "%d %b %Y"):
            try:
                parsed_date = datetime.strptime(value, fmt).date()
            except ValueError:
                continue
            if parsed_date <= date.today():
                return True, f"Required certificate fields matched ({engine}). Authenticity has not been verified."
            break
    return False, "Could not read a valid date of death."
