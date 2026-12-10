import re
import unicodedata

from indic_transliteration import sanscript
from rapidfuzz.distance import DamerauLevenshtein

from legacyledger.nlp.document_patterns import normalize_document_text


SCRIPT_BLOCKS = {
    "devanagari": (0x0900, 0x097F),
    "bengali": (0x0980, 0x09FF),
    "gurmukhi": (0x0A00, 0x0A7F),
    "gujarati": (0x0A80, 0x0AFF),
    "tamil": (0x0B80, 0x0BFF),
    "telugu": (0x0C00, 0x0C7F),
    "kannada": (0x0C80, 0x0CFF),
    "malayalam": (0x0D00, 0x0D7F),
}
_TITLES = re.compile(
    r"^(?:mr|mrs|ms|dr|shri|sri|smt|late|kumari|(?:s|w|d)\s*/\s*o|"
    r"श्रीमान|श्रीमती|स्वर्गीय|श्री|स्व\.|कु\.|திருமதி|திரு|ಶ್ರೀಮತಿ|ಶ್ರೀ|శ్రీ)"
    r"\.?[\s,:-]+", re.IGNORECASE,
)
_OCR_DIGITS = str.maketrans("0158", "oisb")
_MALAYALAM_CHILLUS = str.maketrans({
    "ൺ": "ണ്", "ൻ": "ന്", "ർ": "ര്", "ൽ": "ല്", "ൾ": "ള്", "ൿ": "ക്",
})


def transliterate_indic(value: str) -> str:
    value = value.translate(_MALAYALAM_CHILLUS)
    for scheme, (start, end) in SCRIPT_BLOCKS.items():
        value = re.sub(
            f"[{chr(start)}-{chr(end)}]+",
            lambda match: sanscript.transliterate(match[0], scheme, sanscript.IAST),
            value,
        )
    return value


def _strip_titles(value: str) -> str:
    while match := _TITLES.match(value):
        value = value[match.end():].lstrip()
    return value


def _roman_key(value: str) -> str:
    value = "".join(
        char for char in unicodedata.normalize("NFKD", value).casefold()
        if not unicodedata.combining(char)
    )
    value = value.replace("aa", "a").replace("ee", "i").replace("oo", "u")
    value = value.replace("ph", "f").replace("w", "v").replace("sh", "s")
    return {"nayar": "nair", "nayara": "nair"}.get(value, value)


def _name_tokens(value: str) -> tuple[list[set[str]], str | None, bool]:
    cleaned = _strip_titles(normalize_document_text(unicodedata.normalize("NFKC", value)).strip())
    parts = cleaned.split(",")
    if len(parts) == 2 and min(len(part.split()) for part in parts) == 1:
        cleaned = f"{_strip_titles(parts[1].strip())} {parts[0]}"
    elif len(parts) > 1:
        return [], None, True
    cleaned = re.sub(r"(?<=[A-Za-z])[0158](?=[A-Za-z]|\b)", lambda m: m[0].translate(_OCR_DIGITS), cleaned)
    if re.search(r"\b(?:and|or)\b|[&/\d]", cleaned, re.I):
        return [], None, True
    transliterated = transliterate_indic(cleaned)
    changed = transliterated != cleaned
    words = "".join(
        char if char.isalpha() or unicodedata.category(char).startswith("M") else " "
        for char in cleaned
    ).split()
    tokens = []
    for word in words:
        roman = transliterate_indic(word)
        key = _roman_key(roman)
        if not key:
            continue
        variants = {key}
        if roman != word:
            stem = roman
            if len(roman) > 3 and roman.endswith("a"):
                # IAST distinguishes a short inherent schwa from long ā.
                stem = roman[:-1]
                variants.add(_roman_key(stem))
            for schwa in re.finditer(r"(?<=[bcdfghjklmnpqrstvwxyz])a(?=[bcdfghjklmnpqrstvwxyz])", stem):
                variants.add(_roman_key(stem[:schwa.start()] + stem[schwa.end():]))
            if key in {"rav", "rava", "ravu"}:
                variants.add("rao")
        tokens.append(variants)
    return tokens, transliterated if changed else None, cleaned != value.strip()


def _token_score(left: set[str], right: set[str], *, middle: bool = False, fuzzy: bool = False) -> float:
    if left & right:
        return 1.0
    for a in left:
        for b in right:
            if middle and min(len(a), len(b)) == 1 and a[0] == b[0]:
                return 0.95
            # A transposed pair is a common OCR or typing error. Substituting
            # arbitrary letters can turn one family member's name into another.
            if fuzzy and min(len(a), len(b)) >= 5 and sorted(a) == sorted(b):
                if DamerauLevenshtein.distance(a, b) == 1:
                    return DamerauLevenshtein.normalized_similarity(a, b)
    return 0.0


def match_person_name(extracted_name: str, expected_name: str) -> dict:
    extracted, roman, cleaned = _name_tokens(extracted_name)
    expected, expected_roman, expected_cleaned = _name_tokens(expected_name)
    scores = []
    if len(extracted) == len(expected) == 1:
        scores = [_token_score(extracted[0], expected[0])]
    elif len(extracted) >= 2 and len(expected) >= 2:
        scores = [
            _token_score(extracted[0], expected[0], fuzzy=True),
            _token_score(extracted[-1], expected[-1], fuzzy=True),
        ]
        if len(extracted) > 2 and len(expected) > 2:
            if len(extracted) != len(expected):
                scores.append(0.0)
            else:
                scores.extend(
                    _token_score(a, b, middle=True)
                    for a, b in zip(extracted[1:-1], expected[1:-1])
                )
    matched = bool(scores and min(scores))
    score = round(sum(scores) / len(scores), 3) if matched else 0.0
    method = "transliterated" if roman or expected_roman else "exact"
    if method == "exact" and (cleaned or expected_cleaned or extracted_name.casefold() != expected_name.casefold()):
        method = "normalized" if score == 1 else "fuzzy"
    return {
        "matched": matched, "score": score, "method": method, "transliterated": roman,
        "explanation": "Required name tokens aligned." if matched else "Required name tokens did not align.",
    }
