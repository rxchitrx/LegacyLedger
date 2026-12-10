import re
from decimal import Decimal

from legacyledger.nlp.document_patterns import FIELD_SEPARATOR, ascii_digits, labeled_values, normalize_document_text, parse_date


_INSTITUTIONS = {
    "HDFC Bank": ("एचडीएफसी बैंक",),
    "State Bank of India": ("SBI", "भारतीय स्टेट बैंक", "ಸ್ಟೇಟ್ ಬ್ಯಾಂಕ್ ಆಫ್ ಇಂಡಿಯಾ"),
    "ICICI Bank": ("ICICI", "आईसीआईसीआई बैंक"),
    "Axis Bank": ("Axis", "एक्सिस बैंक"),
    "Kotak Mahindra Bank": ("Kotak Bank", "Kotak", "कोटक महिंद्रा बैंक"),
    "Punjab National Bank": ("PNB", "पंजाब नेशनल बैंक"),
    "Bank of Baroda": ("बैंक ऑफ बड़ौदा",),
    "Canara Bank": ("केनरा बैंक",),
    "Union Bank of India": ("Union Bank", "यूनियन बैंक ऑफ इंडिया"),
    "IndusInd Bank": ("IndusInd",),
    "IDFC First Bank": ("IDFC FIRST",),
    "Yes Bank": (),
    "Federal Bank": (),
    "Indian Bank": (),
    "India Post": ("Post Office", "डाकघर", "भारतीय डाक"),
    "CAMS": ("Computer Age Management Services",),
    "KFintech": ("KFin Technologies", "Karvy Fintech"),
    "HDFC Mutual Fund": ("एचडीएफसी म्यूचुअल फंड",),
    "SBI Mutual Fund": ("SBI MF",),
    "ICICI Prudential Mutual Fund": ("ICICI Prudential MF",),
    "Nippon India Mutual Fund": ("Nippon India MF",),
    "Axis Mutual Fund": ("Axis MF",),
    "Mirae Asset": ("Mirae Asset Mutual Fund",),
    "PPFAS": ("Parag Parikh", "Parag Parikh Mutual Fund"),
    "CDSL": ("Central Depository Services",),
    "NSDL": ("National Securities Depository",),
    "Zerodha": (),
    "Groww": (),
    "Upstox": (),
    "Angel One": ("Angel Broking",),
    "LIC of India": ("LIC", "Life Insurance Corporation of India", "भारतीय जीवन बीमा निगम"),
    "HDFC Life": ("HDFC Life Insurance",),
    "SBI Life": ("SBI Life Insurance",),
    "ICICI Prudential Life": ("ICICI Prudential Life Insurance",),
    "Max Life": ("Max Life Insurance", "Axis Max Life Insurance", "Axis Max Life"),
    "Bajaj Allianz": ("Bajaj Allianz Life Insurance", "Bajaj Allianz General Insurance"),
    "Tata AIA": ("Tata AIA Life Insurance",),
    "EPFO": ("Employees' Provident Fund Organisation", "Employees Provident Fund Organisation"),
}
_ALIASES = {alias.casefold(): name for name, aliases in _INSTITUTIONS.items() for alias in (name, *aliases)}
_INSTITUTION_PATTERN = re.compile(
    r"(?<!\w)(?:" + "|".join(
        r"\s+".join(map(re.escape, alias.split())) for alias in sorted(_ALIASES, key=len, reverse=True)
    ) + r")(?!\w)", re.IGNORECASE,
)
_FALLBACK_INSTITUTION = re.compile(
    r"^(?:[ \t]*(?i:institution|bank name|insurer|fund house)[ \t]*:[ \t]*|[ \t]*)"
    r"((?:[A-Z][A-Za-z&'-]*[ \t]+){1,5}(?:Bank|Mutual Fund|Life Insurance))"
    r"(?=[ \t]*(?:$|[,;]|(?i:ltd\.?|limited|account statement|policy)))",
    re.MULTILINE,
)
_IDENTIFIER_LABEL = (
    r"(?:\bbank[ \t]+)?\b(?:account|a[ \t]*/[ \t]*c|folio|policy|(?:fixed[ \t]+)?deposit|FD(?:[ \t]+receipt)?|"
    r"receipt|(?:demat|PPF)[ \t]+account|demat|PPF|UAN|BO|DP|client)[ \t]*"
    r"(?:no\.?\b|number\b|id\b|#|(?=:))\.?|\bUAN\b(?=[ \t]*\d)|"
    r"(?:खाता|फोलियो|पॉलिसी|जमा)\s*(?:संख्या|क्रमांक|नंबर)|खाते\s*क्रमांक|"
    r"ಖಾತೆ\s*ಸಂಖ್ಯೆ|கணக்கு\s*எண்|ఖాతా\s*సంఖ్య|অ্যাকাউন্ট\s*নম্বর|ખાતા\s*નંબર"
)
_IDENTIFIER = re.compile(
    rf"(?:{_IDENTIFIER_LABEL}){FIELD_SEPARATOR}"
    r"((?:(?:X{2,}|[*•×]{2,})[ \t-]+){0,4}[A-Z0-9*•×-]{4,40}(?:/[A-Z0-9-]+)?)(?![A-Z0-9*•×/-])",
    re.IGNORECASE,
)
_BRANCH = r"branch[ \t]+(?:name|office)|branch|शाखा(?:\s*का\s*नाम)?|ಶಾಖೆ|கிளை|శాఖ|শাখা|શાખા"
_NAMED_BRANCH = re.compile(
    r"^[ \t]*((?:[A-Z][A-Za-z'-]*[ \t]+){1,5}Branch)(?=[ \t]*(?:$|\(|[,;]|IFSC\b))",
    re.MULTILINE,
)
_IFSC = re.compile(r"\b[A-Z]{4}0[A-Z0-9]{6}\b")
_AMOUNT_LABEL = (
    r"closing[ \t]+balance|principal[ \t]+amount|deposit[ \t]+amount|current[ \t]+value|"
    r"market[ \t]+value|sum[ \t]+assured|समापन\s*शेष|जमा\s*राशि|बीमित\s*राशि"
)
_CURRENCY = r"₹|\bRs\.?|\bINR\b"
_UNIT = r"(?:lakhs?|lacs?|crores?)\b|लाख|करोड़"
_NUMBER = (
    r"(?:\d{1,3}(?:,\d{2}){0,6},\d{3}|\d{1,3}(?:,\d{3}){1,5}|\d{1,18})"
    r"(?:\.\d{1,2})?(?![\d,]|\.\d)"
)
_AMOUNT = re.compile(
    rf"(?<![\d.,])(?:(?P<currency>{_CURRENCY})[ \t]*)?(?P<number>{_NUMBER})(?:[ \t]*(?P<unit>{_UNIT}))?",
    re.IGNORECASE,
)
_MATURITY = (
    r"maturity[ \t]+date|date[ \t]+of[ \t]+maturity|matures[ \t]+on|"
    r"परिपक्वता\s*(?:की\s*)?(?:तिथि|दिनांक)|முதிர்வு\s*தேதி"
)
_NAME_LABELS = {
    "nominee_name": (
        r"name[ \t]+of[ \t]+(?:the[ \t]+)?nominee|registered[ \t]+nominee(?:[ \t]+name)?|"
        r"nominee(?:[ \t]+name)?|नामांकित\s*व्यक्ति\s*का\s*नाम|नामिनी(?:\s*का\s*नाम)?"
    ),
    "appointee_name": (
        r"name[ \t]+of[ \t]+(?:the[ \t]+)?(?:appointee|guardian)|"
        r"(?:appointee|guardian)(?:[ \t]+name)?|अभिभावक(?:\s*का\s*नाम)?"
    ),
}
_RELATION = r"wife|husband|spouse|son|daughter|mother|father|sister|brother|friend|guardian|child|parent|nephew|niece|grandson|granddaughter"
_NAME_SUFFIX = re.compile(
    rf"[ \t]*(?:[;|]|(?<!\w)\d+(?:\.\d+)?[ \t]*%|"
    rf"[,(/–-][ \t]*(?:(?:{_RELATION})\b|\d)|"
    rf"\b(?:relation(?:ship)?|allocation|share)[ \t]*[:=]|[ \t]+(?:{_RELATION})[ \t]*$)",
    re.IGNORECASE,
)


