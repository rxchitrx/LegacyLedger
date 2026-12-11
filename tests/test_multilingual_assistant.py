import io
import json
import shutil
import subprocess
import urllib.error

import psycopg
import pytest

from api.routes import claimant, qa
from legacyledger.config import PG_DSN
from legacyledger.nlp.languages import (
    LANGUAGES, NATIVE_SCRIPTS, SUPPORTED_LANGUAGES, native_script_quality, needs_native_script_rewrite,
)
from test_estate_lifecycle import add_test_account


@pytest.fixture(scope="module")
def signed_in_claimant():
    from fastapi.testclient import TestClient
    from api.main import app

    with TestClient(app) as client:
        response = client.post("/auth/login", json={
            "username": "meera.claimant", "password": "claimant_demo_pass",
        })
        assert response.status_code == 200, response.text
        yield client
        assert client.post("/auth/logout").status_code == 200


@pytest.fixture(autouse=True)
def offline_by_default(monkeypatch):
    monkeypatch.setattr(qa, "ZAI_API_KEY", "")


@pytest.fixture
def zai_requests(monkeypatch):
    seen = []
    monkeypatch.setattr(qa, "ZAI_API_KEY", "unit-test-key")
    monkeypatch.setattr(qa, "ZAI_WEB_SEARCH", True)

    def reply(req, timeout):
        request = json.loads(req.data.decode("utf-8"))
        seen.append(request)
        system = request["messages"][0]["content"]
        language = next(lang for lang, copy in LANGUAGES.items() if system.find(copy.instruction) >= 0)
        copy = LANGUAGES[language]
        headings = [line for line in request["messages"][-1]["content"].splitlines() if line.startswith("**")]
        content = "\n\n".join(
            [f"{heading}\n\n{copy.no_pending}" for heading in headings] or [copy.no_pending]
        )
        content += " [https://bad-rbi.org.in/](https://bad-rbi.org.in/)"
        return io.BytesIO(json.dumps({
            "choices": [{
                "finish_reason": "stop",
                "message": {"content": content},
            }],
            "web_search": [
                {"title": "ನಿಯಂತ್ರಕರ ಸುತ್ತೋಲೆ", "link": "https://rbi.org.in/scripts/NotificationUser.aspx?Id=13140"},
                {"title": "आधिकारिक परिपत्र", "link": "https://www.sebi.gov.in/"},
                {"title": "监管公告", "link": "https://rbi.org.in/"},
                {"title": "偽サイト", "link": "https://bad-rbi.org.in/"},
                {"title": "Spoofed source", "link": "https://bad-rbi.org.in/"},
            ],
        }, ensure_ascii=False).encode("utf-8"))

    monkeypatch.setattr(qa.urllib.request, "urlopen", reply)
    return seen


@pytest.mark.parametrize(("question", "detected", "expected"), [
    ("What documents does a bank nominee need?", "english", "english"),
    ("बैंक खाते में नॉमिनी नहीं है, क्लेम कैसे करें?", "hindi", "hindi"),
    ("bank claim settle karne mein kitne din lagte hain?", "hinglish", "hinglish"),
    ("बँक खात्यात नॉमिनी नसेल तर क्लेम कसा करावा?", "marathi", "marathi"),
    ("வங்கி கணக்கில் நாமினி இல்லை என்றால் என்ன செய்வது?", "tamil", "tamil"),
    ("బ్యాంక్ ఖాతాలో నామినీ లేకపోతే ఏమి చేయాలి?", "telugu", "telugu"),
    ("ಬ್ಯಾಂಕ್ ಖಾತೆಯಲ್ಲಿ ನಾಮಿನಿ ಇಲ್ಲದಿದ್ದರೆ ಏನು ಮಾಡಬೇಕು?", "kannada", "kannada"),
    ("ব্যাংক অ্যাকাউন্টে নমিনি না থাকলে কী করব?", "bengali", "bengali"),
    ("બેંક ખાતામાં નોમિની ન હોય તો શું કરવું?", "gujarati", "gujarati"),
    ("മലയാളം അവകാശി", "malayalam", "english"),
])
def test_auto_reply_language(signed_in_claimant, question, detected, expected):
    response = signed_in_claimant.post("/qa/ask", json={"question": question, "response_language": "auto"})
    assert response.status_code == 200, response.text
    info = response.json()["retrieval_info"]
    assert info["detected_language"] == detected
    assert info["response_language"] == expected


