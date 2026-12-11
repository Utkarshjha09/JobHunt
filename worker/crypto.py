"""AES-256-GCM, same format as server/src/crypto.ts: "v1:" + base64(iv | ciphertext | tag)."""
from __future__ import annotations

import base64
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def _key() -> bytes:
    k = bytes.fromhex(os.environ["ENCRYPTION_KEY"])
    if len(k) != 32:
        raise RuntimeError("ENCRYPTION_KEY must be 64 hex characters")
    return k


def decrypt(blob: str | None) -> str | None:
    if not blob:
        return None
    raw = base64.b64decode(blob.removeprefix("v1:"))
    return AESGCM(_key()).decrypt(raw[:12], raw[12:], None).decode()


def encrypt(plain: str) -> str:
    iv = os.urandom(12)
    return "v1:" + base64.b64encode(iv + AESGCM(_key()).encrypt(iv, plain.encode(), None)).decode()