def _institution_matches(text: str):
    for match in _INSTITUTION_PATTERN.finditer(text):
        yield _ALIASES[" ".join(match[0].casefold().split())]
    for match in _FALLBACK_INSTITUTION.finditer(text):
        if not _INSTITUTION_PATTERN.search(match[1]):
            yield " ".join(match[1].split())


def institution_key(value: str) -> str:
    cleaned = re.sub(r"\s+(?:ltd\.?|limited)\s*$", "", value.strip(), flags=re.IGNORECASE)
    cleaned = " ".join(cleaned.casefold().split())
    return _ALIASES.get(cleaned, cleaned).casefold()


_IDENTIFIERS_BY_DOCUMENT = {
    "BANK_STATEMENT": r"(?:bank[ \t]+)?(?:account|a[ \t]*/[ \t]*c)\b|खाता|खाते|ಖಾತೆ|கணக்கு|ఖాతా|অ্যাকাউন্ট|ખાતા",
    "MUTUAL_FUND_CAS": r"folio\b|फोलियो",
    "INSURANCE_POLICY": r"policy\b|पॉलिसी",
    "FD_RECEIPT": r"(?:fixed[ \t]+deposit|deposit|receipt|FD|account)\b|जमा|खाता",
}


def _account_masks(text: str, document_type: str | None):
    label = _IDENTIFIERS_BY_DOCUMENT.get(document_type)
    for match in _IDENTIFIER.finditer(text):
        if label and not re.match(label, match[0], re.I):
            continue
        identifier = re.sub(r"[\s/-]", "", match[1]).upper()
        last_four = identifier[-4:]
        if re.fullmatch(r"[A-Z0-9]{4}", last_four) and any(char.isdigit() for char in last_four):
            yield f"XXXX-{last_four}"