@pytest.mark.parametrize(("language", "instruction"), [
    ("hindi", "Reply in Hindi using the Devanagari script."),
    ("kannada", "Reply in Kannada using the Kannada script."),
    ("hinglish", "Reply in natural, conversational Romanized Hinglish using the Latin script."),
])
def test_explicit_reply_controls_http_prompt_and_preserves_indic_sources(
    signed_in_claimant, zai_requests, language, instruction,
):
    response = signed_in_claimant.post("/qa/ask", json={
        "question": "What documents does a bank nominee need? PAN ABCDE1234F.",
        "response_language": language,
    })
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["mode"] == "llm_grounded"
    assert data["retrieval_info"]["detected_language"] == "english"
    assert data["retrieval_info"]["response_language"] == language
    request, = zai_requests
    prompt = request["messages"][0]["content"]
    assert instruction in prompt
    if language in NATIVE_SCRIPTS:
        assert "Translate the names of statutory documents too" in prompt
        assert "(AMFI Form-3), (Form 11), (Annex I-A)" in prompt
    else:
        assert "Succession Certificate, AMFI Form-3, Form 11, RBI, SEBI, IRDAI" in prompt
    assert "never output raw database enums" in prompt
    assert "ABCDE1234F" not in json.dumps(request)
    assert [source["title"] for source in data["web_sources"]] == ["ನಿಯಂತ್ರಕರ ಸುತ್ತೋಲೆ", "आधिकारिक परिपत्र"]
    assert "bad-rbi" not in data["answer_summary"]


def test_offline_reply_preserves_official_excerpt(signed_in_claimant):
    response = signed_in_claimant.post("/qa/ask", json={
        "question": "What documents are required for a registered nominee to claim a bank account?",
        "asset_class": "BANK_ACCOUNT",
        "response_language": "kannada",
        "use_web_search": False,
    })
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["mode"] == "pgvector_only"
    assert data["retrieval_info"]["response_language"] == "kannada"
    assert data["citations"][0]["source_url"].startswith("https://rbi.org.in/")
    assert data["answer_summary"] == f"ಅಧಿಕೃತ ಸುತ್ತೋಲೆಯ ಇಂಗ್ಲಿಷ್ ಆಯ್ದ ಭಾಗ ಕೆಳಗಿದೆ.\n\n{data['citations'][0]['content']}"


@pytest.mark.parametrize(("path", "payload"), [
    ("/qa/ask", {"question": "Bank nominee documents?", "response_language": "spanish"}),
    ("/workflows/1/explain", {"language": "spanish"}),
    ("/workflows/1/explain", {"language": "auto"}),
])
def test_invalid_language(signed_in_claimant, path, payload):
    assert signed_in_claimant.post(path, json=payload).status_code == 422


def test_walkthrough_rbac(make_client, signed_in_claimant):
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        outsider_login, _ = add_test_account(cur, "CLAIMANT", "Unrelated Walkthrough Claimant")
    path = "/workflows/1/explain"
    outside = make_client(outsider_login, "demo-only")
    owner = make_client("arjun.owner")
    for client, status in [(make_client(), 401), (owner, 403), (outside, 403), (signed_in_claimant, 200)]:
        response = client.post(path, json={})
        assert response.status_code == status, response.text
    assert outside.post("/auth/logout").status_code == 200
    assert owner.post("/auth/logout").status_code == 200
    assert signed_in_claimant.post("/workflows/999999/explain", json={}).status_code == 403


@pytest.mark.parametrize("language", SUPPORTED_LANGUAGES)
def test_offline_walkthrough_in_all_languages(signed_in_claimant, language):
    response = signed_in_claimant.post("/workflows/1/explain", json={"language": language})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["workflow_id"] == 1
    assert data["language"] == language
    assert data["mode"] == "template_fallback"
    copy = LANGUAGES[language]
    for heading in (*copy.headings, copy.waived, copy.handoff, copy.sources):
        assert f"**{heading}**" in data["explanation"]
    for title in (
        "Prepare the death certificate and claimant identification",
        "Succession certificate or probate (waived for registered nominee)",
    ):
        assert copy.checklist[title] in data["explanation"]
    assert copy.stages[1] in data["explanation"]
    assert copy.asset_types["BANK_ACCOUNT"] in data["explanation"]
    assert copy.claim_routes["NOMINEE"] in data["explanation"]
    assert copy.value_bands["UNDER_5L"] in data["explanation"]
    assert copy.minor.format(institution="HDFC Bank Ltd.") in data["explanation"]
    assert data["disclaimer"] == copy.disclaimer
    assert len(data["citations"]) == 2
    assert all(citation["asset_class"] == "BANK_ACCOUNT" for citation in data["citations"])
    assert all(qa._is_official_indian_url(citation["source_url"]) for citation in data["citations"])
    assert "IN_PROGRESS" not in data["explanation"]
    assert "estate" not in data["explanation"].lower()
    if language in NATIVE_SCRIPTS:
        assert native_script_quality(data["explanation"], language)[:3] == (0, 0, 0)
        assert native_script_quality(data["disclaimer"], language)[:3] == (0, 0, 0)


