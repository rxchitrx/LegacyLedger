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
EMBEDDING_BACKEND = os.getenv("EMBEDDING_BACKEND", "auto").strip().lower()
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "intfloat/multilingual-e5-small").strip()
EMBEDDING_CACHE_DIR = os.getenv("EMBEDDING_CACHE_DIR", "").strip() or None
ZAI_API_KEY = os.getenv("ZAI_API_KEY", "").strip()
ZAI_BASE_URL = os.getenv("ZAI_BASE_URL", "https://api.z.ai/api/paas/v4/chat/completions").strip()
ZAI_MODEL = os.getenv("ZAI_MODEL", "glm-5.3-flash").strip()
ZAI_WEB_SEARCH = os.getenv("ZAI_WEB_SEARCH", "true").lower() == "true"
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
LOGIN_RATE_LIMIT_MAX = max(1, int(os.getenv("LOGIN_RATE_LIMIT_MAX", "5")))
LOGIN_RATE_LIMIT_WINDOW_SECONDS = max(1, int(os.getenv("LOGIN_RATE_LIMIT_WINDOW_SECONDS", "300")))
PG_POOL_MAX_SIZE = max(1, int(os.getenv("PG_POOL_MAX_SIZE", "10")))
ALERT_SMTP_HOST = os.getenv("ALERT_SMTP_HOST", "").strip()
ALERT_SMTP_PORT = int(os.getenv("ALERT_SMTP_PORT", "587"))
ALERT_SMTP_USER = os.getenv("ALERT_SMTP_USER", "")
ALERT_SMTP_PASSWORD = os.getenv("ALERT_SMTP_PASSWORD", "")
ALERT_SMTP_FROM = os.getenv("ALERT_SMTP_FROM", "no-reply@legacyledger.local")
ALERT_SMTP_USE_TLS = os.getenv("ALERT_SMTP_USE_TLS", "true").lower() == "true"
ALERT_WEBHOOK_URL = os.getenv("ALERT_WEBHOOK_URL", "").strip()
ALERT_TIMEOUT_SECONDS = max(1, int(os.getenv("ALERT_TIMEOUT_SECONDS", "5")))
APP_PUBLIC_URL = os.getenv("APP_PUBLIC_URL", "http://localhost:5173").rstrip("/")
WHISPER_MODEL = os.getenv("WHISPER_MODEL", "small").strip()
WHISPER_COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8").strip()
WHISPER_CACHE_DIR = os.getenv("WHISPER_CACHE_DIR", "").strip() or None
MAX_AUDIO_UPLOAD_BYTES = int(os.getenv("MAX_AUDIO_UPLOAD_BYTES", str(10 * 1024 * 1024)))
