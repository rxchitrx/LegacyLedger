import re
import unicodedata
from datetime import date, datetime


DEATH_HEADING = (
    r"\b(?:death\s+certificate|certificate\s+of\s+death)\b|"
    r"मृत्यु\s*प्रमाण\s*पत्र|मृत्यू\s*दाखला|ಮರಣ\s*ಪ್ರಮಾಣ\s*ಪತ್ರ|"
    r"இறப்பு\s*சான்றிதழ்|మరణ\s*ధృవీకరణ\s*పత్రం|মৃত্যু\s*(?:শংসাপত্র|সনদ)|"
    r"મૃત્યુ\s*પ્રમાણ\s*પત્ર|മരണ\s*സർട്ടിഫിക്കറ്റ്|ਮੌਤ\s*ਸਰਟੀਫਿਕੇਟ"
)
DECEASED_LABEL = (
    r"deceased[ \t]+name|name[ \t]+of[ \t]+(?:the[ \t]+)?deceased(?:[ \t]+person)?|"
    r"मृतक\s*का\s*नाम|मृत\s*व्यक्ति\s*का\s*नाम|मृत(?:ाचे|\s*व्यक्तीचे)\s*नाव|"
    r"ಮೃತರ\s*ಹೆಸರು|ಮೃತಪಟ್ಟವರ\s*ಹೆಸರು|இறந்தவரின்\s*பெயர்|మృతుని\s*పేరు|"
    r"মৃতের\s*নাম|মৃত\s*ব্যক্তির\s*নাম|મૃતકનું\s*નામ|മരിച്ചയാളുടെ\s*പേര്|ਮ੍ਰਿਤਕ\s*ਦਾ\s*ਨਾਮ"
)
REGISTRATION_LABEL = (
    r"(?:certificate(?:\s+registration)?|registration)[ \t]*(?:no\.?|number|#)|"
    r"(?:पंजीकरण|प्रमाण\s*पत्र)\s*(?:संख्या|क्रमांक)|(?:नोंदणी|प्रमाणपत्र)\s*क्रमांक|"
    r"(?:ನೋ[ಂ೦0]ದಣಿ|ಪ್ರಮಾಣ\s*ಪತ್ರ)\s*ಸ[ಂ೦0]ಖ್ಯೆ|பதிவு\s*எண்|నమోదు\s*సంఖ్య|"
    r"নিবন্ধন\s*(?:নম্বর|সংখ্যা)|નોંધણી\s*(?:નંબર|ક્રમાંક)|രജിസ്ട്രേഷൻ\s*നമ്പർ|ਰਜਿਸਟ੍ਰੇਸ਼ਨ\s*ਨੰਬਰ"
)
DEATH_DATE_LABEL = (
    r"date[ \t]+of[ \t]+death|death[ \t]+date|मृत्यु\s*की\s*तिथि|मृत्यु\s*दिनांक|"
    r"मृत्यू(?:ची)?\s*(?:तारीख|दिनांक)|ಮರಣ(?:ದ)?\s*ದಿನಾ[ಂ೦0]ಕ|இறந்த\s*தேதி|"
    r"మరణ\s*తేదీ|মৃত্যুর\s*তারিখ|મૃત્યુની\s*તારીખ|മരണ\s*തീയതി|ਮੌਤ\s*ਦੀ\s*ਮਿਤੀ"
)
FIELD_SEPARATOR = r"[ \t]*[:：\-–]?[ \t]*"


_DUP_INDIC_MARK = re.compile(r"([\u0900-\u0d7f]{1,2})\1+")


def normalize_document_text(text: str) -> str:
    cleaned = unicodedata.normalize("NFC", text).replace("\u200c", "").replace("\u200d", "")
    # Some PDF engines (e.g. Chromium Skia) duplicate Indic combining/dependent mark sequences in text streams.
    return _DUP_INDIC_MARK.sub(
        lambda m: m[1] if all(unicodedata.category(ch) in ("Mn", "Mc") for ch in m[1]) else m[0],
        cleaned,
    )


def labeled_values(text: str, labels: str) -> list[str]:
    return re.findall(
        rf"^[ \t]*(?:{labels})(?!\w){FIELD_SEPARATOR}([^\r\n]+)", text, re.IGNORECASE | re.MULTILINE,
    )


def ascii_digits(value: str) -> str:
    return "".join(str(unicodedata.decimal(char)) if char.isdecimal() else char for char in value)


def parse_date(value: str) -> date | None:
    value = re.sub(r"\s+", " ", ascii_digits(value).strip())
    value = re.sub(r"(?<=\d)\s*([./-])\s*(?=\d)", r"\1", value)
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d %B %Y", "%d %b %Y", "%d-%b-%Y"):
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            continue
    return None


def valid_registration(value: str) -> bool:
    value = re.sub(r"(?<=[A-Z0-9])[ \t]*([/.\-])[ \t]*(?=[A-Z0-9])", r"\1", value.strip(), flags=re.I)
    match = re.match(r"[A-Z0-9][A-Z0-9/.\-]{2,}(?=\s|$)", value, re.I)
    return bool(match and any(char.isdecimal() for char in match[0]))
