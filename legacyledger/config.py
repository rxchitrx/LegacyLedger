import os
from dotenv import load_dotenv

load_dotenv()

PG_DSN = os.getenv("PG_DSN", "postgresql://legacy:legacy_dev_password@localhost:5432/legacyledger")
MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017/")
HMAC_KEY = os.getenv("HMAC_KEY", "demo_local_hmac_key")
VAULT_KEY = os.getenv("VAULT_KEY", "")
SESSION_TTL_HOURS = int(os.getenv("SESSION_TTL_HOURS", "24"))
COOKIE_NAME = "ll_session"
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
