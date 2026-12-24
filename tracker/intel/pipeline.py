"""The "Game intelligence" job: embeddings, suggestions, classifiers, clusters. Runs on CPU in
GitHub Actions after the daily collection; the database only stores the results.

Incremental: a game is embedded again only when its text (store name + description) changes,
and classified again when its text or the model version (model + taxonomy + method version)
changes. Manual decisions are never touched.
"""
from __future__ import annotations

import logging
import time

import numpy as np

from . import classify, cluster, taxonomy
from .text import chunks

log = logging.getLogger(__name__)
METHOD_VERSION = "zs3"          # bump when the scoring code changes in a way that alters results
BATCH = 100


def _vec(v: np.ndarray) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"


def _parse_vec(s: str) -> np.ndarray:
    return np.array([float(x) for x in s.strip("[]").split(",")], dtype=np.float32)


def load_embeddings(store, model: str) -> tuple[list[int], dict[int, str], np.ndarray]:
    ids, stores, vecs, after = [], {}, [], 0
    while True:
        page = store.rpc("intel_embeddings_page", {"model": model, "after": after, "limit": 500}) or []
        for r in page:
            ids.append(int(r["app_id"]))
            stores[int(r["app_id"])] = r["store_id"]
            vecs.append(_parse_vec(r["embedding"]))
        if len(page) < 500:
            break
        after = ids[-1]
    return ids, stores, (np.stack(vecs) if vecs else np.zeros((0, 384), dtype=np.float32))


def _pages(store, payload: dict) -> list[dict]:
    """intel_work in pages of 1000 (the API's row limit)."""
    out, after = [], 0
    while True:
        page = store.rpc("intel_work", {**payload, "after": after, "limit": 1000}) or []
        out += page
        if len(page) < 1000:
            return out
        after = int(page[-1]["app_id"])


