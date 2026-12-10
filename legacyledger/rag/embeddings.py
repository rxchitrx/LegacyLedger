import hashlib
import logging
import math
import re
from pathlib import Path
from threading import Lock
from typing import Literal

from legacyledger.config import EMBEDDING_BACKEND, EMBEDDING_CACHE_DIR, EMBEDDING_MODEL

VECTOR_DIM = 384
_DEFAULT_MODEL = "intfloat/multilingual-e5-small"
_DEFAULT_REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
_BATCH_SIZE = 16
_LOCK = Lock()
_backend = None
_log = logging.getLogger(__name__)
Mode = Literal["query", "passage"]

_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "have", "has", "had", "not", "but", "can", "will", "into", "what", "how",
    "when", "where", "which", "does", "should", "must", "about", "under",
}


def hash_embedding(text: str) -> list[float]:
    """
    Deterministic L2-normalized 384-dim feature-hashed embedding over words,
    word bigrams, and character 3-grams so pgvector cosine similarity works
    offline with zero model-download latency.
    """
    vec = [0.0] * VECTOR_DIM
    tokens = [t for t in re.findall(r"[a-z0-9]+", text.lower()) if len(t) > 1 and t not in _STOPWORDS]
    if not tokens:
        return vec

    features: list[tuple[str, float]] = []
    for tok in tokens:
        features.append((f"w:{tok}", 2.0))
        if len(tok) >= 4:
            for i in range(len(tok) - 2):
                features.append((f"c:{tok[i:i+3]}", 0.5))
    for i in range(len(tokens) - 1):
        features.append((f"b:{tokens[i]}_{tokens[i+1]}", 1.5))

    for feat, weight in features:
        digest = hashlib.blake2b(feat.encode("utf-8"), digest_size=8).digest()
        idx = int.from_bytes(digest[:4], "little") % VECTOR_DIM
        sign = 1.0 if (digest[4] & 1) == 0 else -1.0
        vec[idx] += sign * weight

    norm = math.sqrt(sum(v * v for v in vec))
    if norm > 0:
        vec = [round(v / norm, 6) for v in vec]
    return vec


class _OnnxEmbedder:
    def __init__(self) -> None:
        import onnxruntime as ort
        from huggingface_hub import hf_hub_download
        from huggingface_hub.errors import LocalEntryNotFoundError
        from tokenizers import Tokenizer

        def download(filename: str, revision: str | None) -> str:
            options = {"revision": revision, "cache_dir": EMBEDDING_CACHE_DIR}
            try:
                return hf_hub_download(EMBEDDING_MODEL, filename, local_files_only=True, **options)
            except LocalEntryNotFoundError:
                return hf_hub_download(EMBEDDING_MODEL, filename, **options)

        revision = _DEFAULT_REVISION if EMBEDDING_MODEL == _DEFAULT_MODEL else None
        tokenizer_path = download("tokenizer.json", revision)
        revision = Path(tokenizer_path).parent.name
        self.space = f"{EMBEDDING_MODEL}@{revision}"
        self.tokenizer = Tokenizer.from_file(tokenizer_path)
        self.tokenizer.enable_truncation(max_length=512)
        self.tokenizer.enable_padding(pad_id=self.tokenizer.token_to_id("<pad>"), pad_token="<pad>")

        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        self.session = ort.InferenceSession(
            download("onnx/model.onnx", revision),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.input_names = {input_.name for input_ in self.session.get_inputs()}
        hidden = next((output for output in self.session.get_outputs() if output.name == "last_hidden_state"), None)
        if hidden is None or len(hidden.shape) != 3 or hidden.shape[-1] != VECTOR_DIM:
            raise ValueError(f"Expected last_hidden_state with {VECTOR_DIM} embedding dimensions")

    def embed_batch(self, texts: list[str], mode: Mode) -> list[list[float]]:
        import numpy as np

        encodings = self.tokenizer.encode_batch([f"{mode}: {text}" for text in texts])
        mask = np.asarray([item.attention_mask for item in encodings], dtype=np.int64)
        inputs = {
            "input_ids": np.asarray([item.ids for item in encodings], dtype=np.int64),
            "attention_mask": mask,
        }
        if "token_type_ids" in self.input_names:
            inputs["token_type_ids"] = np.asarray([item.type_ids for item in encodings], dtype=np.int64)
        hidden, = self.session.run(["last_hidden_state"], inputs)

        mean = (hidden * mask[..., None].astype(hidden.dtype)).sum(axis=1) / mask.sum(axis=1, keepdims=True)
        return (mean / np.linalg.norm(mean, axis=1, keepdims=True)).tolist()


def _get_backend() -> _OnnxEmbedder | Literal["hash"]:
    global _backend
    if _backend is None:
        with _LOCK:
            if _backend is None:
                if EMBEDDING_BACKEND not in {"auto", "onnx", "hash"}:
                    raise ValueError("EMBEDDING_BACKEND must be auto, onnx, or hash")
                if EMBEDDING_BACKEND == "hash":
                    _backend = "hash"
                else:
                    try:
                        _backend = _OnnxEmbedder()
                    except Exception:
                        if EMBEDDING_BACKEND == "onnx":
                            raise
                        _log.warning("ONNX initialization failed; using legacy hash embeddings", exc_info=True)
                        _backend = "hash"
    return _backend


def embedding_backend_info() -> dict:
    backend = _get_backend()
    if backend == "hash":
        return {"backend": "hash", "model": "legacy-feature-hash", "dimensions": VECTOR_DIM}
    return {"backend": "onnx", "model": EMBEDDING_MODEL, "dimensions": VECTOR_DIM}


def neural_embedding_space() -> str | None:
    backend = _get_backend()
    return None if backend == "hash" else backend.space


def embed_texts(texts: list[str], *, mode: Mode = "passage") -> list[list[float]]:
    if not texts:
        return []
    backend = _get_backend()
    if backend == "hash":
        return [hash_embedding(text) for text in texts]

    vectors = []
    for offset in range(0, len(texts), _BATCH_SIZE):
        vectors.extend(backend.embed_batch(texts[offset:offset + _BATCH_SIZE], mode))
    return vectors


def embed_text(text: str, *, mode: Mode = "passage") -> list[float]:
    return embed_texts([text], mode=mode)[0]


def to_pgvector_literal(vec: list[float]) -> str:
    return "[" + ",".join(f"{v:.6f}" for v in vec) + "]"
