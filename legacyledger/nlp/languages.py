"""Reply language contracts and deterministic guidance copy."""

import re
import unicodedata
from dataclasses import dataclass
from typing import Literal, get_args

WorkflowLanguage = Literal[
    "english", "hindi", "hinglish", "marathi", "tamil", "telugu", "kannada", "bengali", "gujarati"
]
ResponseLanguage = Literal["auto", WorkflowLanguage]
SUPPORTED_LANGUAGES = get_args(WorkflowLanguage)


def resolve_response_language(requested: str, detected: str) -> str:
    language = detected if requested == "auto" else requested
    return language if language in SUPPORTED_LANGUAGES else "english"


@dataclass(frozen=True)
class LanguageCopy:
    display: str
    instruction: str
    excerpt: str
    headings: tuple[str, str, str, str]
    next_if_ready: str
    next_if_submitted: str
    next_if_paused: str
    next_if_closed: str
    no_pending: str
    waived: str
    handoff: str
    minor: str
    threshold: str
    no_notes: str
    sources: str
    # Stage labels follow WORKFLOW_STAGE_ORDER.
    stages: tuple[str, str, str, str, str, str, str]
    disclaimer: str
    asset_types: dict[str, str]
    claim_routes: dict[str, str]
    value_bands: dict[str, str]
    checklist: dict[str, str]
    original_checklist: str
    original_handoff: str


WORKFLOW_STAGE_ORDER = (
    "PENDING", "IN_PROGRESS", "SUBMITTED_TO_INSTITUTION", "DISPUTED", "SETTLED", "WITHDRAWN", "LAPSED"
)

NATIVE_SCRIPTS = {
    "hindi": ("Hindi", "Devanagari", 0x0900),
    "marathi": ("Marathi", "Devanagari", 0x0900),
    "tamil": ("Tamil", "Tamil", 0x0B80),
    "telugu": ("Telugu", "Telugu", 0x0C00),
    "kannada": ("Kannada", "Kannada", 0x0C80),
    "bengali": ("Bengali", "Bengali", 0x0980),
    "gujarati": ("Gujarati", "Gujarati", 0x0A80),
}
_OFFICIAL_LATIN = frozenset(
    "RBI SEBI AMFI IRDAI EPFO LIC CDSL NSDL CAMS HDFC SBI ICICI AXIS KOTAK PNB PAN KYC IFSC "
    "PPF EPF FD CAS QTP TRF CML NOC URL PDF AMC EDLI Bank Ltd India Form Annex Account LegacyLedger".split()
)
_ENGLISH_LEAKS = frozenset(
    "claim route stage progress pending items checklist handoff note waived waiver certified copy submission "
    "channel threshold verify quote document documents nominee appointee guardian account statement deadline "
    "owner recording recorded".split()
)
_URL = re.compile(r"https?://[^\s<)>\]]+", re.IGNORECASE)
_FORM_CODE = re.compile(
    r"\((?:(?:AMFI|EPFO|LIC|RBI|SEBI|IRDAI)\s+)?(?:Form|Annex(?:ure)?)\s*[-–]?\s*"
    r"(?:\d{1,4}[A-Z]{0,3}|[IVXLCDM]{1,5})(?:[-–][A-Z0-9]{1,4})?\)"
)
_INSTITUTION = re.compile(
    r"\b(?:Axis Bank|Kotak Mahindra Bank|State Bank of India|Punjab National Bank|Bank of Baroda|"
    r"India Post|Central Depository Services|National Securities Depository)\b"
)


def _native_instruction(language: str) -> str:
    name, script, _ = NATIVE_SCRIPTS[language]
    return (
        f"Reply in {name} using the {script} script. Write 100% of the prose, headings, bullets, stage names, "
        f"claim routes, checklist steps and owner handoff notes in fluent {name}. "
        f"Use ONLY the {script} script for prose. Do NOT drift into a different regional script "
        f"or write in another language, even one that shares the {script} script. "
        "Translate every ordinary English word, including claim, route, stage, in progress, pending, items, "
        "checklist, handoff, note, waived, waiver, certified copy, submission channel, threshold, verify, "
        "quote, document, documents, nominee, appointee, guardian, account, statement and deadline. "
        "The only exceptions are proper bank or institution names (HDFC Bank, CAMS), official regulator or ID "
        "acronyms (RBI, SEBI, AMFI, IRDAI, EPFO, LIC, PAN, KYC, IFSC), digits, dates, and brief official form "
        "codes in parentheses where needed (AMFI Form-3), (Form 11), (Annex I-A). "
        "Translate the names of statutory documents too. Translate English reference excerpts instead of quoting them."
    )


def native_script_quality(text: str, language: str) -> tuple[int, int, int, int]:
    """Return wrong-script characters, Latin words, common leaks, and counted words."""
    _, _, script_start = NATIVE_SCRIPTS[language]
    text = _INSTITUTION.sub(" ", _FORM_CODE.sub(" ", _URL.sub(" ", text)))
    wrong_script = sum(
        0x0900 <= ord(char) < 0x0E00
        and not script_start <= ord(char) < script_start + 0x80
        and unicodedata.category(char)[0] in "LM"
        for char in text
    )
    # Keep combining marks with their letters so a native word is counted once.
    words = "".join(
        char if unicodedata.category(char)[0] in "LM" else " "
        for char in text
    ).split()
    words = [word for word in words if word not in _OFFICIAL_LATIN]
    latin = [word for word in words if any("LATIN" in unicodedata.name(char, "") for char in word)]
    return wrong_script, len(latin), sum(word.lower() in _ENGLISH_LEAKS for word in latin), len(words)


def needs_native_script_rewrite(text: str, language: str) -> bool:
    if language not in NATIVE_SCRIPTS:
        return False
    wrong_script, latin, common, words = native_script_quality(text, language)
    return bool(wrong_script or common >= 4 or (words and latin / words > 0.12))