def test_llm_walkthrough_redacts_snapshot_and_only_writes_audit(signed_in_claimant, zai_requests, monkeypatch):
    original = claimant._read_workflow_snapshot

    def with_private_handoff(cur, workflow_id, claimant_id):
        workflow = original(cur, workflow_id, claimant_id)
        workflow["handoff_note"] = "Ask for Branch desk. PAN abcde1234f, Aadhaar 1234-5678-9012, account 721000000007 and Arjun Rao. Ask about Rohan's share."
        workflow["dispute_note"] = "Contact meera@example.com or 9876543210."
        return workflow

    before = signed_in_claimant.get("/workflows/1").json()
    monkeypatch.setattr(claimant, "_read_workflow_snapshot", with_private_handoff)
    response = signed_in_claimant.post("/workflows/1/explain", json={"language": "hindi"})
    assert response.status_code == 200, response.text
    assert response.json()["mode"] == "llm_grounded"
    request, = zai_requests
    assert "tools" not in request
    system, snapshot, user = [message["content"] for message in request["messages"]]
    assert "Reply in Hindi using the Devanagari script." in system
    assert "Translate the names of statutory documents too" in system
    assert "official form codes in parentheses" in user
    assert "do not infer that the institution verified eligibility" in user
    assert all(f"**{heading}**" in user for heading in LANGUAGES["hindi"].headings)
    assert '"asset type": "बैंक खाता"' in snapshot
    assert '"claim route": "पंजीकृत नामित व्यक्ति"' in snapshot
    assert '"stage": "प्रक्रिया में"' in snapshot
    assert all(private not in snapshot for private in (
        "abcde1234f", "1234-5678-9012", "721000000007", "Arjun Rao", "Rohan",
        "meera@example.com", "9876543210",
    ))
    assert "[REDACTED_PAN]" in snapshot and "[REDACTED_ID]" in snapshot
    assert "XXXX-XXXX-0007" in snapshot and "[REDACTED_EMAIL]" in snapshot
    assert '"released document count": 2' in snapshot
    assert '"minor": true' in snapshot
    assert '"status": "Waived"' in snapshot

    monkeypatch.setattr(claimant, "_read_workflow_snapshot", original)
    after = signed_in_claimant.get("/workflows/1").json()
    audit = after.pop("recent_activity")[0]
    assert {key: audit[key] for key in ("action", "target_type", "target_ref")} == {
        "action": "WORKFLOW_EXPLAINED", "target_type": "WORKFLOW", "target_ref": "1",
    }
    before.pop("recent_activity")
    assert before == after


def test_llm_connection_failure_uses_localized_fallback(signed_in_claimant, monkeypatch):
    monkeypatch.setattr(qa, "ZAI_API_KEY", "unit-test-key")

    def unavailable(req, timeout):
        raise urllib.error.URLError("service unavailable")

    monkeypatch.setattr(qa.urllib.request, "urlopen", unavailable)
    response = signed_in_claimant.post("/workflows/1/explain", json={"language": "tamil"})
    assert response.status_code == 200, response.text
    assert response.json()["mode"] == "template_fallback"
    assert "**அடுத்து என்ன செய்வது**" in response.json()["explanation"]


def test_incomplete_walkthrough_uses_fallback(signed_in_claimant, monkeypatch):
    monkeypatch.setattr(qa, "ZAI_API_KEY", "unit-test-key")

    def partial_reply(req, timeout):
        return io.BytesIO(b'{"choices":[{"finish_reason":"length","message":{"content":"Partial answer"}}]}')

    monkeypatch.setattr(qa.urllib.request, "urlopen", partial_reply)
    response = signed_in_claimant.post("/workflows/1/explain", json={"language": "hindi"})
    assert response.status_code == 200, response.text
    assert response.json()["mode"] == "template_fallback"
    assert "Partial answer" not in response.json()["explanation"]


