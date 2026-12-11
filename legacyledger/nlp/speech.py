"""Decode and transcribe voice recordings on the local application server."""

import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import TYPE_CHECKING

from legacyledger.config import MAX_AUDIO_UPLOAD_BYTES, WHISPER_CACHE_DIR, WHISPER_COMPUTE_TYPE, WHISPER_MODEL

if TYPE_CHECKING:
    from faster_whisper import WhisperModel

WHISPER_LANGUAGES = {
    "english": "en", "hindi": "hi", "marathi": "mr", "tamil": "ta",
    "telugu": "te", "kannada": "kn", "bengali": "bn", "gujarati": "gu",
    "auto": None, "hinglish": None,
}
SUPPORTED_SPOKEN_CODES = frozenset({"en", "hi", "mr", "ta", "te", "kn", "bn", "gu"})
# Spoken Hindi is frequently split across Urdu/Indic neighbors in Whisper auto-detection;
# fold those probabilities into Hindi so output always uses Devanagari, never Perso-Arabic script.
_FOLD_INTO_HINDI = frozenset({"ur", "pa", "sd", "ne", "sa"})
_PERSO_ARABIC_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]")

DOMAIN_PROMPTS = {
    "en": "Nominee, fixed deposit, mutual fund, bank account, death certificate, RBI, SEBI, LIC, PPF, EPF, claim.",
    "hi": "बैंक खाता, नॉमिनी, नामित व्यक्ति, मृत्यु प्रमाणपत्र, दावा, दस्तावेज़, म्यूचुअल फंड, फिक्स्ड डिपॉजिट, बीमा, RBI, SEBI, LIC।",
    "mr": "बँक खाते, नामनिर्देशित व्यक्ती, मृत्यू प्रमाणपत्र, दावा, कागदपत्रे, म्युच्युअल फंड, मुदत ठेव, विमा, RBI, SEBI, LIC.",
    "ta": "வங்கிக் கணக்கு, நியமனதாரர், இறப்புச் சான்றிதழ், கோரிக்கை, ஆவணங்கள், பரஸ்பர நிதி, காப்பீடு, RBI, SEBI, LIC.",
    "te": "బ్యాంకు ఖాతా, నామినీ, మరణ ధ్రువపత్రం, క్లెయిమ్, పత్రాలు, మ్యూచువల్ ఫండ్, బీమా, RBI, SEBI, LIC.",
    "kn": "ಬ್ಯಾಂಕ್ ಖಾತೆ, ನಾಮನಿರ್ದೇಶಿತ ವ್ಯಕ್ತಿ, ಮರಣ ಪ್ರಮಾಣಪತ್ರ, ಕ್ಲೈಮ್, ದಾಖಲೆಗಳು, ಮ್ಯೂಚುವಲ್ ಫಂಡ್, ವಿಮೆ, RBI, SEBI, LIC.",
    "bn": "ব্যাংক হিসাব, নমিনি, মৃত্যুর সনদ, দাবি, নথি, মিউচুয়াল ফান্ড, বিমা, RBI, SEBI, LIC।",
    "gu": "બેંક ખાતું, નોમિની, મૃત્યુ પ્રમાણપત્ર, દાવો, દસ્તાવેજો, મ્યુચ્યુઅલ ફંડ, વીમો, RBI, SEBI, LIC.",
}

INVALID_AUDIO = "The recording is not readable audio. Record again or upload a supported audio file."
NO_SPEECH = "No speech detected in the recording. Try speaking closer to the microphone."

_model_lock = Lock()
_model: "WhisperModel | None" = None


def _get_model() -> "WhisperModel":
    global _model
    with _model_lock:
        if _model is None:
            from faster_whisper import WhisperModel

            _model = WhisperModel(
                WHISPER_MODEL, device="cpu", compute_type=WHISPER_COMPUTE_TYPE, download_root=WHISPER_CACHE_DIR,
            )
        return _model


def _has_audio_signature(audio: bytes, extension: str) -> bool:
    if extension == ".webm":
        return audio.startswith(b"\x1a\x45\xdf\xa3")
    if extension == ".ogg":
        return audio.startswith(b"OggS")
    if extension in {".mp4", ".m4a"}:
        return audio[4:8] == b"ftyp"
    if extension == ".wav":
        return audio[:4] in {b"RIFF", b"RF64", b"RIFX"} and audio[8:12] == b"WAVE"
    if extension == ".mp3":
        return audio.startswith(b"ID3") or (len(audio) >= 2 and audio[0] == 0xFF and audio[1] & 0xE0 == 0xE0)
    return False


def _pick_supported_language(all_language_probs: list[tuple[str, float]]) -> tuple[str, float]:
    """Select the strongest supported language, folding Urdu/related scores into Hindi."""
    scores = {code: 0.0 for code in SUPPORTED_SPOKEN_CODES}
    for code, prob in all_language_probs:
        if code in scores:
            scores[code] += prob
        elif code in _FOLD_INTO_HINDI:
            scores["hi"] += prob
    best_code = max(scores, key=lambda code: scores[code])
    return best_code, min(1.0, scores[best_code])


def transcribe_audio(audio_bytes: bytes, filename: str, language: str = "auto") -> dict:
    if not audio_bytes:
        raise ValueError("The recording is empty. Try recording again.")
    if len(audio_bytes) > MAX_AUDIO_UPLOAD_BYTES:
        raise ValueError(f"The recording exceeds the {MAX_AUDIO_UPLOAD_BYTES / (1024 * 1024):g} MB upload limit.")
    if language not in WHISPER_LANGUAGES:
        raise ValueError("Unsupported transcription language.")
    extension = Path(filename).suffix.lower()
    if not _has_audio_signature(audio_bytes, extension):
        raise ValueError(INVALID_AUDIO)

    from av.error import FFmpegError
    from faster_whisper.audio import decode_audio

    with NamedTemporaryFile(suffix=extension) as recording:
        recording.write(audio_bytes)
        recording.flush()
        try:
            audio = decode_audio(recording.name)
        except (FFmpegError, IndexError, ValueError) as exc:
            raise ValueError(INVALID_AUDIO) from exc

    if audio.size == 0:
        raise ValueError(NO_SPEECH)

    model = _get_model()
    target_code = WHISPER_LANGUAGES[language]
    detected_prob: float | None = None

    if target_code is None:
        try:
            _, _, all_probs = model.detect_language(audio, vad_filter=True)
        except ValueError as exc:
            # Raised when VAD finds zero speech chunks (silence).
            raise ValueError(NO_SPEECH) from exc
        target_code, detected_prob = _pick_supported_language(all_probs)

    segments, info = model.transcribe(
        audio,
        language=target_code,
        initial_prompt=DOMAIN_PROMPTS.get(target_code),
        vad_filter=True,
        beam_size=1,
    )
    text = " ".join(segment.text.strip() for segment in segments if segment.text.strip())
    if _PERSO_ARABIC_RE.search(text):
        # Safety net: never emit Urdu/Perso-Arabic script; re-transcribe forced to Hindi Devanagari.
        target_code = "hi"
        segments, info = model.transcribe(
            audio,
            language="hi",
            initial_prompt=DOMAIN_PROMPTS["hi"],
            vad_filter=True,
            beam_size=1,
        )
        text = " ".join(segment.text.strip() for segment in segments if segment.text.strip())
    if not text:
        raise ValueError(NO_SPEECH)

    probability = detected_prob if detected_prob is not None else info.language_probability
    return {
        "text": text,
        "detected_language": target_code,
        "language_probability": round(probability, 3),
        "duration_seconds": round(info.duration, 2),
    }