LANGUAGES = {
    "english": LanguageCopy(
        "English", "Reply in plain English.",
        "The official circular excerpt below is in English.",
        ("Your claim and current stage", "What to do next", "Documents and checklist", "Handoff and special considerations"),
        "Take the completed claim packet to {institution} and confirm how to submit it.",
        "Follow up with {institution} using your submission receipt or reference number.",
        "Contact {institution} to resolve the issue before proceeding.",
        "Keep your claim records and contact {institution} if you need clarification.",
        "There are no pending required checklist items.",
        "Waived checklist items", "Owner’s handoff note",
        "A nominee is a minor. Ask {institution} which guardian or appointee documents it accepts.",
        "Ask {institution} which documents apply to your recorded value band ({band}) and claim route.",
        "There are no handoff notes or special considerations recorded.",
        "Official circulars",
        ("Pending", "In progress", "Submitted to institution", "Paused due to a dispute", "Settled", "Withdrawn", "Lapsed"),
        disclaimer='Advisory explanation only. Your claim checklist and rules remain unchanged.',
        asset_types={
            'BANK_ACCOUNT': 'Bank account',
            'FIXED_DEPOSIT': 'Fixed deposit',
            'MUTUAL_FUND': 'Mutual fund',
            'DEMAT_EQUITY': 'Demat account and shares',
            'INSURANCE': 'Life insurance',
            'PPF_EPF': 'PPF or EPF',
        },
        claim_routes={
            'NOMINEE': 'Registered nominee',
            'LEGAL_HEIR': 'Legal heir',
            'JOINT_HOLDER': 'Surviving joint holder',
        },
        value_bands={
            'UNDER_5L': 'under ₹5 lakh',
            'BETWEEN_5L_15L': '₹5–15 lakh',
            'OVER_15L': 'over ₹15 lakh',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'Request the bank’s deceased-depositor claim form',
            'Confirm the term deposit payout or early withdrawal route': 'Confirm the term deposit payout or early withdrawal route',
            'Get the current unit transmission form from the AMC or transfer agent': 'Get the current unit transmission form from the AMC or transfer agent',
            'Request transmission instructions from the depository participant': 'Request transmission instructions from the depository participant',
            'Notify the insurer using the policy number and request its death claim form': 'Notify the insurer using the policy number and request its death claim form',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'Identify whether the account is PPF or EPF before choosing a claim form',
            'Confirm your recorded nomination and identity documents': 'Confirm your recorded nomination and identity documents',
            'Confirm the estate or heirship documents the institution needs': 'Confirm the succession or heirship documents the institution needs',
            'Confirm your joint holding and survivorship instructions': 'Confirm your joint holding and survivorship instructions',
            'Prepare the death certificate and claimant identification': 'Prepare the death certificate and claimant identification',
            'If this is EPF, use the EPFO death claim forms': 'If this is EPF, use the EPFO death claim forms',
            'Succession certificate or probate (waived for registered nominee)': 'Succession certificate or probate (waived for registered nominee)',
        },
        original_checklist='See the saved claim checklist for this item.',
        original_handoff='Read the original instructions in the claim details.',
    ),
    "hindi": LanguageCopy(
        "हिंदी (Hindi)", _native_instruction('hindi'),
        "आधिकारिक परिपत्र का अंग्रेज़ी अंश नीचे दिया गया है।",
        ("आपका दावा और उसकी वर्तमान स्थिति", "अब क्या करें", "दस्तावेज़ और जाँच सूची", "मालिक के निर्देश और विशेष बातें"),
        "दावे के दस्तावेज़ {institution} ले जाएँ और उन्हें जमा करने का तरीका पूछें।",
        "जमा करने की रसीद या संदर्भ संख्या के साथ {institution} से स्थिति पूछें।",
        "आगे बढ़ने से पहले समस्या सुलझाने के लिए {institution} से संपर्क करें।",
        "दावे के रिकॉर्ड सँभालकर रखें। कोई सवाल हो तो {institution} से पूछें।",
        "जाँच सूची में कोई अनिवार्य काम बाकी नहीं है।",
        "छूट वाले मद", "मालिक के निर्देश",
        "एक नामित व्यक्ति नाबालिग है। {institution} से पूछें कि अभिभावक या नियुक्त व्यक्ति के कौन से दस्तावेज़ स्वीकार किए जाते हैं।",
        "{institution} से पूछें कि दर्ज राशि सीमा ({band}) और दावा श्रेणी के लिए कौन से दस्तावेज़ चाहिए।",
        "कोई निर्देश या विशेष बात दर्ज नहीं है।", "आधिकारिक परिपत्र",
        ("शुरू होना बाकी है", "प्रक्रिया में", "संस्था में जमा", "विवाद के कारण रुका", "निपट गया", "वापस लिया गया", "अवधि समाप्त"),
        disclaimer='यह जानकारी केवल मार्गदर्शन के लिए है। आपके दावे की जाँच सूची और नियम यथावत हैं।',
        asset_types={
            'BANK_ACCOUNT': 'बैंक खाता',
            'FIXED_DEPOSIT': 'सावधि जमा',
            'MUTUAL_FUND': 'म्यूचुअल फंड',
            'DEMAT_EQUITY': 'डीमैट खाता और शेयर',
            'INSURANCE': 'जीवन बीमा',
            'PPF_EPF': 'सार्वजनिक या कर्मचारी भविष्य निधि',
        },
        claim_routes={
            'NOMINEE': 'पंजीकृत नामित व्यक्ति',
            'LEGAL_HEIR': 'कानूनी वारिस',
            'JOINT_HOLDER': 'जीवित संयुक्त खाताधारक',
        },
        value_bands={
            'UNDER_5L': '₹5 लाख से कम',
            'BETWEEN_5L_15L': '₹5 से ₹15 लाख',
            'OVER_15L': '₹15 लाख से अधिक',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'बैंक से मृत जमाकर्ता की राशि के दावे का प्रपत्र माँगें',
            'Confirm the term deposit payout or early withdrawal route': 'पूछें कि सावधि जमा का भुगतान या समय से पहले निकासी कैसे होगी',
            'Get the current unit transmission form from the AMC or transfer agent': 'निधि प्रबंधन कंपनी या अंतरण प्रतिनिधि से इकाइयों के अंतरण का नवीनतम प्रपत्र लें',
            'Request transmission instructions from the depository participant': 'निक्षेपागार सहभागी से प्रतिभूतियों के अंतरण के निर्देश लें',
            'Notify the insurer using the policy number and request its death claim form': 'पॉलिसी संख्या देकर बीमा कंपनी को सूचित करें और मृत्यु दावे का प्रपत्र माँगें',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'प्रपत्र चुनने से पहले पता करें कि खाता सार्वजनिक भविष्य निधि का है या कर्मचारी भविष्य निधि का',
            'Confirm your recorded nomination and identity documents': 'दर्ज नामांकन और पहचान के लिए आवश्यक दस्तावेज़ों की पुष्टि करें',
            'Confirm the estate or heirship documents the institution needs': 'संस्था से पूछें कि उत्तराधिकार या वारिस होने के कौन से दस्तावेज़ चाहिए',
            'Confirm your joint holding and survivorship instructions': 'संयुक्त धारिता और जीवित खाताधारक के लिए दिए गए निर्देशों की पुष्टि करें',
            'Prepare the death certificate and claimant identification': 'मृत्यु प्रमाणपत्र और दावेदार के पहचान संबंधी दस्तावेज़ तैयार रखें',
            'If this is EPF, use the EPFO death claim forms': 'कर्मचारी भविष्य निधि के लिए EPFO के मृत्यु दावा प्रपत्र इस्तेमाल करें',
            'Succession certificate or probate (waived for registered nominee)': 'उत्तराधिकार प्रमाणपत्र या वसीयत की अदालती पुष्टि (पंजीकृत नामित व्यक्ति को छूट)',
        },
        original_checklist='इस मद का विवरण दावे की मूल जाँच सूची में देखें।',
        original_handoff='मालिक के मूल निर्देश दावे के विवरण में पढ़ें।',
    ),
    "hinglish": LanguageCopy(
        "Hinglish", "Reply in natural, conversational Romanized Hinglish using the Latin script.",
        "Official circular ka English excerpt neeche hai.",
        ("Aapka claim aur abhi ka stage", "Ab kya karein", "Documents aur checklist", "Owner ki hidayat aur khaas baatein"),
        "Taiyaar claim packet {institution} le jaayen aur poochhein ki use kaise submit karein.",
        "Submission receipt ya reference number lekar {institution} se status poochhein.",
        "Aage badhne se pehle issue solve karne ke liye {institution} se baat karein.",
        "Claim ke records sambhaal kar rakhein. Koi sawaal ho to {institution} se poochhein.",
        "Checklist mein koi zaroori kaam baaki nahi hai.",
        "Checklist ke items jin par chhoot mili hai", "Owner ki hidayat",
        "Ek nominee minor hai. {institution} se poochhein ki guardian ya appointee ke kaun se documents chahiye.",
        "Apne recorded value band ({band}) aur claim route ke liye {institution} se documents confirm karein.",
        "Owner ki koi hidayat ya khaas baat record mein nahi hai.", "Official circulars",
        ("Shuru hona baaki hai", "Claim chal raha hai", "Institution mein submit ho gaya", "Dispute ki wajah se ruka hai", "Settle ho gaya", "Waapas liya gaya", "Samay seema khatam"),
        disclaimer='Yeh sirf samjhane ke liye hai. Aapke claim ki checklist aur niyam waise hi rahenge.',
        asset_types={
            'BANK_ACCOUNT': 'Bank khata',
            'FIXED_DEPOSIT': 'Fixed deposit',
            'MUTUAL_FUND': 'Mutual fund',
            'DEMAT_EQUITY': 'Demat khata aur shares',
            'INSURANCE': 'Jeevan beema',
            'PPF_EPF': 'PPF ya EPF',
        },
        claim_routes={
            'NOMINEE': 'Darj nominee',
            'LEGAL_HEIR': 'Kanooni waris',
            'JOINT_HOLDER': 'Jeevit joint holder',
        },
        value_bands={
            'UNDER_5L': '₹5 lakh se kam',
            'BETWEEN_5L_15L': '₹5–15 lakh',
            'OVER_15L': '₹15 lakh se zyada',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'Bank se deceased depositor ka claim form maangein',
            'Confirm the term deposit payout or early withdrawal route': 'Poochhein ki fixed deposit ka paisa kab aur kaise milega, ya waqt se pehle kaise nikaalein',
            'Get the current unit transmission form from the AMC or transfer agent': 'Fund company ya transfer agent se unit transfer ka naya form lein',
            'Request transmission instructions from the depository participant': 'Depository participant se shares transfer karne ki hidayat maangein',
            'Notify the insurer using the policy number and request its death claim form': 'Policy number dekar beema company ko batayein aur death claim form maangein',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'Form chunne se pehle dekhein ki khata PPF hai ya EPF',
            'Confirm your recorded nomination and identity documents': 'Darj nomination aur zaroori pehchaan ke kagaz confirm karein',
            'Confirm the estate or heirship documents the institution needs': 'Poochhein ki waris hone ya succession ke kaun se kagaz chahiye',
            'Confirm your joint holding and survivorship instructions': 'Joint holding aur jeevit khatadharak ke liye hidayat confirm karein',
            'Prepare the death certificate and claimant identification': 'Death certificate aur claimant ki pehchaan ke kagaz taiyaar rakhein',
            'If this is EPF, use the EPFO death claim forms': 'Agar yeh EPF hai to EPFO ke death claim form istemaal karein',
            'Succession certificate or probate (waived for registered nominee)': 'Succession certificate ya probate (darj nominee ke liye chhoot)',
        },
        original_checklist='Is kaam ke liye claim ki asli checklist dekhein.',
        original_handoff='Claim ki details mein malik ki asli hidayat padhein.',
    ),
    "marathi": LanguageCopy(
        "मराठी (Marathi)", _native_instruction('marathi'),
        "अधिकृत परिपत्रकातील इंग्रजी उतारा खाली दिला आहे.",
        ("तुमचा दावा आणि सध्याचा टप्पा", "आता काय करावे", "कागदपत्रे आणि तपासणी यादी", "मालकाच्या सूचना आणि विशेष बाबी"),
        "तयार कागदपत्रे {institution} येथे न्या आणि ती कशी सादर करायची ते विचारा.",
        "पावती किंवा संदर्भ क्रमांकासह {institution} कडे स्थितीची चौकशी करा.",
        "पुढे जाण्यापूर्वी अडचण सोडवण्यासाठी {institution} शी संपर्क साधा.",
        "दाव्याची कागदपत्रे जपून ठेवा. प्रश्न असल्यास {institution} शी संपर्क साधा.",
        "तपासणी यादीतील कोणतेही आवश्यक काम बाकी नाही.",
        "सूट दिलेल्या बाबी", "मालकाच्या सूचना",
        "एक नामनिर्देशित व्यक्ती अल्पवयीन आहे. पालक किंवा नियुक्त व्यक्तीची कोणती कागदपत्रे लागतात हे {institution} कडे विचारा.",
        "नोंदवलेल्या रकमेच्या श्रेणीनुसार ({band}) आणि दाव्याच्या प्रकारानुसार कोणती कागदपत्रे लागतात ते {institution} कडे विचारा.",
        "कोणतीही सूचना किंवा विशेष बाब नोंदवलेली नाही.", "अधिकृत परिपत्रके",
        ("सुरू होणे बाकी", "प्रक्रियेत", "संस्थेकडे सादर", "वादामुळे थांबला", "निकाली निघाला", "मागे घेतला", "मुदत संपली"),
        disclaimer='ही माहिती केवळ मार्गदर्शनासाठी आहे. तुमच्या दाव्याची तपासणी यादी आणि नियम कायम आहेत.',
        asset_types={
            'BANK_ACCOUNT': 'बँक खाते',
            'FIXED_DEPOSIT': 'मुदत ठेव',
            'MUTUAL_FUND': 'म्युच्युअल फंड',
            'DEMAT_EQUITY': 'डीमॅट खाते आणि समभाग',
            'INSURANCE': 'जीवन विमा',
            'PPF_EPF': 'सार्वजनिक किंवा कर्मचारी भविष्य निर्वाह निधी',
        },
        claim_routes={
            'NOMINEE': 'नोंदणीकृत नामनिर्देशित व्यक्ती',
            'LEGAL_HEIR': 'कायदेशीर वारस',
            'JOINT_HOLDER': 'हयात संयुक्त खातेदार',
        },
        value_bands={
            'UNDER_5L': '₹5 लाखांपेक्षा कमी',
            'BETWEEN_5L_15L': '₹5 ते ₹15 लाख',
            'OVER_15L': '₹15 लाखांपेक्षा जास्त',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'मृत ठेवीदाराच्या रकमेच्या दाव्याचा अर्ज बँकेकडे मागा',
            'Confirm the term deposit payout or early withdrawal route': 'मुदत ठेवीची रक्कम कशी मिळेल किंवा मुदतीपूर्वी कशी काढता येईल हे विचारा',
            'Get the current unit transmission form from the AMC or transfer agent': 'निधी व्यवस्थापन कंपनी किंवा हस्तांतरण प्रतिनिधीकडून युनिट हस्तांतरणाचा अद्ययावत अर्ज घ्या',
            'Request transmission instructions from the depository participant': 'प्रतिभूतींच्या हस्तांतरणाच्या सूचना निक्षेपागार सहभागीकडून घ्या',
            'Notify the insurer using the policy number and request its death claim form': 'विमा क्रमांक देऊन विमा कंपनीला कळवा आणि मृत्यू दाव्याचा अर्ज मागा',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'अर्ज निवडण्यापूर्वी खाते सार्वजनिक की कर्मचारी भविष्य निर्वाह निधीचे आहे ते तपासा',
            'Confirm your recorded nomination and identity documents': 'नोंदवलेले नामनिर्देशन आणि ओळखीसाठी लागणाऱ्या कागदपत्रांची खात्री करा',
            'Confirm the estate or heirship documents the institution needs': 'वारसाहक्क सिद्ध करण्यासाठी कोणती कागदपत्रे लागतात ते संस्थेला विचारा',
            'Confirm your joint holding and survivorship instructions': 'संयुक्त खात्याची आणि हयात खातेदारासाठीच्या सूचनांची खात्री करा',
            'Prepare the death certificate and claimant identification': 'मृत्यू प्रमाणपत्र आणि दावेदाराच्या ओळखीची कागदपत्रे तयार ठेवा',
            'If this is EPF, use the EPFO death claim forms': 'कर्मचारी भविष्य निर्वाह निधीसाठी EPFO चे मृत्यू दाव्याचे अर्ज वापरा',
            'Succession certificate or probate (waived for registered nominee)': 'वारसा प्रमाणपत्र किंवा मृत्युपत्राची न्यायालयीन मान्यता (नोंदणीकृत नामनिर्देशित व्यक्तीस सूट)',
        },
        original_checklist='या बाबीचा तपशील दाव्याच्या मूळ तपासणी यादीत पाहा.',
        original_handoff='मालकाच्या मूळ सूचना दाव्याच्या तपशिलात वाचा.',
    ),
    "tamil": LanguageCopy(
        "தமிழ் (Tamil)", _native_instruction('tamil'),
        "அதிகாரப்பூர்வ சுற்றறிக்கையின் ஆங்கிலப் பகுதி கீழே உள்ளது.",
        ("உங்கள் கோரிக்கையும் தற்போதைய நிலையும்", "அடுத்து என்ன செய்வது", "ஆவணங்களும் சரிபார்ப்புப் பட்டியலும்", "உரிமையாளரின் குறிப்புகளும் சிறப்புக் கவனங்களும்"),
        "தயாரான கோரிக்கை ஆவணங்களை {institution} இடம் கொண்டு சென்று எப்படிச் சமர்ப்பிப்பது என்று கேளுங்கள்.",
        "சமர்ப்பித்த ரசீது அல்லது குறிப்பு எண்ணுடன் {institution} இடம் நிலவரத்தைக் கேளுங்கள்.",
        "தொடர்வதற்கு முன் சிக்கலைத் தீர்க்க {institution} ஐ அணுகுங்கள்.",
        "கோரிக்கைப் பதிவுகளைப் பாதுகாப்பாக வைத்திருங்கள். கேள்வி இருந்தால் {institution} ஐ அணுகுங்கள்.",
        "சரிபார்ப்புப் பட்டியலில் கட்டாயப் பணிகள் எதுவும் மீதமில்லை.",
        "விலக்கு அளிக்கப்பட்டவை", "உரிமையாளரின் குறிப்பு",
        "நியமிக்கப்பட்டவர்களில் ஒருவர் சிறார். பாதுகாவலர் அல்லது நியமிக்கப்பட்ட பிரதிநிதியின் எந்த ஆவணங்களை ஏற்பார்கள் என்று {institution} இடம் கேளுங்கள்.",
        "பதிவு செய்யப்பட்ட மதிப்பு வரம்புக்கும் ({band}) கோரிக்கை வகைக்கும் தேவையான ஆவணங்களை {institution} இடம் கேளுங்கள்.",
        "குறிப்புகள் அல்லது சிறப்புக் கவனங்கள் எதுவும் பதிவாகவில்லை.", "அதிகாரப்பூர்வ சுற்றறிக்கைகள்",
        ("தொடங்கவில்லை", "செயல்பாட்டில்", "நிறுவனத்திடம் சமர்ப்பிக்கப்பட்டது", "சர்ச்சையால் நிறுத்தப்பட்டுள்ளது", "தீர்வு செய்யப்பட்டது", "திரும்பப் பெறப்பட்டது", "காலாவதியானது"),
        disclaimer='இது வழிகாட்டுதலுக்கான விளக்கம் மட்டுமே. உங்கள் கோரிக்கைக்கான சரிபார்ப்புப் பட்டியலும் விதிகளும் முன்பிருந்தபடியே உள்ளன.',
        asset_types={
            'BANK_ACCOUNT': 'வங்கிக் கணக்கு',
            'FIXED_DEPOSIT': 'கால வைப்புத்தொகை',
            'MUTUAL_FUND': 'பரஸ்பர நிதி',
            'DEMAT_EQUITY': 'மின்னணுப் பங்குக் கணக்கும் பங்குகளும்',
            'INSURANCE': 'ஆயுள் காப்பீடு',
            'PPF_EPF': 'பொது அல்லது ஊழியர் வருங்கால வைப்பு நிதி',
        },
        claim_routes={
            'NOMINEE': 'பதிவு செய்யப்பட்ட நியமனதாரர்',
            'LEGAL_HEIR': 'சட்டப்பூர்வ வாரிசு',
            'JOINT_HOLDER': 'உயிருடன் உள்ள கூட்டுக் கணக்குதாரர்',
        },
        value_bands={
            'UNDER_5L': '₹5 லட்சத்திற்குக் குறைவு',
            'BETWEEN_5L_15L': '₹5 முதல் ₹15 லட்சம் வரை',
            'OVER_15L': '₹15 லட்சத்திற்கு மேல்',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'இறந்த வைப்புதாரரின் பணத்தைக் கோருவதற்கான படிவத்தை வங்கியிடம் கேளுங்கள்',
            'Confirm the term deposit payout or early withdrawal route': 'கால வைப்புத்தொகையை எப்படிப் பெறுவது அல்லது முதிர்வுக்கு முன் எடுப்பது என்று கேளுங்கள்',
            'Get the current unit transmission form from the AMC or transfer agent': 'நிதி மேலாண்மை நிறுவனம் அல்லது பரிமாற்ற முகவரிடம் அலகுகளை மாற்றுவதற்கான தற்போதைய படிவத்தைப் பெறுங்கள்',
            'Request transmission instructions from the depository participant': 'பத்திரங்களை மாற்றுவதற்கான வழிமுறைகளை வைப்பகப் பங்கேற்பாளரிடம் கேளுங்கள்',
            'Notify the insurer using the policy number and request its death claim form': 'காப்பீட்டு எண்ணுடன் காப்பீட்டு நிறுவனத்திற்குத் தெரிவித்து இறப்புக் கோரிக்கைப் படிவத்தைக் கேளுங்கள்',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'படிவத்தைத் தேர்ந்தெடுக்கும் முன் கணக்கு பொது வருங்கால வைப்பு நிதியா அல்லது ஊழியர் வருங்கால வைப்பு நிதியா என்று அறியுங்கள்',
            'Confirm your recorded nomination and identity documents': 'பதிவான நியமனத்தையும் தேவையான அடையாள ஆவணங்களையும் உறுதிசெய்யுங்கள்',
            'Confirm the estate or heirship documents the institution needs': 'வாரிசுரிமையை நிரூபிக்க என்ன ஆவணங்கள் தேவை என்று நிறுவனத்திடம் கேளுங்கள்',
            'Confirm your joint holding and survivorship instructions': 'கூட்டுக் கணக்கையும் உயிருடன் உள்ள கணக்குதாரருக்கான வழிமுறைகளையும் உறுதிசெய்யுங்கள்',
            'Prepare the death certificate and claimant identification': 'இறப்புச் சான்றிதழையும் கோருபவரின் அடையாள ஆவணங்களையும் தயாராக வைத்திருங்கள்',
            'If this is EPF, use the EPFO death claim forms': 'ஊழியர் வருங்கால வைப்பு நிதியாக இருந்தால் EPFO இறப்புக் கோரிக்கைப் படிவங்களைப் பயன்படுத்துங்கள்',
            'Succession certificate or probate (waived for registered nominee)': 'வாரிசுரிமைச் சான்றிதழ் அல்லது உயிலுக்கான நீதிமன்ற அங்கீகாரம் (பதிவு செய்யப்பட்ட நியமனதாரருக்கு விலக்கு)',
        },
        original_checklist='இந்தப் பணிக்கான விவரத்தைக் கோரிக்கையின் அசல் சரிபார்ப்புப் பட்டியலில் பாருங்கள்.',
        original_handoff='உரிமையாளரின் அசல் குறிப்பைக் கோரிக்கை விவரங்களில் பாருங்கள்.',
    ),
    "telugu": LanguageCopy(
        "తెలుగు (Telugu)", _native_instruction('telugu'),
        "అధికారిక సర్క్యులర్‌లోని ఆంగ్ల భాగం కింద ఉంది.",
        ("మీ క్లెయిమ్ మరియు ప్రస్తుత దశ", "తర్వాత ఏం చేయాలి", "పత్రాలు మరియు తనిఖీ జాబితా", "యజమాని సూచనలు మరియు ప్రత్యేక అంశాలు"),
        "సిద్ధం చేసిన క్లెయిమ్ పత్రాలను {institution} వద్దకు తీసుకెళ్లి ఎలా సమర్పించాలో అడగండి.",
        "సమర్పణ రసీదు లేదా రిఫరెన్స్ నంబర్‌తో {institution} వద్ద స్థితి తెలుసుకోండి.",
        "ముందుకు వెళ్లే ముందు సమస్య పరిష్కారానికి {institution} ను సంప్రదించండి.",
        "క్లెయిమ్ రికార్డులను భద్రపరచండి. సందేహాలు ఉంటే {institution} ను సంప్రదించండి.",
        "తనిఖీ జాబితాలో తప్పనిసరి పనులు ఏవీ మిగలలేదు.",
        "మినహాయింపు పొందిన అంశాలు", "యజమాని సూచన",
        "ఒక నామినీ మైనర్. సంరక్షకుడు లేదా నియమిత వ్యక్తి నుంచి ఏ పత్రాలు కావాలో {institution} వద్ద అడగండి.",
        "నమోదైన విలువ శ్రేణికి ({band}), క్లెయిమ్ రకానికి ఏ పత్రాలు అవసరమో {institution} వద్ద అడగండి.",
        "ఎటువంటి సూచనలు లేదా ప్రత్యేక అంశాలు నమోదు కాలేదు.", "అధికారిక సర్క్యులర్లు",
        ("ప్రారంభం కాలేదు", "కొనసాగుతోంది", "సంస్థకు సమర్పించారు", "వివాదం వల్ల నిలిచింది", "పరిష్కారమైంది", "ఉపసంహరించారు", "గడువు ముగిసింది"),
        disclaimer='ఇది మార్గదర్శక సమాచారం మాత్రమే. మీ దావా తనిఖీ జాబితా, నియమాలు యథాతథంగా ఉంటాయి.',
        asset_types={
            'BANK_ACCOUNT': 'బ్యాంకు ఖాతా',
            'FIXED_DEPOSIT': 'కాలపరిమితి డిపాజిట్',
            'MUTUAL_FUND': 'మ్యూచువల్ ఫండ్',
            'DEMAT_EQUITY': 'డీమ్యాట్ ఖాతా మరియు వాటాలు',
            'INSURANCE': 'జీవిత బీమా',
            'PPF_EPF': 'ప్రజా లేదా ఉద్యోగుల భవిష్య నిధి',
        },
        claim_routes={
            'NOMINEE': 'నమోదైన నామినీ',
            'LEGAL_HEIR': 'చట్టబద్ధ వారసుడు',
            'JOINT_HOLDER': 'జీవించి ఉన్న ఉమ్మడి ఖాతాదారు',
        },
        value_bands={
            'UNDER_5L': '₹5 లక్షల కంటే తక్కువ',
            'BETWEEN_5L_15L': '₹5 నుంచి ₹15 లక్షల వరకు',
            'OVER_15L': '₹15 లక్షల కంటే ఎక్కువ',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'మరణించిన డిపాజిటుదారుని సొమ్ము కోరేందుకు బ్యాంకు నుంచి దరఖాస్తు పత్రం తీసుకోండి',
            'Confirm the term deposit payout or early withdrawal route': 'కాలపరిమితి డిపాజిట్ చెల్లింపు లేదా ముందస్తు ఉపసంహరణ విధానం తెలుసుకోండి',
            'Get the current unit transmission form from the AMC or transfer agent': 'నిధి నిర్వహణ సంస్థ లేదా బదిలీ ప్రతినిధి నుంచి యూనిట్ల బదిలీకి ప్రస్తుత దరఖాస్తు పత్రం పొందండి',
            'Request transmission instructions from the depository participant': 'వాటాల బదిలీ సూచనలను డిపాజిటరీ సభ్యుని వద్ద అడగండి',
            'Notify the insurer using the policy number and request its death claim form': 'పాలసీ సంఖ్యతో బీమా సంస్థకు తెలియజేసి మరణ దావా దరఖాస్తు పత్రాన్ని అడగండి',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'దరఖాస్తు ఎంచుకునే ముందు ఖాతా ప్రజా భవిష్య నిధిదా లేదా ఉద్యోగుల భవిష్య నిధిదా తెలుసుకోండి',
            'Confirm your recorded nomination and identity documents': 'నమోదైన నామినేషన్\u200cను, అవసరమైన గుర్తింపు పత్రాలను నిర్ధారించుకోండి',
            'Confirm the estate or heirship documents the institution needs': 'వారసత్వాన్ని నిరూపించడానికి అవసరమైన పత్రాలను సంస్థ వద్ద అడగండి',
            'Confirm your joint holding and survivorship instructions': 'ఉమ్మడి ఖాతా వివరాలు, జీవించి ఉన్న ఖాతాదారుకు వర్తించే సూచనలు నిర్ధారించుకోండి',
            'Prepare the death certificate and claimant identification': 'మరణ ధ్రువపత్రం, దావాదారు గుర్తింపు పత్రాలు సిద్ధంగా ఉంచండి',
            'If this is EPF, use the EPFO death claim forms': 'ఇది ఉద్యోగుల భవిష్య నిధి అయితే EPFO మరణ దావా దరఖాస్తులను వాడండి',
            'Succession certificate or probate (waived for registered nominee)': 'వారసత్వ ధ్రువపత్రం లేదా వీలునామాకు న్యాయస్థాన ధ్రువీకరణ (నమోదైన నామినీకి మినహాయింపు)',
        },
        original_checklist='ఈ అంశం వివరాలను దావా అసలు తనిఖీ జాబితాలో చూడండి.',
        original_handoff='యజమాని అసలు సూచనను దావా వివరాల్లో చదవండి.',
    ),
    "kannada": LanguageCopy(
        "ಕನ್ನಡ (Kannada)", _native_instruction('kannada'),
        "ಅಧಿಕೃತ ಸುತ್ತೋಲೆಯ ಇಂಗ್ಲಿಷ್ ಆಯ್ದ ಭಾಗ ಕೆಳಗಿದೆ.",
        ("ನಿಮ್ಮ ಕ್ಲೈಮ್ ಮತ್ತು ಪ್ರಸ್ತುತ ಹಂತ", "ಮುಂದೆ ಏನು ಮಾಡಬೇಕು", "ದಾಖಲೆಗಳು ಮತ್ತು ಪರಿಶೀಲನಾ ಪಟ್ಟಿ", "ಮಾಲೀಕರ ಸೂಚನೆಗಳು ಮತ್ತು ವಿಶೇಷ ಅಂಶಗಳು"),
        "ಸಿದ್ಧಪಡಿಸಿದ ಕ್ಲೈಮ್ ದಾಖಲೆಗಳನ್ನು {institution} ಗೆ ಕೊಂಡೊಯ್ದು ಅವನ್ನು ಹೇಗೆ ಸಲ್ಲಿಸಬೇಕು ಎಂದು ಕೇಳಿ.",
        "ಸಲ್ಲಿಕೆಯ ರಸೀದಿ ಅಥವಾ ಉಲ್ಲೇಖ ಸಂಖ್ಯೆಯೊಂದಿಗೆ {institution} ಬಳಿ ಸ್ಥಿತಿಯನ್ನು ವಿಚಾರಿಸಿ.",
        "ಮುಂದುವರಿಯುವ ಮೊದಲು ಸಮಸ್ಯೆಯನ್ನು ಬಗೆಹರಿಸಲು {institution} ಅನ್ನು ಸಂಪರ್ಕಿಸಿ.",
        "ಕ್ಲೈಮ್ ದಾಖಲೆಗಳನ್ನು ಸುರಕ್ಷಿತವಾಗಿ ಇರಿಸಿ. ಪ್ರಶ್ನೆಗಳಿದ್ದರೆ {institution} ಅನ್ನು ಸಂಪರ್ಕಿಸಿ.",
        "ಪರಿಶೀಲನಾ ಪಟ್ಟಿಯಲ್ಲಿ ಯಾವುದೇ ಕಡ್ಡಾಯ ಕೆಲಸ ಬಾಕಿ ಇಲ್ಲ.",
        "ವಿನಾಯಿತಿ ಪಡೆದ ಅಂಶಗಳು", "ಮಾಲೀಕರ ಸೂಚನೆ",
        "ನಾಮನಿರ್ದೇಶಿತರಲ್ಲಿ ಒಬ್ಬರು ಅಪ್ರಾಪ್ತರು. ಪೋಷಕ ಅಥವಾ ನೇಮಕಗೊಂಡ ವ್ಯಕ್ತಿಯ ಯಾವ ದಾಖಲೆಗಳು ಬೇಕು ಎಂದು {institution} ಬಳಿ ಕೇಳಿ.",
        "ದಾಖಲಾದ ಮೌಲ್ಯ ಶ್ರೇಣಿ ({band}) ಮತ್ತು ಕ್ಲೈಮ್ ವಿಧಕ್ಕೆ ಯಾವ ದಾಖಲೆಗಳು ಬೇಕು ಎಂದು {institution} ಬಳಿ ಕೇಳಿ.",
        "ಯಾವುದೇ ಸೂಚನೆಗಳು ಅಥವಾ ವಿಶೇಷ ಅಂಶಗಳು ದಾಖಲಾಗಿಲ್ಲ.", "ಅಧಿಕೃತ ಸುತ್ತೋಲೆಗಳು",
        ("ಆರಂಭವಾಗಿಲ್ಲ", "ಪ್ರಗತಿಯಲ್ಲಿದೆ", "ಸಂಸ್ಥೆಗೆ ಸಲ್ಲಿಸಲಾಗಿದೆ", "ವಿವಾದದಿಂದ ತಡೆಹಿಡಿಯಲಾಗಿದೆ", "ಇತ್ಯರ್ಥವಾಗಿದೆ", "ಹಿಂಪಡೆಯಲಾಗಿದೆ", "ಅವಧಿ ಮುಗಿದಿದೆ"),
        disclaimer='ಇದು ಮಾರ್ಗದರ್ಶನಕ್ಕಾಗಿ ನೀಡಿರುವ ವಿವರಣೆ. ನಿಮ್ಮ ಹಕ್ಕು ಕೋರಿಕೆಯ ಪರಿಶೀಲನಾ ಪಟ್ಟಿ ಮತ್ತು ನಿಯಮಗಳು ಯಥಾವತ್ತಾಗಿವೆ.',
        asset_types={
            'BANK_ACCOUNT': 'ಬ್ಯಾಂಕ್ ಖಾತೆ',
            'FIXED_DEPOSIT': 'ನಿಗದಿತ ಅವಧಿಯ ಠೇವಣಿ',
            'MUTUAL_FUND': 'ಮ್ಯೂಚುವಲ್ ಫಂಡ್',
            'DEMAT_EQUITY': 'ಡಿಮ್ಯಾಟ್ ಖಾತೆ ಮತ್ತು ಷೇರುಗಳು',
            'INSURANCE': 'ಜೀವ ವಿಮೆ',
            'PPF_EPF': 'ಸಾರ್ವಜನಿಕ ಅಥವಾ ಉದ್ಯೋಗಿಗಳ ಭವಿಷ್ಯ ನಿಧಿ',
        },
        claim_routes={
            'NOMINEE': 'ನೋಂದಾಯಿತ ನಾಮನಿರ್ದೇಶಿತ ವ್ಯಕ್ತಿ',
            'LEGAL_HEIR': 'ಕಾನೂನುಬದ್ಧ ವಾರಸುದಾರ',
            'JOINT_HOLDER': 'ಬದುಕಿರುವ ಜಂಟಿ ಖಾತೆದಾರ',
        },
        value_bands={
            'UNDER_5L': '₹5 ಲಕ್ಷಕ್ಕಿಂತ ಕಡಿಮೆ',
            'BETWEEN_5L_15L': '₹5 ರಿಂದ ₹15 ಲಕ್ಷದವರೆಗೆ',
            'OVER_15L': '₹15 ಲಕ್ಷಕ್ಕಿಂತ ಹೆಚ್ಚು',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'ಮೃತ ಠೇವಣಿದಾರರ ಹಣವನ್ನು ಪಡೆಯಲು ಬ್ಯಾಂಕಿನಿಂದ ಅರ್ಜಿ ನಮೂನೆ ಕೇಳಿ',
            'Confirm the term deposit payout or early withdrawal route': 'ಅವಧಿ ಠೇವಣಿಯ ಹಣ ಹೇಗೆ ಸಿಗುತ್ತದೆ ಅಥವಾ ಅವಧಿಗೂ ಮುನ್ನ ಹೇಗೆ ತೆಗೆಯಬಹುದು ಎಂದು ವಿಚಾರಿಸಿ',
            'Get the current unit transmission form from the AMC or transfer agent': 'ನಿಧಿ ನಿರ್ವಹಣಾ ಸಂಸ್ಥೆ ಅಥವಾ ವರ್ಗಾವಣೆ ಪ್ರತಿನಿಧಿಯಿಂದ ಘಟಕಗಳ ವರ್ಗಾವಣೆಗೆ ಈಗಿನ ಅರ್ಜಿ ನಮೂನೆ ಪಡೆಯಿರಿ',
            'Request transmission instructions from the depository participant': 'ಷೇರುಗಳ ವರ್ಗಾವಣೆ ಸೂಚನೆಗಳನ್ನು ಠೇವಣಿ ಭಂಡಾರದ ಸದಸ್ಯ ಸಂಸ್ಥೆಯಿಂದ ಕೇಳಿ',
            'Notify the insurer using the policy number and request its death claim form': 'ವಿಮಾ ಪಾಲಿಸಿಯ ಸಂಖ್ಯೆಯೊಂದಿಗೆ ವಿಮಾ ಸಂಸ್ಥೆಗೆ ತಿಳಿಸಿ, ಮರಣದ ಹಕ್ಕು ಕೋರಿಕೆಗಾಗಿ ಅರ್ಜಿ ನಮೂನೆ ಕೇಳಿ',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'ಅರ್ಜಿ ನಮೂನೆ ಆಯ್ಕೆ ಮಾಡುವ ಮೊದಲು ಖಾತೆ ಸಾರ್ವಜನಿಕ ಭವಿಷ್ಯ ನಿಧಿಯದೋ ಅಥವಾ ಉದ್ಯೋಗಿಗಳ ಭವಿಷ್ಯ ನಿಧಿಯದೋ ಎಂದು ತಿಳಿದುಕೊಳ್ಳಿ',
            'Confirm your recorded nomination and identity documents': 'ದಾಖಲಾದ ನಾಮನಿರ್ದೇಶನ ಮತ್ತು ಬೇಕಾದ ಗುರುತಿನ ದಾಖಲೆಗಳನ್ನು ಖಚಿತಪಡಿಸಿಕೊಳ್ಳಿ',
            'Confirm the estate or heirship documents the institution needs': 'ವಾರಸುದಾರಿಕೆಯನ್ನು ಸಾಬೀತುಪಡಿಸಲು ಬೇಕಾದ ದಾಖಲೆಗಳನ್ನು ಸಂಸ್ಥೆಯ ಬಳಿ ವಿಚಾರಿಸಿ',
            'Confirm your joint holding and survivorship instructions': 'ಜಂಟಿ ಖಾತೆಯ ವಿವರ ಮತ್ತು ಬದುಕಿರುವ ಖಾತೆದಾರರಿಗೆ ಅನ್ವಯಿಸುವ ಸೂಚನೆಗಳನ್ನು ಖಚಿತಪಡಿಸಿಕೊಳ್ಳಿ',
            'Prepare the death certificate and claimant identification': 'ಮರಣ ಪ್ರಮಾಣಪತ್ರ ಮತ್ತು ಹಕ್ಕು ಕೋರುವವರ ಗುರುತಿನ ದಾಖಲೆಗಳನ್ನು ಸಿದ್ಧಪಡಿಸಿಕೊಳ್ಳಿ',
            'If this is EPF, use the EPFO death claim forms': 'ಇದು ಉದ್ಯೋಗಿಗಳ ಭವಿಷ್ಯ ನಿಧಿಯಾಗಿದ್ದರೆ EPFO ಮರಣದ ಹಕ್ಕು ಕೋರಿಕೆ ನಮೂನೆಗಳನ್ನು ಬಳಸಿ',
            'Succession certificate or probate (waived for registered nominee)': 'ವಾರಸುದಾರಿಕೆ ಪ್ರಮಾಣಪತ್ರ ಅಥವಾ ಉಯಿಲಿಗೆ ನ್ಯಾಯಾಲಯದ ಮಾನ್ಯತೆ (ನೋಂದಾಯಿತ ನಾಮನಿರ್ದೇಶಿತರಿಗೆ ವಿನಾಯಿತಿ)',
        },
        original_checklist='ಈ ಕೆಲಸದ ವಿವರಕ್ಕೆ ಹಕ್ಕು ಕೋರಿಕೆಯ ಮೂಲ ಪರಿಶೀಲನಾ ಪಟ್ಟಿಯನ್ನು ನೋಡಿ.',
        original_handoff='ಮಾಲೀಕರ ಮೂಲ ಸೂಚನೆಯನ್ನು ಹಕ್ಕು ಕೋರಿಕೆಯ ವಿವರಗಳಲ್ಲಿ ಓದಿ.',
    ),
    "bengali": LanguageCopy(
        "বাংলা (Bengali)", _native_instruction('bengali'),
        "সরকারি নির্দেশিকার ইংরেজি অংশ নিচে দেওয়া হয়েছে।",
        ("আপনার দাবি ও বর্তমান পর্যায়", "এখন কী করবেন", "নথি ও যাচাইয়ের তালিকা", "মালিকের নির্দেশ ও বিশেষ বিষয়"),
        "দাবির প্রস্তুত নথি {institution} এ নিয়ে যান এবং কীভাবে জমা দেবেন তা জেনে নিন।",
        "জমা দেওয়ার রসিদ বা রেফারেন্স নম্বর নিয়ে {institution} এর কাছে বর্তমান অবস্থা জানতে চান।",
        "এগোনোর আগে সমস্যার সমাধানের জন্য {institution} এর সঙ্গে যোগাযোগ করুন।",
        "দাবির নথি সংরক্ষণ করুন। কোনো প্রশ্ন থাকলে {institution} এর সঙ্গে যোগাযোগ করুন।",
        "যাচাইয়ের তালিকায় কোনো বাধ্যতামূলক কাজ বাকি নেই।",
        "ছাড় পাওয়া বিষয়", "মালিকের নির্দেশ",
        "একজন নমিনি অপ্রাপ্তবয়স্ক। অভিভাবক বা নিযুক্ত ব্যক্তির কোন নথি লাগবে তা {institution} এর কাছে জেনে নিন।",
        "নথিভুক্ত মূল্যসীমা ({band}) ও দাবির ধরন অনুযায়ী কী নথি লাগবে তা {institution} এর কাছে জানতে চান।",
        "কোনো নির্দেশ বা বিশেষ বিষয় নথিভুক্ত নেই।", "সরকারি নির্দেশিকা",
        ("শুরু হয়নি", "প্রক্রিয়াধীন", "প্রতিষ্ঠানে জমা হয়েছে", "বিরোধের কারণে স্থগিত", "নিষ্পত্তি হয়েছে", "প্রত্যাহার করা হয়েছে", "মেয়াদ শেষ"),
        disclaimer='এই ব্যাখ্যা শুধুই নির্দেশনার জন্য। আপনার দাবির যাচাইয়ের তালিকা ও নিয়ম অপরিবর্তিত আছে।',
        asset_types={
            'BANK_ACCOUNT': 'ব্যাংক হিসাব',
            'FIXED_DEPOSIT': 'মেয়াদি আমানত',
            'MUTUAL_FUND': 'মিউচুয়াল ফান্ড',
            'DEMAT_EQUITY': 'ডিম্যাট হিসাব ও শেয়ার',
            'INSURANCE': 'জীবনবিমা',
            'PPF_EPF': 'সাধারণ বা কর্মচারী ভবিষ্যনিধি',
        },
        claim_routes={
            'NOMINEE': 'নিবন্ধিত মনোনীত ব্যক্তি',
            'LEGAL_HEIR': 'আইনগত উত্তরাধিকারী',
            'JOINT_HOLDER': 'জীবিত যৌথ হিসাবধারী',
        },
        value_bands={
            'UNDER_5L': '₹5 লাখের কম',
            'BETWEEN_5L_15L': '₹5 থেকে ₹15 লাখ',
            'OVER_15L': '₹15 লাখের বেশি',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'মৃত আমানতকারীর টাকা দাবি করার আবেদনপত্র ব্যাংকের কাছে চান',
            'Confirm the term deposit payout or early withdrawal route': 'মেয়াদি আমানতের টাকা কীভাবে পাবেন বা মেয়াদের আগে তুলবেন তা জেনে নিন',
            'Get the current unit transmission form from the AMC or transfer agent': 'তহবিল ব্যবস্থাপনা সংস্থা বা হস্তান্তর প্রতিনিধির কাছ থেকে ইউনিট হস্তান্তরের বর্তমান আবেদনপত্র নিন',
            'Request transmission instructions from the depository participant': 'শেয়ার হস্তান্তরের নির্দেশনা আমানতভান্ডারের অংশগ্রহণকারী প্রতিষ্ঠানের কাছে চান',
            'Notify the insurer using the policy number and request its death claim form': 'বিমাপত্রের নম্বর দিয়ে বিমা সংস্থাকে জানান এবং মৃত্যুর দাবির আবেদনপত্র চান',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'আবেদনপত্র বাছার আগে হিসাবটি সাধারণ ভবিষ্যনিধির নাকি কর্মচারী ভবিষ্যনিধির তা জেনে নিন',
            'Confirm your recorded nomination and identity documents': 'নথিভুক্ত মনোনয়ন ও প্রয়োজনীয় পরিচয়পত্র নিশ্চিত করুন',
            'Confirm the estate or heirship documents the institution needs': 'উত্তরাধিকার প্রমাণে কী নথি লাগে তা প্রতিষ্ঠানকে জিজ্ঞেস করুন',
            'Confirm your joint holding and survivorship instructions': 'যৌথ হিসাব ও জীবিত হিসাবধারীর জন্য প্রযোজ্য নির্দেশ নিশ্চিত করুন',
            'Prepare the death certificate and claimant identification': 'মৃত্যুর সনদ ও দাবিদারের পরিচয়পত্র প্রস্তুত রাখুন',
            'If this is EPF, use the EPFO death claim forms': 'কর্মচারী ভবিষ্যনিধি হলে EPFO এর মৃত্যুর দাবির আবেদনপত্র ব্যবহার করুন',
            'Succession certificate or probate (waived for registered nominee)': 'উত্তরাধিকার সনদ বা উইলের আদালতি অনুমোদন (নিবন্ধিত মনোনীত ব্যক্তির জন্য ছাড়)',
        },
        original_checklist='এই কাজের বিবরণ দাবির মূল যাচাইয়ের তালিকায় দেখুন।',
        original_handoff='দাবির বিবরণে মালিকের মূল নির্দেশ পড়ুন।',
    ),
    "gujarati": LanguageCopy(
        "ગુજરાતી (Gujarati)", _native_instruction('gujarati'),
        "અધિકૃત પરિપત્રનો અંગ્રેજી અંશ નીચે આપ્યો છે.",
        ("તમારો દાવો અને હાલનો તબક્કો", "હવે શું કરવું", "દસ્તાવેજો અને ચકાસણી યાદી", "માલિકની સૂચના અને ખાસ બાબતો"),
        "તૈયાર દસ્તાવેજો {institution} પાસે લઈ જાઓ અને કેવી રીતે જમા કરાવવા તે પૂછો.",
        "જમા કરાવ્યાની રસીદ અથવા સંદર્ભ નંબર સાથે {institution} પાસે સ્થિતિ પૂછો.",
        "આગળ વધતાં પહેલાં સમસ્યા ઉકેલવા {institution} નો સંપર્ક કરો.",
        "દાવાના રેકોર્ડ સાચવી રાખો. પ્રશ્ન હોય તો {institution} નો સંપર્ક કરો.",
        "ચકાસણી યાદીમાં કોઈ ફરજિયાત કામ બાકી નથી.",
        "છૂટ અપાયેલી બાબતો", "માલિકની સૂચના",
        "એક નોમિની સગીર છે. વાલી અથવા નિયુક્ત વ્યક્તિના કયા દસ્તાવેજો સ્વીકારાય છે તે {institution} ને પૂછો.",
        "નોંધાયેલી મૂલ્ય શ્રેણી ({band}) અને દાવાના પ્રકાર માટે કયા દસ્તાવેજો જોઈએ તે {institution} ને પૂછો.",
        "કોઈ સૂચના કે ખાસ બાબત નોંધાયેલી નથી.", "અધિકૃત પરિપત્રો",
        ("શરૂ થવાનો બાકી", "પ્રક્રિયા ચાલુ છે", "સંસ્થામાં જમા થયું", "વિવાદને કારણે અટક્યું", "પતાવટ થઈ", "પાછો ખેંચાયો", "મુદત પૂરી થઈ"),
        disclaimer='આ સમજૂતી ફક્ત માર્ગદર્શન માટે છે. તમારા દાવાની ચકાસણી યાદી અને નિયમો યથાવત્ છે.',
        asset_types={
            'BANK_ACCOUNT': 'બેંક ખાતું',
            'FIXED_DEPOSIT': 'મુદતી થાપણ',
            'MUTUAL_FUND': 'મ્યુચ્યુઅલ ફંડ',
            'DEMAT_EQUITY': 'ડીમેટ ખાતું અને શેર',
            'INSURANCE': 'જીવન વીમો',
            'PPF_EPF': 'જાહેર અથવા કર્મચારી ભવિષ્ય નિધિ',
        },
        claim_routes={
            'NOMINEE': 'નોંધાયેલ નામનિર્દેશિત વ્યક્તિ',
            'LEGAL_HEIR': 'કાનૂની વારસદાર',
            'JOINT_HOLDER': 'જીવિત સંયુક્ત ખાતાધારક',
        },
        value_bands={
            'UNDER_5L': '₹5 લાખથી ઓછું',
            'BETWEEN_5L_15L': '₹5 થી ₹15 લાખ',
            'OVER_15L': '₹15 લાખથી વધુ',
        },
        checklist={
            'Request the bank’s deceased-depositor claim form': 'મૃત થાપણદારની રકમના દાવા માટે બેંક પાસેથી અરજીપત્રક માગો',
            'Confirm the term deposit payout or early withdrawal route': 'મુદતી થાપણની ચુકવણી કે મુદત પહેલાં ઉપાડ કરવાની રીત પૂછો',
            'Get the current unit transmission form from the AMC or transfer agent': 'નિધિ સંચાલક સંસ્થા અથવા હસ્તાંતરણ પ્રતિનિધિ પાસેથી એકમોના હસ્તાંતરણનું હાલનું અરજીપત્રક મેળવો',
            'Request transmission instructions from the depository participant': 'શેરના હસ્તાંતરણની સૂચનાઓ ડિપોઝિટરીના સભ્ય પાસેથી માગો',
            'Notify the insurer using the policy number and request its death claim form': 'વીમાપત્રનો નંબર આપીને વીમા સંસ્થાને જાણ કરો અને મૃત્યુ દાવાનું અરજીપત્રક માગો',
            'Identify whether the account is PPF or EPF before choosing a claim form': 'અરજીપત્રક પસંદ કરતાં પહેલાં ખાતું જાહેર ભવિષ્ય નિધિનું છે કે કર્મચારી ભવિષ્ય નિધિનું છે તે જાણો',
            'Confirm your recorded nomination and identity documents': 'નોંધાયેલ નામનિર્દેશન અને ઓળખ માટે જરૂરી દસ્તાવેજોની ખાતરી કરો',
            'Confirm the estate or heirship documents the institution needs': 'વારસાઈ સાબિત કરવા કયા દસ્તાવેજો જોઈએ તે સંસ્થાને પૂછો',
            'Confirm your joint holding and survivorship instructions': 'સંયુક્ત ખાતાની વિગતો અને જીવિત ખાતાધારકને લાગુ પડતી સૂચનાઓની ખાતરી કરો',
            'Prepare the death certificate and claimant identification': 'મૃત્યુ પ્રમાણપત્ર અને દાવેદારના ઓળખ દસ્તાવેજો તૈયાર રાખો',
            'If this is EPF, use the EPFO death claim forms': 'જો આ કર્મચારી ભવિષ્ય નિધિ હોય તો EPFO ના મૃત્યુ દાવાના અરજીપત્રકો વાપરો',
            'Succession certificate or probate (waived for registered nominee)': 'વારસાઈ પ્રમાણપત્ર અથવા વસિયતને અદાલતની માન્યતા (નોંધાયેલ નામનિર્દેશિત વ્યક્તિને છૂટ)',
        },
        original_checklist='આ બાબતની વિગતો દાવાની મૂળ ચકાસણી યાદીમાં જુઓ.',
        original_handoff='માલિકની મૂળ સૂચના દાવાની વિગતોમાં વાંચો.',
    ),
}

OFFICIAL_TERMS_INSTRUCTION = (
    "Keep official Indian form numbers, regulator acronyms, and statutory terms clear in parentheses "
    "(e.g., Succession Certificate, AMFI Form-3, Form 11, RBI, SEBI, IRDAI) so claimants know what to ask for at the branch. "
    "Use plain human labels and never output raw database enums."
)