MIXED_ANSWER = "1. Claim और स्थिति\n- Claim route: Nominee — स्टेज: In progress\n- pending items"


@pytest.mark.parametrize(("language", "answer", "expected"), [
    ("hindi", MIXED_ANSWER, True),
    ("kannada", "ನಿಮ್ಮ ದಾಖಲೆಗಳನ್ನು ಸಿದ್ಧಪಡಿಸಿ. మీ ఖాతా", True),
    ("hindi", "HDFC Bank से पूछें कि कौन से दस्तावेज़ चाहिए। RBI का प्रपत्र देखें (AMFI Form-3)।", False),
    ("kannada", "HDFC Bank ಬಳಿ ದಾಖಲೆಗಳನ್ನು ನೀಡಿ. RBI ಸುತ್ತೋಲೆಯನ್ನು ನೋಡಿ (AMFI Form-3).", False),
    ("tamil", "HDFC Bank இடம் ஆவணங்களைச் சமர்ப்பியுங்கள். RBI சுற்றறிக்கையைப் பாருங்கள் (AMFI Form-3).", False),
    ("marathi", "आवश्यक कागदपत्रे बँकेकडे सादर करा.", False),
    ("telugu", "బ్యాంకు వద్ద దరఖాస్తు పత్రం తీసుకోండి.", False),
    ("bengali", "ব্যাংকের কাছে আবেদনপত্র চান।", False),
    ("gujarati", "બેંક પાસેથી અરજીપત્રક માગો.", False),
    ("hinglish", MIXED_ANSWER, False),
    ("english", MIXED_ANSWER, False),
])
def test_native_script_rewrite_detection(language, answer, expected):
    assert needs_native_script_rewrite(answer, language) is expected


@pytest.mark.parametrize("path", ["/qa/ask", "/workflows/1/explain"])
def test_mixed_answer_triggers_one_rewrite(monkeypatch, signed_in_claimant, path):
    monkeypatch.setattr(qa, "ZAI_API_KEY", "unit-test-key")
    copy = LANGUAGES["hindi"]
    rewritten = "\n\n".join(f"**{heading}**\n\n{copy.no_pending}" for heading in copy.headings)
    requests = []

    def reply(req, timeout):
        requests.append(json.loads(req.data))
        content = MIXED_ANSWER if len(requests) == 1 else rewritten
        return io.BytesIO(json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": content}}],
        }).encode())

    monkeypatch.setattr(qa.urllib.request, "urlopen", reply)
    if path == "/qa/ask":
        payload = {"question": "Which documents does a nominee need?", "response_language": "hindi"}
        answer_key = "answer_summary"
    else:
        payload = {"language": "hindi"}
        answer_key = "explanation"
    response = signed_in_claimant.post(path, json=payload)
    assert response.status_code == 200, response.text
    assert response.json()[answer_key] == rewritten
    assert response.json()["mode"] == "llm_grounded"
    first, correction = requests
    assert len(correction["messages"]) == len(first["messages"]) + 2
    assert correction["messages"][-2] == {"role": "assistant", "content": MIXED_ANSWER}
    assert "natural Hindi using only the Devanagari script" in correction["messages"][-1]["content"]
    assert "tools" not in correction


def test_unimproved_rewrite_keeps_original(monkeypatch):
    monkeypatch.setattr(qa, "ZAI_API_KEY", "unit-test-key")
    replies = iter([MIXED_ANSWER, "stage pending claim route nominee owner note"])

    def reply(req, timeout):
        return io.BytesIO(json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": next(replies)}}],
        }).encode())

    monkeypatch.setattr(qa.urllib.request, "urlopen", reply)
    answer, _ = qa._call_zai_chat("Which documents are required?", "", [], [], False, "hindi")
    assert answer == MIXED_ANSWER
    assert next(replies, None) is None