def run(store, encoder, limit: int | None = None, full: bool = False, code_version: str | None = None,
        clusters: bool = True) -> dict:
    t0 = time.time()
    tax_version = taxonomy.version()
    model_version = f"{encoder.name}|tax:{tax_version}|{METHOD_VERSION}"
    run_id = store.rpc("intel_start_run", {"model": encoder.name, "model_version": model_version,
                                           "code_version": code_version})
    stats: dict = {"model": encoder.name, "model_version": model_version, "timings_s": {}}
    tick = lambda k, t: stats["timings_s"].__setitem__(k, round(time.time() - t, 2))
    try:
        t = time.time()
        stats["taxonomy"] = store.rpc("intel_sync_taxonomy", {"version": tax_version, "attributes": taxonomy.attributes()})
        stats["official"] = store.rpc("intel_refresh_official", {})
        labels = store.rpc("intel_labels", {"model_version": model_version})
        cfg = labels["config"] or {}
        attrs = classify.attrs_from(labels["taxonomy"] or [])
        by_key = {a.key: a for a in attrs}
        official_genre: dict[int, set[str]] = {}
        for o in labels.get("official", []):
            if by_key.get(o["attr_key"]) and by_key[o["attr_key"]].dimension == "genre":
                official_genre.setdefault(o["app_id"], set()).add(o["attr_key"])
        tick("setup", t)

        t = time.time()
        work = _pages(store, {"model": encoder.name, "model_version": model_version, "full": True})
        texts = {int(w["app_id"]): f'{w["name"]}\n{w["body"]}' for w in work}
        queue = {int(w["app_id"]) for w in _pages(store, {"model": encoder.name, "model_version": model_version})}
        todo = [w for w in work if full or int(w["app_id"]) in queue]
        if limit:
            todo = todo[:limit]
        stats.update(games_with_text=len(work), processed=len(todo))
        tick("fetch", t)

        bank = classify.PromptBank(attrs, encoder)
        game_chunks: list[list[str]] = []
        flat: list[str] = []
        for w in todo:
            cs = chunks(w["body"])
            game_chunks.append(cs)
            flat += [w["name"]] + cs
        t = time.time()
        distinct = {x: i for i, x in enumerate(dict.fromkeys(flat))}         # the same text on two stores is read once
        E = encoder.encode(list(distinct))
        E = E[[distinct[x] for x in flat]] if flat else E
        stats["distinct_passages"] = len(distinct)
        tick("encode", t)
        stats["passages_encoded"] = len(flat)

        t = time.time()
        pos = 0
        emb_rows, per_game = [], []
        for w, cs in zip(todo, game_chunks):
            n = 1 + len(cs)
            G = E[pos:pos + n]
            pos += n
            v = G.mean(axis=0)
            v /= np.linalg.norm(v) or 1
            per_game.append((w, cs, G[1:]))
            if full or w["needs_embedding"]:
                emb_rows.append({"app_id": w["app_id"], "text_hash": w["text_hash"], "lang": w["lang"],
                                 "chunks": len(cs), "embedding": _vec(v), "text_kind": "description"})
        for i in range(0, len(emb_rows), BATCH):
            store.rpc("intel_store_embeddings", {"model": encoder.name, "run_id": run_id, "rows": emb_rows[i:i + BATCH]})
        stats["embedded"] = len(emb_rows)
        tick("store_embeddings", t)

        # zero-shot: each attribute's similarity is compared with its median over all games
        t = time.time()
        scored = [(w, cs) + bank.scores(C) for (w, cs, C) in per_game]
        att_stats = labels.get("stats") or {}
        missing = [a.key for a in bank.attrs if a.key not in att_stats]
        if missing and len(scored) >= 30:
            M = np.stack([s[2] for s in scored])
            att_stats = {**att_stats, **classify.attr_stats(M, bank)}
            store.rpc("intel_store_attr_stats", {"model_version": model_version,
                                                 "rows": [{"attr_key": k, **v} for k, v in att_stats.items()]})
            stats["attr_stats_from_games"] = len(scored)
        elif missing:
            stats["zero_shot_skipped"] = f"no attribute statistics yet and only {len(scored)} games in this run"

        rows: list[dict] = []
        quoted: list[dict] = []
        for w, cs, best, ci, pi in scored:
            r = classify.keywords(w["app_id"], texts[w["app_id"]], attrs, w["source"], model_version)
            if len(cs):
                r += classify.zero_shot(w["app_id"], best, ci, pi, cs, bank, att_stats, cfg, w["source"], model_version)
            r = classify.respect_hierarchy(r, by_key, official_genre.get(w["app_id"], set()))
            rows += r
            quoted += classify.passages(w["app_id"], r, cs)
        ids = [w["app_id"] for w in todo]
        for i in range(0, max(len(ids), 1), BATCH):
            part = set(ids[i:i + BATCH])
            if not part:
                break
            store.rpc("intel_store_classifications", {
                "run_id": run_id, "model": encoder.name, "model_version": model_version,
                "methods": ["keyword", "zero_shot"], "app_ids": sorted(part),
                "rows": [r for r in rows if r["app_id"] in part], "passages": [p for p in quoted if p["app_id"] in part]})
        stats["suggestions"] = {m: sum(r["method"] == m for r in rows) for m in ("keyword", "zero_shot")}
        tick("classify", t)

        # classifiers learned from store genres and tags (out-of-fold accuracy stored with them)
        all_ids, all_store, X = (None, None, None)
        t = time.time()
        if todo or full:
            all_ids, all_store, X = load_embeddings(store, encoder.name)
            emb = {i: X[k] for k, i in enumerate(all_ids)}
            srow, sev = classify.store_label_models(labels, by_key, emb, all_store, cfg, model_version + "|store")
            for i in range(0, len(all_ids), 500):
                part = set(all_ids[i:i + 500])
                store.rpc("intel_store_classifications", {
                    "run_id": run_id, "methods": ["store_label_classifier"], "app_ids": sorted(part),
                    "rows": [r for r in srow if r["app_id"] in part]})
            if sev:
                store.rpc("intel_store_eval", {"run_id": run_id, "rows": sev})
            stats["store_label_models"] = {"suggestions": len(srow), "attributes": len({e["attr_key"] for e in sev})}
        tick("store_label_models", t)

        # trained classifiers, only from manually verified examples
        t = time.time()
        sets = classify.training_sets(labels, by_key)
        ready = {k: v for k, v in sets.items()
                 if len(v[0]) >= int(cfg.get("min_training_positives", 8)) and len(v[1]) >= int(cfg.get("min_training_negatives", 8))}
        stats["labelled_attributes"] = len(sets)
        if ready:
            if all_ids is None:
                all_ids, all_store, X = load_embeddings(store, encoder.name)
            emb = {i: X[k] for k, i in enumerate(all_ids)}
            crow, evals, trained = classify.train_and_predict(ready, emb, cfg, model_version + "|clf")
            for i in range(0, len(all_ids), 500):
                part = set(all_ids[i:i + 500])
                store.rpc("intel_store_classifications", {
                    "run_id": run_id, "methods": ["trained_classifier"], "app_ids": sorted(part),
                    "rows": [r for r in crow if r["app_id"] in part]})
            if evals:
                store.rpc("intel_store_eval", {"run_id": run_id, "rows": evals})
            stats["classifiers"] = {"trained": trained, "suggestions": len(crow)}
        else:
            stats["classifiers"] = {"trained": [], "reason": "no attribute has enough verified examples yet"}
        tick("classifiers", t)

        if clusters:
            t = time.time()
            if all_ids is None:
                all_ids, all_store, X = load_embeddings(store, encoder.name)
            labels2 = store.rpc("intel_labels", {"model_version": model_version})
            genre = {g["app_id"]: by_key[g["attr_key"]].label for g in labels2.get("main_genre", []) if g["attr_key"] in by_key}
            attrs_by_app: dict[int, set[str]] = {}
            for src in ("official", "manual", "game_mechanics", "machine"):
                for r in labels2.get(src, []):
                    if r.get("decision", "approve") in ("approve", "add") and by_key.get(r["attr_key"]) \
                            and by_key[r["attr_key"]].dimension == "mechanic":
                        attrs_by_app.setdefault(r["app_id"], set()).add(r["attr_key"])
            res = cluster.discover(all_ids, X, texts, all_store, genre, attrs_by_app, {a.key: a.label for a in attrs},
                                   int(cfg.get("cluster_min_size", 6)), int(cfg.get("cluster_min_samples", 2)),
                                   int(cfg.get("cluster_pca_components", 15)), bool(int(cfg.get("cluster_whiten", 1))),
                                   int(cfg.get("cluster_max_size", 80)))
            if res:
                store.rpc("intel_store_clusters", {"run_id": run_id, "model": encoder.name, **res})
                stats["clusters"] = {"clusters": len(res["clusters"]), "clustered": res["n_clustered"], "noise": res["n_noise"]}
            else:
                stats["clusters"] = {"skipped": f"only {len(all_ids)} games with embeddings"}
            tick("clusters", t)

        t = time.time()
        stats["quality_rows"] = store.rpc("intel_snapshot_quality", {"run_id": run_id})
        tick("quality", t)
        stats["duration_s"] = round(time.time() - t0, 1)
        store.rpc("intel_finish_run", {"run_id": run_id, "status": "success", "stats": stats})
        return {"run_id": run_id, **stats}
    except Exception as e:
        stats["error"] = f"{type(e).__name__}: {e}"[:500]
        try:
            store.rpc("intel_finish_run", {"run_id": run_id, "status": "failed", "stats": stats})
        finally:
            raise

