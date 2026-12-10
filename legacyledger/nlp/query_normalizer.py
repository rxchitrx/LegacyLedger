import re
import unicodedata

_SCRIPT_LANGUAGES = {
    "devanagari": "hindi",
    "tamil": "tamil",
    "telugu": "telugu",
    "kannada": "kannada",
    "malayalam": "malayalam",
    "bengali": "bengali",
    "gujarati": "gujarati",
    "gurmukhi": "punjabi",
    "latin": "english",
}
_MARATHI = re.compile(r"\b(?:बँक|खात्यात|असल्यास|नसेल|कसा|करावा|करायचा|माझ्या|म्हणून)\b")
_ASCII_WORD = re.compile(r"\b[a-z0-9]+\b")
_HINDI_MARKERS = set(
    "adalat agar aur baccha bacha bina chahiye chota dena deri din hai hain jama ka "
    "kaise kar karna karne karo ke khaata khata ki kitna kitne ko kya lagega lagta "
    "lagte liye mein mera mere meri mila milta mrityu nahi nahin nhi nabalik paisa "
    "paise papa patra raha rahi samay se shikayat uttaradhikari varis vasiyat wala bima beema ya".split()
)
_HINGLISH_SIGNALS = _HINDI_MARKERS - {"aur", "din", "ka", "ke", "ki", "ko", "papa", "se", "ya"}
_HINDI_FINANCIAL_TERMS = set(
    "adalat beema bima khaata khata mrityu nabalig nabalik shikayat uttaradhikari varis vasiyat".split()
)
_FINANCIAL_TERMS = set(
    "account asset assets bank claim claims court deposit document documents fund guardian "
    "insurance lic mutual nomination nominee papers policy".split()
)
_FILLER = set(
    "a an the how what when where who why which is are can do does i my we me our to for of in "
    "on about if and or with please need needed require required should would will after upon "
    "happens tell documents document claim claims process steps procedure work get take".split()
)

# Specific phrases precede individual words to avoid redundant hints.
_HINTS = (
    (r"mrityu pramaa?n patra|death ka certificate", "death certificate"),
    (r"(?:nominee|nomination) (?:nahi|nahin|nhi)|bina (?:nominee|nomination)", "no nominee"),
    (r"court (?:ka )?papers?|adalat", "court order"),
    (r"varis|waris|uttaradhikari", "legal heir"),
    (r"vasiyat|wasiyat", "will probate"),
    (r"nabalig|nabalik|chot[ae] (?:bacch[ae]|bachch[ae]|bach[ae])", "minor nominee guardian"),
    (r"kitne din|kitna samay|kitna time|deri", "settlement timeline deadline"),
    (r"mana kar rah[aei]|mana kiya", "refused disputed claim"),
    (r"shikayat", "complaint escalation"),
    (r"bima|beema", "insurance"),
    (r"khata|khaata", "account"),
    (r"paisa|paise", "funds"),
    (r"jama", "deposit"),
)
_HINT_PATTERNS = tuple((re.compile(rf"\b(?:{pattern})\b"), hint) for pattern, hint in _HINTS)


def detect_query_language(text: str) -> dict:
    scripts = {
        unicodedata.name(char, "").split(" ", 1)[0].lower()
        for char in text
        if char.isalpha()
    }
    script = next(iter(scripts), "unknown") if len(scripts) <= 1 else "mixed"
    if script not in _SCRIPT_LANGUAGES and script != "mixed":
        script = "unknown"

    words = set(_ASCII_WORD.findall(text.lower()))
    is_hinglish = scripts == {"latin"} and (
        bool(words & _HINDI_FINANCIAL_TERMS)
        or bool(words & _HINGLISH_SIGNALS and words & _FINANCIAL_TERMS)
        or len(words & _HINGLISH_SIGNALS) >= 2
    )
    indic_scripts = scripts & (_SCRIPT_LANGUAGES.keys() - {"latin"})
    language_script = next(iter(indic_scripts)) if len(indic_scripts) == 1 else script
    language = _SCRIPT_LANGUAGES.get(language_script, language_script)
    if language_script == "devanagari" and _MARATHI.search(text):
        language = "marathi"
    if is_hinglish:
        language = "hinglish"
    return {
        "script": script,
        "language": language,
        "is_hinglish": is_hinglish,
        "is_non_english": is_hinglish or bool(scripts - {"latin"}),
    }


def prepare_retrieval_query(question: str) -> dict:
    language_info = detect_query_language(question)
    lowered = question.lower()
    filler = _FILLER
    hints = []
    if language_info["is_hinglish"]:
        filler = _FILLER | _HINDI_MARKERS
        for pattern, hint in _HINT_PATTERNS:
            lowered, count = pattern.subn(" ", lowered)
            if count:
                hints.append(hint)

    terms = [word for word in _ASCII_WORD.findall(lowered) if len(word) > 1 and word not in filler]
    terms.extend(word for hint in hints for word in hint.split() if word not in _FILLER)
    if re.search(r"\bhow (?:long|many days)\b", lowered):
        terms.extend(("timeline", "deadline"))
        if re.search(r"\b(?:bank|claim|deposit)\b", lowered):
            terms.extend(("settlement", "claim", "delay"))

    return {
        "semantic_query": f"{question.rstrip()}\n{' '.join(hints)}" if hints else question,
        "fts_terms": list(dict.fromkeys(terms)),
        "language_info": language_info,
    }