def test_wrong_script_rewrite_accepts_clean_proper_noun(monkeypatch):
    monkeypatch.setattr(qa, "ZAI_API_KEY", "unit-test-key")
    drifted = "ನಿಮ್ಮ ದಾಖಲೆಗಳನ್ನು ಸಿದ್ಧಪಡಿಸಿ. మీ ఖాతా"
    fixed = (
        "Jayanagar ಶಾಖೆಯಲ್ಲಿ ನಿಮ್ಮ ಮರಣ ಪ್ರಮಾಣಪತ್ರ, ಗುರುತಿನ ದಾಖಲೆಗಳು, "
        "ನಾಮನಿರ್ದೇಶನ ವಿವರಗಳು ಮತ್ತು ಬ್ಯಾಂಕ್ ಅರ್ಜಿ ನಮೂನೆಯನ್ನು ಸಲ್ಲಿಸಿ."
    )
    replies = iter([drifted, fixed])

    def reply(req, timeout):
        return io.BytesIO(json.dumps({
            "choices": [{"finish_reason": "stop", "message": {"content": next(replies)}}],
        }).encode())

    monkeypatch.setattr(qa.urllib.request, "urlopen", reply)
    answer, _ = qa._call_zai_chat("Which documents are required?", "", [], [], False, "kannada")
    assert answer == fixed
    assert next(replies, None) is None


def test_transcribe_requires_auth(make_client):
    response = make_client().post("/qa/transcribe", files={"audio": ("voice.wav", b"", "audio/wav")})
    assert response.status_code == 401


@pytest.mark.parametrize(("filename", "audio", "message"), [
    ("voice.wav", b"", "empty"),
    ("voice.wav", b"RIFF\x05\x00\x00\x00WAVEjunk", "not readable audio"),
    ("voice.wav", b"not a recording", "not readable audio"),
    ("voice.txt", b"RIFF\x05\x00\x00\x00WAVEjunk", "not readable audio"),
    ("voice.wav", b"x" * (qa.MAX_AUDIO_UPLOAD_BYTES + 1), "upload limit"),
])
def test_transcribe_rejects_bad_uploads(signed_in_claimant, filename, audio, message):
    response = signed_in_claimant.post("/qa/transcribe", files={"audio": (filename, audio, "audio/wav")})
    assert response.status_code == 422, response.text
    assert message in response.json()["detail"]


def test_transcribe_silent_audio(signed_in_claimant):
    import wave

    buf = io.BytesIO()
    with wave.open(buf, "wb") as recording:
        recording.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        recording.writeframes(b"\x00\x00" * 16000)
    response = signed_in_claimant.post(
        "/qa/transcribe", data={"language": "english"}, files={"audio": ("silence.wav", buf.getvalue(), "audio/wav")},
    )
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == "No speech detected in the recording. Try speaking closer to the microphone."


def test_transcribe_real_speech(signed_in_claimant, tmp_path):
    say, converter = shutil.which("say"), shutil.which("afconvert")
    if not say or not converter:
        pytest.skip("macOS say and afconvert are needed to synthesize the test recording")
    original, recording = tmp_path / "nominee.aiff", tmp_path / "nominee.wav"
    sentence = "The nominee should bring a death certificate and proof of identity to the bank."
    subprocess.run([say, "-v", "Samantha", "-r", "160", "-o", str(original), sentence], check=True, timeout=30)
    subprocess.run([converter, "-f", "WAVE", "-d", "LEI16@16000", str(original), str(recording)], check=True, timeout=30)
    with recording.open("rb") as audio:
        response = signed_in_claimant.post(
            "/qa/transcribe", data={"language": "auto"}, files={"audio": ("nominee.wav", audio, "audio/wav")},
        )
    assert response.status_code == 200, response.text
    result = response.json()
    transcript = result["text"].lower()
    assert all(term in transcript for term in ("nominee", "death certificate", "proof of identity", "bank"))
    assert result["detected_language"] == "en"
    assert 0 < result["language_probability"] <= 1
    assert result["duration_seconds"] > 0
    with psycopg.connect(PG_DSN) as conn, conn.cursor() as cur:
        cur.execute("""
            SELECT 1 FROM audit_event
            WHERE action = 'VOICE_QUERY_TRANSCRIBED' AND target_type = 'GUIDANCE_SOURCE' AND target_ref = 'whisper'
        """)
        assert cur.fetchone()


def test_whisper_language_selection_folds_urdu_into_hindi():
    from legacyledger.nlp.speech import _pick_supported_language

    # Even if Whisper ranks Urdu #1 above English and Hindi, Urdu folds into Hindi (Devanagari).
    code, prob = _pick_supported_language([("ur", 0.52), ("en", 0.25), ("hi", 0.20), ("ar", 0.03)])
    assert code == "hi"
    assert round(prob, 2) == 0.72

    # Unrelated languages (e.g., Arabic/Russian) are excluded in favor of supported languages.
    code2, _ = _pick_supported_language([("ar", 0.60), ("kn", 0.30), ("en", 0.10)])
    assert code2 == "kn"
