import logging
import re
import threading

from legacyledger.nlp.document_patterns import DEATH_HEADING, DEATH_DATE_LABEL, REGISTRATION_LABEL, normalize_document_text
from legacyledger.rag.embeddings import embed_text, embed_texts


ASSET_TYPES_BY_DOCUMENT = {
    "BANK_STATEMENT": "BANK_ACCOUNT",
    "MUTUAL_FUND_CAS": "MUTUAL_FUND",
    "INSURANCE_POLICY": "INSURANCE",
    "FD_RECEIPT": "FIXED_DEPOSIT",
}
OWNER_DOCUMENT_TYPES = frozenset((*ASSET_TYPES_BY_DOCUMENT, "NOMINATION_FORM", "IDENTITY_PROOF"))

# Each pattern contributes at most once, even on a long statement.
_CUES = {
    "BANK_STATEMENT": (
        (5, r"\b(?:(?:bank|account)\s+statement|statement\s+of\s+account)\b|बैंक\s*(?:स्टेटमेंट|विवरण)|खाता\s*(?:विवरण|स्टेटमेंट)|ಬ್ಯಾಂಕ್\s*ಹೇಳಿಕೆ|வங்கி\s*அறிக்கை|బ్యాంకు\s*స్టేట్‌?మెంట్|ব্যাংক\s*স্টেটমেন্ট|બેંક\s*સ્ટેટમેન્ટ"),
        (2, r"\b(?:bank|SBI|ICICI|PNB)\b|बैंक"),
        (2, r"\b(?:account|a/c)\s*(?:no\b|number|id\b|#|:)|खाता\s*(?:संख्या|क्रमांक)"),
        (2, r"\b(?:closing balance|opening balance|debit.{0,20}credit|IFSC)\b|समापन\s*शेष"),
    ),
    "MUTUAL_FUND_CAS": (
        (5, r"\bconsolidated\s+account\s+statement\b|समेकित\s*खाता\s*विवरण"),
        (4, r"\bmutual\s+fund\b|म्यूचुअल\s*फंड|મ્યુચ્યુઅલ\s*ફંડ|மியூச்சுவல்\s*ஃபண்ட்"),
        (2, r"\bCAS\b"),
        (3, r"\b(?:folio|NAV|ISIN)\b|फोलियो"),
    ),
    "INSURANCE_POLICY": (
        (5, r"\b(?:insurance\s+policy|policy\s+schedule|life\s+assurance)\b|बीमा\s*(?:पॉलिसी|नीति)|வாழ்க்கைக்\s*காப்பீடு|જીવન\s*વીમા"),
        (2, r"\b(?:insurance|insurer|LIC)\b|बीमा"),
        (2, r"\b(?:sum assured|premium|policy\s*(?:no\b|number|id\b|#|:))|बीमित\s*राशि|पॉलिसी\s*संख्या"),
    ),
    "FD_RECEIPT": (
        (5, r"\b(?:fixed\s+deposit|term\s+deposit|FD\s+receipt)\b|सावधि\s*जमा|मुदत\s*ठेव|ನಿಶ್ಚಿತ\s*ಠೇವಣಿ|நிலையான\s*வைப்பு|స్థిర\s*డిపాజిట్|স্থায়ী\s*আমানত|મુદતી\s*થાપણ"),
        (2, r"\b(?:maturity date|deposit\s*(?:no\b|number|id\b|#)|interest rate)\b|परिपक्वता\s*तिथि"),
    ),
    "NOMINATION_FORM": (
        (5, r"\b(?:nomination\s+form|form\s+DA[- ]?1|form\s+of\s+nomination)\b|नामांकन\s*(?:फॉर्म|प्रपत्र|पत्र)|नामनिर्देशन\s*(?:पत्र|अर्ज)|નામાંકન\s*ફોર્મ"),
        (2, r"\b(?:nominee|appointee|nomination)\b|नामांकित\s*व्यक्ति|नामिनी"),
    ),
    "IDENTITY_PROOF": (
        (5, r"\b(?:aadhaar|aadhar|uidai|passport|driving licen[cs]e|voter\s*(?:id|card)|election commission|identity card|PAN card|permanent account number|income tax department)\b|आधार\s*(?:कार्ड|संख्या)|पहचान\s*पत्र|पासपोर्ट|મતદાર\s*ઓળખપત્ર"),
        (2, r"(?:^|\n)[ \t]*PAN\b"),
        (2, r"\b[A-Z]{5}\d{4}[A-Z]\b"),
    ),
    "DEATH_CERTIFICATE": (
        (9, DEATH_HEADING),
        (2, DEATH_DATE_LABEL),
        (1, REGISTRATION_LABEL),
    ),
}
_PROTOTYPES = {
    "BANK_STATEMENT": ("Bank account statement for a savings account. Statement period, transactions, IFSC, closing balance.", "बचत बैंक खाता विवरण। खाता संख्या, शाखा, लेनदेन, समापन शेष।"),
    "MUTUAL_FUND_CAS": ("Mutual fund consolidated account statement (CAS). Folio number, scheme, units, NAV and market value.", "म्यूचुअल फंड समेकित खाता विवरण। फोलियो संख्या, योजना, इकाइयाँ और बाजार मूल्य।"),
    "INSURANCE_POLICY": ("Life insurance policy schedule. Policy number, insurer, insured person, premium and sum assured.", "जीवन बीमा पॉलिसी। पॉलिसी संख्या, बीमित राशि, बीमाधारक और प्रीमियम।"),
    "FD_RECEIPT": ("Fixed deposit receipt from a bank. Term deposit number, principal, interest rate and maturity date.", "सावधि जमा रसीद। जमा संख्या, मूलधन, ब्याज दर और परिपक्वता तिथि।"),
    "NOMINATION_FORM": ("Nomination form to register a nominee for a financial account. Name of nominee, relationship, appointee and signature.", "नामांकन प्रपत्र। नामांकित व्यक्ति का नाम, संबंध, अभिभावक और हस्ताक्षर।"),
    "IDENTITY_PROOF": ("Government-issued identity proof such as Aadhaar card, PAN card, voter ID, passport or driving licence.", "भारत सरकार का पहचान पत्र। आधार कार्ड, पैन कार्ड, मतदाता पहचान पत्र या पासपोर्ट।"),
    "DEATH_CERTIFICATE": ("Municipal death certificate. Deceased name, certificate registration number and date of death.", "मृत्यु प्रमाण पत्र। मृतक का नाम, पंजीकरण संख्या और मृत्यु की तिथि।"),
}
_PATTERNS = {
    kind: tuple((weight, re.compile(pattern, re.IGNORECASE)) for weight, pattern in cues)
    for kind, cues in _CUES.items()
}
_prototype_vectors: list[list[float]] | None = None
_prototype_lock = threading.Lock()
_log = logging.getLogger(__name__)


