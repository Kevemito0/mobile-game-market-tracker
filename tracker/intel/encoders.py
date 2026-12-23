"""Text encoders. Production: Sentence Transformers paraphrase-multilingual-MiniLM-L12-v2 (open
source, Apache-2.0, 384 dimensions, 50+ languages, CPU). Tests: a deterministic hashing encoder."""
from __future__ import annotations

import hashlib
import re

import numpy as np

DEFAULT_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
DIM = 384


class SentenceEncoder:
    def __init__(self, model_name: str = DEFAULT_MODEL, batch_size: int = 64):
        from sentence_transformers import SentenceTransformer   # imported only where the model runs
        self.name = model_name.split("/")[-1]
        self.model = SentenceTransformer(model_name, device="cpu")
        self.batch_size = batch_size

    def encode(self, texts: list[str]) -> np.ndarray:
        if not texts:
            return np.zeros((0, DIM), dtype=np.float32)
        return self.model.encode(texts, batch_size=self.batch_size, normalize_embeddings=True,
                                 convert_to_numpy=True, show_progress_bar=False).astype(np.float32)


class HashEncoder:
    """Bag of hashed words and character trigrams. Similar texts share words, so tests can check
    the pipeline end to end; it is not a language model and never runs in production."""
    name = "hash-bow-384"

    def encode(self, texts: list[str]) -> np.ndarray:
        out = np.zeros((len(texts), DIM), dtype=np.float32)
        for i, t in enumerate(texts):
            toks = re.findall(r"\w+", t.lower())
            feats = toks + [w[j:j + 3] for w in toks for j in range(max(1, len(w) - 2))]
            for f in feats:
                h = int.from_bytes(hashlib.md5(f.encode()).digest()[:4], "little")
                out[i, h % DIM] += 1.0 if (h >> 31) & 1 else -1.0
            n = np.linalg.norm(out[i])
            if n:
                out[i] /= n
        return out
