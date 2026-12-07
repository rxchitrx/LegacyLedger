import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent

PG_DSN = os.getenv("PG_DSN", "postgresql://legacy:legacy_dev_password@localhost:5432/legacyledger")
MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017/")
HMAC_KEY = os.getenv("HMAC_KEY", "demo_local_hmac_key")
VAULT_KEY = os.getenv("VAULT_KEY", "")
VAULT_DIR = Path(os.getenv("VAULT_DIR", str(BASE_DIR / "vault_data")))
VETO_WINDOW_SECONDS = max(1, int(os.getenv("VETO_WINDOW_SECONDS", "120")))
DEMO_AUTO_VERIFY = os.getenv("DEMO_AUTO_VERIFY", "true").lower() == "true"
LAPSE_DAYS = int(os.getenv("LAPSE_DAYS", "180"))
SESSION_TTL_HOURS = int(os.getenv("SESSION_TTL_HOURS", "24"))
COOKIE_NAME = "ll_session"
ZAI_API_KEY = os.getenv("ZAI_API_KEY", "").strip()
ZAI_BASE_URL = os.getenv("ZAI_BASE_URL", "https://api.z.ai/api/paas/v4/chat/completions").strip()
ZAI_MODEL = os.getenv("ZAI_MODEL", "glm-5.3-flash").strip()
ZAI_WEB_SEARCH = os.getenv("ZAI_WEB_SEARCH", "true").lower() == "true"
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
