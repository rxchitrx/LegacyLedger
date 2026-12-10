import io
import re
from datetime import date
from functools import lru_cache
from pathlib import Path

import pymupdf
import pytesseract
from PIL import Image, ImageOps, UnidentifiedImageError

from legacyledger.nlp.doc_classifier import (
    ASSET_TYPES_BY_DOCUMENT, OWNER_DOCUMENT_TYPES, classify_document, document_cues,
)
from legacyledger.nlp.document_patterns import (
    DEATH_DATE_LABEL, DEATH_HEADING, DECEASED_LABEL, REGISTRATION_LABEL,
    ascii_digits, labeled_values, normalize_document_text, parse_date, valid_registration,
)
from legacyledger.nlp.financial_ner import extract_financial_entities
from legacyledger.nlp.name_matcher import match_person_name


MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_PDF_PAGES = 20
MAX_IMAGE_PIXELS = 24_000_000
_IMAGE_FORMATS = {".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG"}
CERTIFICATE_EXTENSIONS = (".pdf", *_IMAGE_FORMATS)
_UPLOAD_EXTENSIONS = (*CERTIFICATE_EXTENSIONS, ".txt")


class DocumentValidationError(ValueError):
    pass


_REGIONAL_OCR = {
    "Devanagari": "mar", "Kannada": "kan", "Tamil": "tam", "Telugu": "tel",
    "Bengali": "ben", "Gujarati": "guj", "Malayalam": "mal", "Gurmukhi": "pan",
}
_OCR_ERRORS = (RuntimeError, pytesseract.TesseractError, pytesseract.TesseractNotFoundError)


@lru_cache(maxsize=1)
def _ocr_languages() -> frozenset[str]:
    try:
        return frozenset(pytesseract.get_languages(config=""))
    except _OCR_ERRORS:
        return frozenset({"eng"})


def _ocr_evidence(text: str) -> tuple[bool, int]:
    text = ascii_digits(normalize_document_text(text))
    if re.search(DEATH_HEADING, text, re.I):
        evidence = sum((
            bool(labeled_values(text, DECEASED_LABEL)),
            any(valid_registration(value) for value in labeled_values(text, REGISTRATION_LABEL)),
            any(parse_date(value) for value in labeled_values(text, DEATH_DATE_LABEL)),
        ))
        return evidence == 3, 10 + evidence
    cues = document_cues(text)
    kind = max(cues, key=cues.get)
    if cues[kind] >= 4 and kind in ASSET_TYPES_BY_DOCUMENT:
        fields = extract_financial_entities(text, document_type=kind)["summary"]
        return "account_mask" in fields, min(cues[kind], 9) + bool(fields)
    return cues[kind] >= 4, cues[kind]


def _ocr(image: Image.Image) -> str:
    installed = _ocr_languages()
    primary = [lang for lang in ("eng", "hin") if lang in installed] or ["eng"]
    regional = [lang for lang in _REGIONAL_OCR.values() if lang in installed]
    image = ImageOps.exif_transpose(image)
    try:
        text = pytesseract.image_to_string(
            image, lang="+".join(primary), timeout=7 if regional else 12,
        ).strip()
    except _OCR_ERRORS as exc:
        raise DocumentValidationError("OCR could not read the scan. Try a clear image or a text PDF.") from exc

    complete, evidence = _ocr_evidence(text)
    if not regional or complete:
        return text
    script = None
    if "osd" in installed:
        try:
            osd = pytesseract.image_to_osd(image, config="--dpi 200", timeout=1.5, output_type=pytesseract.Output.DICT)
            script = osd.get("script")
        except _OCR_ERRORS:
            pass
    language = _REGIONAL_OCR.get(script)
    fallback = [language, *primary] if language in regional else [*regional, *primary]
    try:
        alternative = pytesseract.image_to_string(
            image, lang="+".join(fallback), timeout=3.5,
        ).strip()
    except _OCR_ERRORS:
        return text
    return alternative if _ocr_evidence(alternative) > (complete, evidence) or not text else text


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
                dpi = min(220, int(72 * (MAX_IMAGE_PIXELS / (bounds.width * bounds.height)) ** 0.5))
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