def document_cues(text: str) -> dict[str, int]:
    text = normalize_document_text(text)
    return {
        kind: sum(weight for weight, pattern in cues if pattern.search(text))
        for kind, cues in _PATTERNS.items()
    }


def _similarities(text: str) -> dict[str, float]:
    global _prototype_vectors
    with _prototype_lock:
        if _prototype_vectors is None:
            _prototype_vectors = embed_texts([prototype for pair in _PROTOTYPES.values() for prototype in pair])
    vector = embed_text(text[:2400], mode="query")
    return {
        kind: max(sum(a * b for a, b in zip(vector, prototype)) for prototype in _prototype_vectors[2 * i:2 * i + 2])
        for i, kind in enumerate(_PROTOTYPES)
    }


def classify_document(text: str) -> dict:
    cues = document_cues(text)
    method = "domain_cues"
    similarities = {}
    if max(cues.values()) >= 2:
        try:
            similarities = _similarities(text)
            method = "domain_cues+prototype_similarity"
        except Exception:
            _log.warning("Document prototype similarity unavailable", exc_info=True)
    scores = {
        kind: round(min(0.99, weight / 10 + 0.16 * max(0.0, similarities.get(kind, 0.0))), 3)
        if weight >= 2 else 0.0
        for kind, weight in cues.items()
    }
    # A strong heading is mandatory for release certificates. Other classes
    # require either a heading or multiple domain signals for automatic routing.
    if cues["DEATH_CERTIFICATE"] >= 9:
        kind = "DEATH_CERTIFICATE"
    else:
        kind = max((kind for kind in scores if kind != "DEATH_CERTIFICATE"), key=scores.get)
        if cues[kind] < 4:
            return {"document_type": "UNKNOWN", "confidence": 0.15 if cues[kind] else 0.0,
                    "scores": scores, "method": method}
    return {"document_type": kind, "confidence": scores[kind], "scores": scores, "method": method}
