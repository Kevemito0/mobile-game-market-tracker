"""Chinese -> English machine translation, cached in the database (migration 0008).

Free and offline: an Argos Translate model (OPUS-MT based, zh->en) run with CTranslate2 and
SentencePiece. No paid or online translation service is called. Every result is stored as a
*machine* translation with the engine name; official English names come from English App Store
listings and are never replaced by a machine translation (see the app_names_en view).

    python -m tracker translate --model-dir models/translate-zh_en   # needs SUPABASE_* env vars
"""
from __future__ import annotations

import glob
import json
import logging
import os
import re

log = logging.getLogger("tracker")

_SENTENCE_END = re.compile(r"(?<=[。！？!?；;\n])")


def split_sentences(text: str, max_len: int = 200) -> list[str]:
    """Splits on Chinese and Latin sentence ends; very long pieces are cut, never dropped."""
    out = []
    for part in _SENTENCE_END.split(text):
        part = part.strip()
        while len(part) > max_len:
            out.append(part[:max_len])
            part = part[max_len:]
        if part:
            out.append(part)
    return out


class ArgosEngine:
    """An unpacked .argosmodel package: <dir>/model (CTranslate2) and <dir>/sentencepiece.model."""

    def __init__(self, model_dir: str):
        import ctranslate2            # only needed for translation runs
        import sentencepiece

        root = self._find_root(model_dir)
        meta = {}
        if os.path.exists(os.path.join(root, "metadata.json")):
            with open(os.path.join(root, "metadata.json"), encoding="utf-8") as fh:
                meta = json.load(fh)
        if (meta.get("from_code"), meta.get("to_code")) not in ((None, None), ("zh", "en")):
            raise ValueError(f"model is {meta.get('from_code')}->{meta.get('to_code')}, not zh->en")
        self.sp = sentencepiece.SentencePieceProcessor(model_file=os.path.join(root, "sentencepiece.model"))
        self.translator = ctranslate2.Translator(os.path.join(root, "model"), device="cpu")
        self.name = f"argos-translate zh-en {meta.get('package_version', '?')} (ctranslate2, offline)"

    @staticmethod
    def _find_root(model_dir: str) -> str:
        hits = glob.glob(os.path.join(model_dir, "**", "sentencepiece.model"), recursive=True)
        if not hits:
            raise FileNotFoundError(f"no sentencepiece.model under {model_dir}")
        return os.path.dirname(hits[0])

    def translate(self, texts: list[str]) -> list[str]:
        pieces, owner = [], []
        for i, t in enumerate(texts):
            for s in split_sentences(t):
                pieces.append(s)
                owner.append(i)
        if not pieces:
            return ["" for _ in texts]
        tokens = [self.sp.encode(p, out_type=str) for p in pieces]
        results = self.translator.translate_batch(tokens, max_batch_size=32, beam_size=2)
        out = [[] for _ in texts]
        for i, r in zip(owner, results):
            out[i].append(detokenize(r.hypotheses[0]))
        return [" ".join(x).strip() for x in out]


def detokenize(pieces: list[str]) -> str:
    """SentencePiece pieces -> text: '▁' marks a word start."""
    return "".join(pieces).replace("\u2581", " ").strip()


def clean(src: str, tgt: str, kind: str = "description") -> str | None:
    """Rejects empty output and output that is still mostly Chinese (an untranslated echo).
    Names and labels lose sentence punctuation and decoration the model adds."""
    tgt = re.sub(r"\s+", " ", (tgt or "").replace("\u2581", " ")).strip()
    if kind in ("name", "label"):
        tgt = tgt.strip("♪ \"'").rstrip(".。").strip()
    if not tgt:
        return None
    cjk = len(re.findall(r"[\u3400-\u9fff]", tgt))
    if cjk > max(2, len(tgt) * 0.3):
        return None
    return tgt


def run(store, engine, limit: int = 500, batch: int = 40) -> dict:
    """Translates what the database queue lists and stores the results. Returns counts."""
    queue = store.rpc("translation_queue", {"limit": limit}) or []
    done = skipped = 0
    for i in range(0, len(queue), batch):
        chunk = queue[i:i + batch]
        outs = engine.translate([q["text"] for q in chunk])
        rows = []
        for q, t in zip(chunk, outs):
            t = clean(q["text"], t, q.get("kind", "description"))
            if t is None:
                skipped += 1
                continue
            rows.append({"src_text": q["text"], "tgt_text": t, "kind": q["kind"]})
        if rows:
            store.rpc("store_translations", {"engine": engine.name, "rows": rows})
            done += len(rows)
        for r in rows[:3]:
            log.info("  %s -> %s", r["src_text"][:40].replace("\n", " "), r["tgt_text"][:60])
    cache = None
    if done:
        # names shown in the dashboard are precomputed (migration 0013): rebuild them now
        try:
            cache = store.rpc("refresh_dashboard_cache", {})
        except Exception as e:  # noqa: BLE001 - an older database without the function
            log.warning("could not refresh the dashboard cache: %s", e)
    return {"queued": len(queue), "stored": done, "rejected_output": skipped, "engine": engine.name, "cache": cache}