_SUPPORTING_PATTERNS = {
    "NOMINATION_FORM": r"\b(?:nomination|nominee)\b|नामांकन|नामांकित",
    "IDENTITY_PROOF": r"\b(?:aadhaar|aadhar|passport|PAN|driving licen[cs]e|voter|election commission|identity card)\b|आधार|पहचान",
}


def extract_statement_candidates(file_bytes: bytes, filename: str, document_type: str) -> dict:
    pages, engine = _extract_pages(file_bytes, filename)
    text = normalize_document_text("\n".join(pages))
    if not re.search(r"[^\W\d_]{2,}", text):
        raise DocumentValidationError("No readable text found. Upload a sharper scan or a text PDF.")

    classification = classify_document(text)
    detected_type = classification["document_type"]
    if detected_type == "DEATH_CERTIFICATE":
        raise DocumentValidationError("Upload death certificates with an asset release request.")
    if document_type == "AUTO":
        if detected_type not in OWNER_DOCUMENT_TYPES:
            raise DocumentValidationError("Could not detect a supported document type. Choose the type or upload a clearer file.")
        document_type = detected_type
    elif document_type not in OWNER_DOCUMENT_TYPES:
        raise DocumentValidationError("Choose a supported document type.")
    elif detected_type != document_type and not (
        detected_type == "UNKNOWN"
        and document_type in _SUPPORTING_PATTERNS
        and re.search(_SUPPORTING_PATTERNS[document_type], text, re.I)
    ):
        raise DocumentValidationError("The file does not contain the expected text for the selected type.")

    entities = extract_financial_entities(pages, document_type=document_type)
    asset_type = ASSET_TYPES_BY_DOCUMENT.get(document_type)
    if asset_type and "account_mask" not in entities["summary"]:
        raise DocumentValidationError("The file needs a readable account, folio, policy, or deposit number matching the selected type.")

    fields = entities["extracted_fields"]
    for field in fields:
        if field["field"] == "account_mask":
            # Keep the existing statement preview contract for masked identifiers.
            field.pop("confidence")
    return {
        "engine": engine,
        "extracted_fields": fields,
        "asset_type": asset_type,
        "document_type": document_type,
        "detected_document_type": detected_type,
        "classification_confidence": classification["confidence"],
    }


def check_death_certificate(file_bytes: bytes, filename: str, expected_owner_name: str) -> tuple[bool, str]:
    """Check required certificate fields for the demo release flow."""
    if Path(filename).suffix.lower() not in CERTIFICATE_EXTENSIONS:
        return False, "Upload the certificate as a PDF, PNG, or JPEG."
    try:
        pages, engine = _extract_pages(file_bytes, filename)
    except DocumentValidationError as exc:
        return False, str(exc)
    text = ascii_digits(normalize_document_text("\n".join(pages)))
    if not re.search(DEATH_HEADING, text, re.IGNORECASE):
        return False, "Could not find a death certificate heading. Upload a clear copy of the certificate."

    names = [match_person_name(name.strip(), expected_owner_name) for name in labeled_values(text, DECEASED_LABEL)]
    if not names or any(not name["matched"] for name in names):
        return False, "The deceased-name field could not be matched to the asset owner."

    identifiers = labeled_values(text, REGISTRATION_LABEL)
    if not identifiers or not all(valid_registration(value) for value in identifiers):
        return False, "Could not read a certificate or registration number."

    dates = [parse_date(value) for value in labeled_values(text, DEATH_DATE_LABEL)]
    if not dates or any(value is None or value > date.today() for value in dates) or len(set(dates)) != 1:
        return False, "Could not read a valid date of death."

    name = min(names, key=lambda item: item["score"])
    return True, (
        f"Required certificate fields matched ({engine}; {name['score']:.0%} {name['method']} name match). "
        "Authenticity has not been verified."
    )
