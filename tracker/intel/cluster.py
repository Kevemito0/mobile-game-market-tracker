"""Subgenre discovery: HDBSCAN over game embeddings. Clusters are groups of games whose store
descriptions read alike; their names are suggestions built from the members' keywords and store
genres, for a person to judge."""
from __future__ import annotations

import re
from collections import Counter

import numpy as np

_STOP = set("""a an and are as at be by for from has have in is it its of on or our that the this to with you your
will can all new more most best get just one now play game games free fun mobile app apps level levels time
world player players like make each every into out up over also than then them they their there these through
way well what when which who why how only very much many any some no not so do does make made while use using
download update updates feature features experience enjoy amazing awesome great exciting addictive ever around
about first own come lot lots find take need want let help start keep go got see may might must should would""".split())
_LATIN = re.compile(r"[a-zà-ÿ][a-zà-ÿ'\-]{2,}")
_CJK_RUN = re.compile(r"[\u4e00-\u9fff]{2,}")


def analyzer(text: str) -> list[str]:
    t = text.lower()
    words = [w.strip("'-") for w in _LATIN.findall(t)]
    toks = [w for w in words if w not in _STOP and len(w) > 2]
    toks += [f"{a} {b}" for a, b in zip(words, words[1:]) if a not in _STOP and b not in _STOP]
    for run in _CJK_RUN.findall(text):
        toks += [run[i:i + 2] for i in range(len(run) - 1)]
    return toks


def discover(ids: list[int], X: np.ndarray, texts: dict[int, str], store: dict[int, str],
             genre: dict[int, str], attrs_by_app: dict[int, set[str]], labels: dict[str, str],
             min_cluster_size: int = 6, min_samples: int = 2, pca_components: int = 15, whiten: bool = True,
             max_cluster_size: int = 80) -> dict | None:
    from sklearn.cluster import HDBSCAN
    from sklearn.decomposition import PCA
    from sklearn.feature_extraction.text import TfidfVectorizer

    n = len(ids)
    if n < max(30, 3 * min_cluster_size):
        return None
    # cosine geometry: vectors are unit length, so euclidean distance orders pairs like cosine;
    # PCA first, because density estimates degrade in 384 dimensions
    Z = PCA(n_components=min(pca_components, n - 1), whiten=whiten, random_state=0).fit_transform(X)
    hd = HDBSCAN(min_cluster_size=min_cluster_size, min_samples=min_samples, metric="euclidean",
                 max_cluster_size=max_cluster_size or None)
    lab = hd.fit_predict(Z)
    prob = hd.probabilities_

    docs = [texts.get(i, "") for i in ids]
    tfidf = TfidfVectorizer(analyzer=analyzer, min_df=3, max_df=0.3, sublinear_tf=True)
    try:
        T = tfidf.fit_transform(docs)
        vocab = np.array(tfidf.get_feature_names_out())
        global_mean = np.asarray(T.mean(axis=0)).ravel()
    except ValueError:                                     # too little text for any term
        T, vocab, global_mean = None, np.array([]), None

    clusters, members, centroids = [], [], {}
    for c in sorted(set(lab) - {-1}):
        idx = np.where(lab == c)[0]
        cen = X[idx].mean(axis=0)
        cen /= np.linalg.norm(cen) or 1
        centroids[int(c)] = cen
        rep = idx[np.argsort(-(X[idx] @ cen))[:6]]
        kws: list[str] = []
        if T is not None and len(vocab):
            lift = np.asarray(T[idx].mean(axis=0)).ravel() - global_mean
            for j in np.argsort(-lift):
                term = vocab[j]
                if lift[j] <= 0 or len(kws) >= 8:
                    break
                if not any(term in k or k in term for k in kws):
                    kws.append(term)
        g = Counter(genre.get(ids[i]) or "No store genre" for i in idx)
        st = Counter(store.get(ids[i]) for i in idx)
        mech = Counter(a for i in idx for a in attrs_by_app.get(ids[i], ()))
        top_genre, top_share = g.most_common(1)[0]
        name_bits = ([top_genre] if top_share / len(idx) >= 0.4 and top_genre != "No store genre" else []) + kws[:2]
        clusters.append({
            "cluster_id": int(c), "size": int(len(idx)),
            "suggested_name": " · ".join(name_bits) or f"Group {int(c) + 1}",
            "keywords": kws,
            "genre_distribution": [{"genre": k, "games": v, "share": round(v / len(idx), 3)} for k, v in g.most_common(6)],
            "store_distribution": [{"store_id": k, "games": v} for k, v in st.most_common()],
            "common_mechanics": [{"attr_key": k, "label": labels.get(k, k), "games": v, "share": round(v / len(idx), 3)}
                                 for k, v in mech.most_common(8) if v / len(idx) >= 0.15],
            "representative_app_ids": [int(ids[i]) for i in rep],
        })
        members += [{"cluster_id": int(c), "app_id": int(ids[i]), "membership": round(float(prob[i]), 3)} for i in idx]
    keys = sorted(centroids)
    for cl in clusters:
        sims = sorted(((float(centroids[cl["cluster_id"]] @ centroids[k]), k) for k in keys if k != cl["cluster_id"]),
                      reverse=True)[:3]
        cl["similar_clusters"] = [{"cluster_id": k, "similarity": round(s, 3)} for s, k in sims]
    return {"params": {"min_cluster_size": min_cluster_size, "min_samples": min_samples, "pca_components": int(Z.shape[1]),
                       "whiten": whiten, "max_cluster_size": max_cluster_size,
                       "metric": "euclidean on unit vectors (cosine order)"},
            "n_games": n, "n_clustered": int((lab >= 0).sum()), "n_noise": int((lab < 0).sum()),
            "clusters": clusters, "members": members}
