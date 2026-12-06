import base64
import hashlib
import os
import uuid
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from legacyledger.config import VAULT_DIR, VAULT_KEY


def _load_key() -> bytes:
    if not VAULT_KEY:
        raise RuntimeError("VAULT_KEY is not set in .env (expected 32-byte base64 key)")
    try:
        raw = base64.b64decode(VAULT_KEY)
    except Exception as exc:
        raise RuntimeError("VAULT_KEY must be valid base64") from exc
    if len(raw) != 32:
        raise RuntimeError(f"VAULT_KEY must decode to 32 bytes for AES-256-GCM (got {len(raw)})")
    return raw


def encrypt_and_store(plaintext: bytes) -> dict:
    """Encrypts bytes with AES-256-GCM using a fresh 12-byte nonce per upload (ADR 0017)."""
    key = _load_key()
    VAULT_DIR.mkdir(parents=True, exist_ok=True)

    vault_object_id = f"vault_{uuid.uuid4().hex}"
    nonce = os.urandom(12)
    aad = vault_object_id.encode("utf-8")
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, aad)

    target_path = VAULT_DIR / f"{vault_object_id}.bin"
    target_path.write_bytes(nonce + ciphertext)
    os.chmod(target_path, 0o600)

    return {
        "vault_object_id": vault_object_id,
        "sha256": hashlib.sha256(plaintext).hexdigest(),
        "size_bytes": len(plaintext),
        "encryption": "AES-256-GCM",
    }


def read_and_decrypt(vault_object_id: str) -> bytes:
    """Reads and authenticates ciphertext from the local vault."""
    key = _load_key()
    target_path = VAULT_DIR / f"{vault_object_id}.bin"
    if not target_path.exists():
        raise FileNotFoundError(f"Vault object not found: {vault_object_id}")

    blob = target_path.read_bytes()
    nonce, ciphertext = blob[:12], blob[12:]
    aad = vault_object_id.encode("utf-8")
    return AESGCM(key).decrypt(nonce, ciphertext, aad)


def delete_object(vault_object_id: str) -> None:
    """Compensating cleanup helper if a downstream DB write fails."""
    target_path = VAULT_DIR / f"{vault_object_id}.bin"
    if target_path.exists():
        target_path.unlink()
