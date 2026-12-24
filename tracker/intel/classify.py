"""Attribute suggestions from a game's description. Three methods, each stored separately:

keyword             a listed phrase occurs in the store text; score = number of distinct phrases.
zero_shot           cosine similarity between description passages and the attribute's
                    descriptions; score = best raw similarity. Not a probability: it is only
                    suggested when it is well above that attribute's median over all games.
trained_classifier  logistic regression per attribute on game embeddings, trained only on
                    manually verified examples, with Platt-scaled (sigmoid) probabilities from
                    cross-validation; only for attributes with enough verified examples.

No method ever approves anything: suggestions wait for review (docs/INTELLIGENCE.md).
"""
from __future__ import annotations

import warnings
from dataclasses import dataclass

import numpy as np

from .text import keyword_hits, trim

# scipy/sklearn version mismatch notice from LogisticRegression (lbfgs "iprint"); harmless
warnings.filterwarnings("ignore", message="Unknown solver options")

NO_KEYWORD_DIMS = {"genre"}      # genre comes from the store


@dataclass
class Attr:
    key: str
    dimension: str
    label: str
    parent: str | None
    prompts: list[str]
    keywords: list[str]
    multi: bool


def attrs_from(taxonomy: list[dict]) -> list[Attr]:
    return [Attr(t["key"], t["dimension"], t["label"], t.get("parent"), list(t.get("prompts") or []),
                 list(t.get("keywords") or []), bool(t.get("multi", True))) for t in taxonomy]


