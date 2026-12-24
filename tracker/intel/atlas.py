"""One compact matrix of games, traits, markets and list places for the map, the network, the heatmaps and the
regional pages, and the two-dimensional map of the games (docs/VISUALS.md).

The map puts games with alike store descriptions near each other. Its axes mean nothing and an empty area is not an
unserved market. Every new layout starts from the last one and is turned back onto it, so a game stays where it was;
when the method or the language model changes, the version goes up and places of different versions are not comparable.
"""
from __future__ import annotations

import hashlib
from collections import Counter

import numpy as np

METHOD = "umap"
PARAMS = {"n_neighbors": 15, "min_dist": 0.1, "metric": "cosine", "seed": 42}
SIZE = 1000.0            # width of a freshly laid out map
CONFIRMED_SHARE = 0.4    # a group on the map is named after a trait that at least this share of its games have


def _fit(X: np.ndarray, init) -> np.ndarray:
    import umap

    return np.asarray(umap.UMAP(n_neighbors=min(PARAMS["n_neighbors"], len(X) - 1), min_dist=PARAMS["min_dist"], metric=PARAMS["metric"],
                                random_state=PARAMS["seed"], init=init).fit_transform(X), dtype=np.float64)


def align(Y: np.ndarray, ref: np.ndarray, both: np.ndarray) -> np.ndarray:
    """Turns, mirrors, shifts and scales Y onto the earlier places of the games both maps have (Procrustes)."""
    a, b = ref[both], Y[both]
    ma, mb = a.mean(0), b.mean(0)
    u, s, vt = np.linalg.svd((b - mb).T @ (a - ma))
    var = ((b - mb) ** 2).sum()
    return (Y - mb) @ (u @ vt) * (s.sum() / var if var else 1.0) + ma


def neighbours(X: np.ndarray, k: int) -> np.ndarray:
    """The k most alike other rows of unit vectors X."""
    s = X @ X.T
    np.fill_diagonal(s, -np.inf)
    return np.argsort(-s, axis=1, kind="stable")[:, :k]