def _amounts(text: str):
    for match in _AMOUNT.finditer(text):
        if match["currency"] or match["unit"]:
            yield match
        elif re.search(rf"(?:{_AMOUNT_LABEL}){FIELD_SEPARATOR}$", text[max(0, match.start() - 70):match.start()], re.I):
            yield match


def _inr(match: re.Match) -> Decimal:
    value = Decimal(match["number"].replace(",", ""))
    unit = (match["unit"] or "").lower()
    if unit:
        value *= 10_000_000 if unit.startswith("crore") or unit == "करोड़" else 100_000
    return value


def extract_financial_entities(pages: str | list[str], *, document_type: str | None = None) -> dict:
    """Extract page-attributed financial fields and their first values."""
    pages = [pages] if isinstance(pages, str) else pages
    fields = []
    summary = {}
    seen = set()

    def add(field: str, value, confidence: float, page: int):
        if (field, value) not in seen:
            seen.add((field, value))
            summary.setdefault(field, value)
            fields.append({"field": field, "value": value, "confidence": confidence, "page": page})

    branch = ifsc = amount = None
    for page, original in enumerate(pages, start=1):
        text = ascii_digits(normalize_document_text(original))
        if document_type != "IDENTITY_PROOF":
            for mask in _account_masks(text, document_type):
                add("account_mask", mask, 0.98, page)
        for name in _institution_matches(text):
            add("institution_name", name, 0.96 if name in _INSTITUTIONS else 0.75, page)
        if not branch:
            names = labeled_values(text, _BRANCH) or _NAMED_BRANCH.findall(text)
            if names:
                value = re.split(r"[ \t]*(?:\(?\bIFSC\b|[|;])", names[0], maxsplit=1, flags=re.I)[0].strip()
                if value and len(value) <= 135:
                    branch = (value, page)
        if not ifsc and (code := _IFSC.search(text.upper())):
            ifsc = (code[0], page)
        for value in labeled_values(text, _MATURITY):
            if parsed := parse_date(value):
                add("maturity_date", parsed.isoformat(), 0.96, page)
        for field, labels in _NAME_LABELS.items():
            for value in labeled_values(text, labels):
                name = _NAME_SUFFIX.split(value, maxsplit=1)[0].strip(" :,-–(")
                if 1 < len(name) <= 100 and any(char.isalpha() for char in name) and not any(char.isdecimal() for char in name):
                    if name.casefold() not in {"nil", "none", "not registered", "not applicable", "na", "n/a"}:
                        add(field, name, 0.92, page)
        for match in _amounts(text):
            prefix = text[max(0, match.start() - 75):match.start()]
            labeled = bool(re.search(rf"(?:{_AMOUNT_LABEL}){FIELD_SEPARATOR}$", prefix, re.I))
            if amount is None or (labeled and not amount[0]):
                amount = (labeled, _inr(match), page)

    if branch or ifsc:
        if branch and ifsc and branch[1] == ifsc[1]:
            add("branch_name", f"{branch[0]} (IFSC: {ifsc[0]})", 0.96, branch[1])
        else:
            if branch:
                add("branch_name", branch[0], 0.92, branch[1])
            if ifsc:
                add("branch_name", f"IFSC: {ifsc[0]}", 0.97, ifsc[1])
    if amount:
        labeled, value, page = amount
        band = "UNDER_5L" if value < 500_000 else "OVER_15L" if value > 1_500_000 else "BETWEEN_5L_15L"
        confidence = 0.96 if labeled else 0.72
        add("detected_amount", float(value), confidence, page)
        add("value_band", band, confidence, page)
    return {"extracted_fields": fields, "summary": summary}