class PromptBank:
    """Embeddings of every attribute description, encoded once per run."""

    def __init__(self, attrs: list[Attr], encoder):
        self.attrs = [a for a in attrs if a.prompts]
        texts, owner = [], []
        for i, a in enumerate(self.attrs):
            for p in a.prompts:
                texts.append(p)
                owner.append(i)
        self.texts = texts
        self.owner = np.array(owner)
        self.emb = encoder.encode(texts) if texts else np.zeros((0, 384), dtype=np.float32)

    def place(self, j: int) -> int:
        """Position of prompt j within its own attribute's list."""
        return j - int(np.searchsorted(self.owner, self.owner[j]))

    def scores(self, chunk_emb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Per attribute: best similarity, index of the passage and of the prompt that gave it."""
        n = len(self.attrs)
        if chunk_emb.shape[0] == 0 or n == 0:
            return np.full(n, -1.0), np.zeros(n, int), np.zeros(n, int)
        sim = chunk_emb @ self.emb.T                        # passages x prompts
        best_chunk = sim.argmax(axis=0)
        per_prompt = sim.max(axis=0)
        best = np.full(n, -1.0)
        which_prompt = np.zeros(n, int)
        for j, i in enumerate(self.owner):
            if per_prompt[j] > best[i]:
                best[i] = per_prompt[j]
                which_prompt[i] = j
        return best, best_chunk[which_prompt], which_prompt


def attr_stats(score_matrix: np.ndarray, bank: PromptBank) -> dict[str, dict]:
    """Median and 90th percentile of each attribute's best similarity over many games."""
    out = {}
    for i, a in enumerate(bank.attrs):
        col = score_matrix[:, i]
        out[a.key] = {"median": float(np.median(col)), "p90": float(np.percentile(col, 90)), "n": int(len(col))}
    return out


def zero_shot(app_id: int, scores, chunk_idx, prompt_idx, chunk_texts: list[str], bank: PromptBank,
              stats: dict, cfg: dict, source: str, model_version: str) -> list[dict]:
    lo = float(cfg.get("zero_shot_min_similarity", 0.30))
    margin = float(cfg.get("zero_shot_min_margin", 0.08))
    per_dim = int(cfg.get("zero_shot_max_per_dimension", 4))
    cands: dict[str, list] = {}
    for i, a in enumerate(bank.attrs):
        st = stats.get(a.key)
        if st is None:
            continue
        s = float(scores[i])
        lift = s - float(st["median"])
        if s >= lo and lift >= margin:
            cands.setdefault(a.dimension, []).append((lift, s, i))
    rows = []
    for dim, items in cands.items():
        items.sort(reverse=True)
        keep = items[: (per_dim if bank.attrs[items[0][2]].multi else 1)]
        for lift, s, i in keep:
            a = bank.attrs[i]
            # the sentence shown as evidence is put together by the view intel_game_attributes (0029)
            rows.append({"app_id": app_id, "attr_key": a.key, "method": "zero_shot", "model_version": model_version,
                         "score": round(s, 4), "calibrated_confidence": None, "source": source,
                         "passage": int(chunk_idx[i]), "prompt": bank.place(int(prompt_idx[i]))})
    return rows


def passages(app_id: int, rows: list[dict], chunk_texts: list[str]) -> list[dict]:
    """The passages the zero-shot rows point to, each once."""
    return [{"app_id": app_id, "n": n, "body": trim(chunk_texts[n], 220)} for n in sorted({r["passage"] for r in rows if "passage" in r})]


def keywords(app_id: int, text: str, attrs: list[Attr], source: str, model_version: str) -> list[dict]:
    rows = []
    for a in attrs:
        if a.dimension in NO_KEYWORD_DIMS or not a.keywords:
            continue
        hits = keyword_hits(text, a.keywords)
        if not hits:
            continue
        kws = ", ".join(f"“{k}”" for k, _ in hits[:4])
        rows.append({"app_id": app_id, "attr_key": a.key, "method": "keyword", "model_version": model_version,
                     "score": len(hits), "calibrated_confidence": None, "source": source,
                     "evidence_text": f"Store text mentions {kws}: “{trim(hits[0][1], 220)}”"})
    return rows


def respect_hierarchy(rows: list[dict], attrs: dict[str, Attr], genres: set[str]) -> list[dict]:
    """A subgenre is kept only when its parent genre is the game's store genre or was suggested."""
    known = set(genres) | {r["attr_key"] for r in rows if attrs[r["attr_key"]].dimension == "genre"}
    return [r for r in rows if attrs[r["attr_key"]].dimension != "subgenre"
            or attrs[r["attr_key"]].parent in known]


# --------------------------------------------------------------------------------------------
# trained classifiers (only with enough manually verified examples)
# --------------------------------------------------------------------------------------------
def training_sets(labels: dict, attrs: dict[str, Attr]) -> dict[str, tuple[set, set]]:
    """attr -> (positive app_ids, negative app_ids) from manual decisions, verified games and 0007
    game_mechanics. Validation games are left out so they can measure the result honestly."""
    validation = {v["app_id"] for v in labels.get("verified", []) if v["is_validation"]}
    pos: dict[str, set] = {}
    neg: dict[str, set] = {}
    for m in labels.get("manual", []):
        if m["app_id"] in validation or m["attr_key"] not in attrs:
            continue
        (pos if m["decision"] in ("approve", "add") else neg).setdefault(m["attr_key"], set()).add(m["app_id"])
    for g in labels.get("game_mechanics", []):
        if g["app_id"] not in validation and g["attr_key"] in attrs:
            pos.setdefault(g["attr_key"], set()).add(g["app_id"])
    for v in labels.get("verified", []):
        if v["is_validation"]:
            continue
        for a in attrs.values():
            if a.dimension in v["dimensions"] and v["app_id"] not in pos.get(a.key, set()):
                neg.setdefault(a.key, set()).add(v["app_id"])
    return {k: (pos.get(k, set()), neg.get(k, set()) - pos.get(k, set())) for k in set(pos) | set(neg)}


def train_and_predict(sets: dict, emb: dict[int, np.ndarray], cfg: dict, model_version: str):
    """Returns (suggestion rows, cross-validated evaluation rows, attributes in use). Games picked at random
    for measuring never get here (training_sets), so the view intel_manual_quality judges the result on them."""
    from sklearn.calibration import CalibratedClassifierCV
    from sklearn.linear_model import LogisticRegression
    from sklearn.model_selection import StratifiedKFold, cross_val_predict

    # at least 6 of each: 5-fold evaluation, inside it 3-fold calibration, needs both classes everywhere
    min_pos = max(6, int(cfg.get("min_training_positives", 8)))
    min_neg = max(6, int(cfg.get("min_training_negatives", 8)))
    show = float(cfg.get("classifier_min_confidence", 0.5))
    ids = sorted(emb)
    X_all = np.stack([emb[i] for i in ids]) if ids else np.zeros((0, 384))
    rows, evals, trained = [], [], []
    for key, (pos, neg) in sorted(sets.items()):
        pos = [i for i in pos if i in emb]
        neg = [i for i in neg if i in emb]
        if len(pos) < min_pos or len(neg) < min_neg:
            continue
        X = np.stack([emb[i] for i in pos + neg])
        y = np.array([1] * len(pos) + [0] * len(neg))
        folds = 5
        make = lambda: CalibratedClassifierCV(LogisticRegression(class_weight="balanced", max_iter=2000),
                                              method="sigmoid", cv=3)
        p_cv = cross_val_predict(make(), X, y, cv=StratifiedKFold(folds, shuffle=True, random_state=0),
                                 method="predict_proba")[:, 1]
        clf = make()
        pred = p_cv >= show
        tp, fp, fn = int((pred & (y == 1)).sum()), int((pred & (y == 0)).sum()), int((~pred & (y == 1)).sum())
        # a model that is no better than saying "yes" to every game is measured and written down, but suggests nothing
        always = 2 * len(pos) / (2 * len(pos) + len(neg))
        m = _metrics("manual_cv", key, "trained_classifier", len(pos), tp, fp, fn,
                     f"{folds}-fold cross-validation on {len(pos)} positive and {len(neg)} negative verified games; "
                     f"always saying yes gives F1 {always:.2f}")
        useful = (m["f1"] or 0) > always
        m["note"] += "" if useful else "; not better, so it is not used"
        evals.append(m)
        if not useful:
            continue
        clf.fit(X, y)
        p = clf.predict_proba(X_all)[:, 1]
        trained.append(key)
        for i, prob in zip(ids, p):
            if prob >= show:
                rows.append({"app_id": i, "attr_key": key, "method": "trained_classifier", "model_version": model_version,
                             "score": round(float(prob), 4), "calibrated_confidence": round(float(prob), 4),
                             "source": "intel_embeddings",
                             "evidence_text": f"Learned from {len(pos)} verified games with this attribute and {len(neg)} without; "
                                              f"calibrated probability {prob:.2f}"})
    return rows, evals, trained


def _metrics(eval_set, key, method, support, tp, fp, fn, note):
    predicted = tp + fp
    prec = tp / predicted if predicted else None
    rec = tp / support if support else None
    f1 = 2 * tp / (predicted + support) if predicted + support else None
    r = lambda x: None if x is None else round(x, 3)
    return {"eval_set": eval_set, "attr_key": key, "method": method, "support": support, "predicted": predicted,
            "tp": tp, "fp": fp, "fn": fn, "precision": r(prec), "recall": r(rec), "f1": r(f1), "note": note}


# --------------------------------------------------------------------------------------------
# classifiers trained on what the stores say (main genre, Google Play / TapTap tags)
# --------------------------------------------------------------------------------------------
def store_label_models(labels: dict, attrs: dict[str, Attr], emb: dict[int, np.ndarray], store_of: dict[int, str],
                       cfg: dict, model_version: str):
    """Out-of-fold evaluation first, then a model fitted on all labelled games predicts the others.
    Genre: one multi-class model over main store genres. Tags: one binary model per tag, trained
    only on games from stores that use that tag (a missing tag counts as "no", which is noisy:
    stores list only some tags, so the stated precision is a lower bound)."""
    from sklearn.calibration import CalibratedClassifierCV
    from sklearn.linear_model import LogisticRegression
    from sklearn.model_selection import StratifiedKFold, cross_val_predict

    min_n = int(cfg.get("store_label_min_examples", 20))
    show = float(cfg.get("store_label_min_confidence", 0.5))
    official: dict[int, set[str]] = {}
    for o in labels.get("official", []):
        official.setdefault(o["app_id"], set()).add(o["attr_key"])
    make = lambda: CalibratedClassifierCV(LogisticRegression(class_weight="balanced", max_iter=3000, C=2.0),
                                          method="sigmoid", cv=3)
    ids = sorted(emb)
    X_all = np.stack([emb[i] for i in ids])
    rows, evals = [], []

    # genre
    main = {g["app_id"]: g["attr_key"] for g in labels.get("main_genre", []) if g["app_id"] in emb}
    counts: dict[str, int] = {}
    for k in main.values():
        counts[k] = counts.get(k, 0) + 1
    keep = {k for k, n in counts.items() if n >= min_n}
    gid = [i for i in sorted(main) if main[i] in keep]
    if len(keep) >= 2:
        X = np.stack([emb[i] for i in gid])
        y = np.array([main[i] for i in gid])
        oof = cross_val_predict(make(), X, y, cv=StratifiedKFold(5, shuffle=True, random_state=0), method="predict_proba")
        classes = np.array(sorted(keep))
        top, ptop = classes[oof.argmax(1)], oof.max(1)
        for k in classes:
            pred = (top == k) & (ptop >= show)
            tp = int((pred & (y == k)).sum())
            evals.append(_metrics("store_genre_cv", k, "store_label_classifier", int((y == k).sum()), tp,
                                  int(pred.sum()) - tp, int((y == k).sum()) - tp,
                                  f"5-fold cross-validation on {len(gid)} games with a main store genre; top genre if p ≥ {show}"))
        clf = make().fit(X, y)
        P = clf.predict_proba(X_all)
        for i, row in zip(ids, P):
            j = int(row.argmax())
            k, p = clf.classes_[j], float(row[j])
            if p >= show and k not in official.get(i, set()):
                rows.append(_row(i, k, p, model_version, f"Description reads like games the stores list as {attrs[k].label} "
                                                          f"(learned from {counts[k]} games; calibrated probability {p:.2f})"))

    # store tags
    tagged: dict[str, set[int]] = {}
    for o in labels.get("official", []):
        if o["source"] == "store_tag" and o["app_id"] in emb and o["attr_key"] in attrs:
            tagged.setdefault(o["attr_key"], set()).add(o["app_id"])
    for k, pos in sorted(tagged.items()):
        if len(pos) < min_n or attrs[k].dimension == "genre":
            continue
        stores = {store_of[i] for i in pos}
        uni = [i for i in ids if store_of.get(i) in stores]
        y = np.array([1 if i in pos else 0 for i in uni])
        if (y == 0).sum() < min_n:
            continue
        X = np.stack([emb[i] for i in uni])
        p_cv = cross_val_predict(make(), X, y, cv=StratifiedKFold(5, shuffle=True, random_state=0), method="predict_proba")[:, 1]
        pred = p_cv >= show
        tp = int((pred & (y == 1)).sum())
        evals.append(_metrics("store_tags_cv", k, "store_label_classifier", int(y.sum()), tp, int(pred.sum()) - tp,
                              int(y.sum()) - tp, f"5-fold cross-validation on {len(uni)} games from "
                              f"{', '.join(sorted(stores))}; untagged games count as negatives, so precision is a lower bound"))
        clf = make().fit(X, y)
        for i, p in zip(ids, clf.predict_proba(X_all)[:, 1]):
            if p >= show and k not in official.get(i, set()):
                rows.append(_row(i, k, float(p), model_version, f"Description reads like games tagged “{attrs[k].label}” by the store "
                                                                 f"(learned from {len(pos)} tagged games; calibrated probability {p:.2f})"))
    return rows, evals


def _row(app_id, key, p, model_version, evidence):
    return {"app_id": app_id, "attr_key": key, "method": "store_label_classifier", "model_version": model_version,
            "score": round(p, 4), "calibrated_confidence": round(p, 4), "source": "intel_embeddings + store labels",
            "evidence_text": evidence}