def quality(X: np.ndarray, Y: np.ndarray, k: int = 10) -> dict:
    """How far the flat map can be trusted: trustworthiness (1 = no false neighbours), and how many of a game's k nearest
    games on the map are truly among its k most alike games."""
    from sklearn.manifold import trustworthiness
    from sklearn.neighbors import NearestNeighbors

    k = min(k, len(X) // 2 - 1)
    if k < 1:
        return {}
    near, true = NearestNeighbors(n_neighbors=k).fit(Y).kneighbors(return_distance=False), neighbours(X, k)
    hit = np.mean([len(set(a) & set(b)) / k for a, b in zip(near, true)])
    return {"k": k, "trust": round(float(trustworthiness(X, Y, n_neighbors=k, metric="cosine")), 3), "recall": round(float(hit), 3)}


def layout(ids: list[int], X: np.ndarray, model: str, prev: dict | None) -> tuple[dict, dict | None]:
    """(map, note for projection_runs or None when nothing changed). `prev` is the stored map."""
    print_ = hashlib.sha256(np.asarray(ids).tobytes() + np.round(X, 4).tobytes()).hexdigest()[:16]
    same = bool(prev) and prev.get("method") == METHOD and prev.get("params") == PARAMS and prev.get("model") == model
    old = {int(i): p for i, p in zip(prev["ids"], prev["xy"])} if same else {}
    if same and prev.get("print") == print_:
        return prev, None
    known = np.array([i in old for i in ids])
    if known.sum() >= max(20, 0.5 * len(ids)):
        start = np.zeros((len(ids), 2), dtype=np.float32)
        start[known] = [old[i] for i in ids if i in old]
        have = np.where(known)[0]
        for i in np.where(~known)[0]:                  # a new game starts between its five most alike games
            start[i] = start[have[np.argsort(-(X[have] @ X[i]), kind="stable")[:5]]].mean(0)
        ref = np.asarray(start, dtype=np.float64)
        Y = align(_fit(X, start), ref, known)
        kind, version = "update", int(prev["version"])
        moved = np.linalg.norm(Y[known] - ref[known], axis=1) / max(float(np.ptp(ref[known], axis=0).max()), 1e-9)
        shift = {"moved_median": round(float(np.median(moved)), 4), "moved_p95": round(float(np.percentile(moved, 95)), 4)}
    else:
        Y = _fit(X, "pca" if len(ids) > 20 else "random")
        Y = (Y - Y.min(0)) / max(float(np.ptp(Y, axis=0).max()), 1e-9) * SIZE
        kind, version, shift = "full", int((prev or {}).get("version", 0)) + 1, {}
    q = {**quality(X, Y), **shift}
    out = {"version": version, "method": METHOD, "params": PARAMS, "model": model, "print": print_, "quality": q,
           "ids": [int(i) for i in ids], "xy": [[round(float(a), 1), round(float(b), 1)] for a, b in Y]}
    return out, {"version": version, "kind": kind, "method": METHOD, "model": model, "games": len(ids), "new_games": int((~known).sum()), "quality": q}


def groups(clusters: list, traits: dict[int, set[str]], places: dict[int, list[float]], label_dims) -> list:
    """[cluster id, trait key or None, keywords, x, y, games]: groups of alike games, named after the trait that sets them apart."""
    total = Counter(t for s in traits.values() for t in s)
    n = max(sum(1 for s in traits.values() if s), 1)
    out = []
    for cid, name, members in clusters:
        pts = [places[m] for m in members or [] if m in places]
        if len(pts) < 5:
            continue
        have = [traits.get(m, set()) for m in members]
        c = Counter(t for s in have for t in s if label_dims(t))
        known = sum(1 for s in have if s)
        best = [(v / known / (total[t] / n), t) for t, v in c.items() if v >= 4 and v >= CONFIRMED_SHARE * known]
        x, y = np.median(np.array(pts), axis=0)
        out.append([cid, max(best)[1] if best else None, name, round(float(x), 1), round(float(y), 1), len(pts)])
    return out


def build(ctx: dict, app_ids: list[int], X: np.ndarray) -> tuple[dict, dict | None, str | None]:
    keys = ctx["traits"]
    at = {k: i for i, k in enumerate(keys)}
    row = {a: i for i, a in enumerate(app_ids)}
    stores = sorted({s for g in ctx["games"] for s in g[3]})
    markets = sorted({m for g in ctx["games"] for m in g[4]})
    genres = sorted({g[2] for g in ctx["games"] if g[2]})
    games, ids, rows = [], [], []
    for cid, apps, genre, st, mk, best, rel, conf, supp in ctx["games"]:
        games.append([cid, genres.index(genre) if genre else -1, [at[t] for t in conf or [] if t in at], [at[t] for t in supp or [] if t in at],
                      [stores.index(s) for s in st], [markets.index(m) for m in mk], best, rel])
        r = next((row[a] for a in sorted(apps, key=lambda a: (a != cid, a)) if a in row), None)
        if r is not None:
            ids.append(cid); rows.append(r)
    prev = (ctx.get("previous") or {}).get("map")
    note, problem, m = None, None, prev
    if len(ids) >= 10:
        try:
            m, note = layout(ids, X[rows], ctx["model"], prev)
        except Exception as e:                          # the counts must not wait for the picture
            problem = f"{type(e).__name__}: {e}"[:300]
    traits = {g[0]: {*(g[7] or []), *(g[8] or [])} for g in ctx["games"]}
    dims = {k for k in keys if not k.startswith(("loop_", "genre_"))}
    data = {"traits": keys, "genres": genres, "stores": stores, "markets": markets, "games": games, "lists": ctx["lists"], "rules": ctx["rules"],
            "same_tag": ctx["same_tag"], "map": m,
            # other store pages of the same game: [app id, game id]
            "pages": [[a, g[0]] for g in ctx["games"] for a in g[1] if a != g[0]],
            "groups": groups(ctx["clusters"], traits, dict(zip(m["ids"], m["xy"])), dims.__contains__) if m else []}
    return data, note, problem


def run(store) -> dict:
    from .pipeline import load_embeddings

    ctx = store.rpc("atlas_context", {})
    app_ids, _, X = load_embeddings(store, ctx["model"]) if ctx.get("model") else ([], {}, np.zeros((0, 1)))
    data, note, problem = build(ctx, list(app_ids), X)
    r = store.rpc("view_store", {"view_key": "atlas", "version": str((data["map"] or {}).get("version", 0)), "data": data, "projection": note})
    out = {"games": len(data["games"]), "lists": len(data["lists"]), "on_map": len((data["map"] or {}).get("ids", [])), "projection": note or "unchanged", **r}
    if problem:
        out["map_problem"] = problem
    return out
