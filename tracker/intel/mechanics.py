"""Mechanic intelligence (Phase 3C.2): association rules and rare combinations.

Input: one transaction per distinct game (mech_refresh in the database merges verified App Store /
Google Play twins and applies the evidence rule). Two modes are computed separately:
'confirmed' (store data and manual checks only) and 'supported' (plus AI suggestions that meet the
evidence rule).

1. FP-Growth (mlxtend) finds trait combinations held by at least `mech_min_count` games, up to
   `mech_max_len` traits. Association rules A -> B report
     support    = games(A and B) / games
     confidence = games(A and B) / games(A)
     lift       = confidence / share(B)
     leverage   = support - share(A) * share(B)
     conviction = (1 - share(B)) / (1 - confidence)
2. FP-Growth only sees frequent combinations, so rare pairs get their own test. For traits a, b the
   expected number of games with both is the sum over (main genre x store) groups g of
     n_g * p_a,g * p_b,g
   (independence inside each group, so "horror is rare in puzzle games" is not mistaken for a
   rare pairing). Observed counts are compared with an exact Poisson test, two-sided p-values are
   corrected with Benjamini-Hochberg, and the observed/expected ratio gets an exact 95 % interval
   (expected treated as fixed). Pairs with fewer than `mech_rare_min_expected` expected games are
   "too little evidence". Pairs of two values of a single-valued dimension are skipped (they cannot
   co-occur by construction). Rarer than expected is a description of the tracked games, not a
   sign of opportunity.
"""
from __future__ import annotations

import itertools
import logging
import time
import warnings
from collections import Counter, defaultdict

log = logging.getLogger(__name__)
METHOD_VERSION = "mech1"
MODES = ("confirmed", "supported")


def _transactions(store, mode: str) -> list[dict]:
    out, after = [], 0
    while True:
        page = store.rpc("mech_transactions", {"mode": mode, "after": after, "limit": 1000}) or []
        out += page
        if len(page) < 1000:
            return out
        after = int(page[-1]["concept_id"])


def _redundant(items, same_tag: set[frozenset]) -> bool:
    return any(frozenset(p) in same_tag for p in itertools.combinations(sorted(items), 2))


def frequent_and_rules(tx: list[list[str]], min_count: int, min_conf: float, max_len: int, max_rules: int,
                       same_tag: set[frozenset] | None = None):
    """FP-Growth + association rules. Returns (itemsets, rules) as plain dicts. Combinations that
    contain two traits stated by the same store tag are dropped (they co-occur by construction)."""
    same_tag = same_tag or set()
    import pandas as pd
    from mlxtend.frequent_patterns import association_rules, fpgrowth
    from mlxtend.preprocessing import TransactionEncoder

    n = len(tx)
    if n == 0:
        return [], []
    te = TransactionEncoder()
    df = pd.DataFrame(te.fit(tx).transform(tx), columns=te.columns_)
    fi = fpgrowth(df, min_support=min_count / n, use_colnames=True, max_len=max_len)
    itemsets = [{"items": sorted(s), "size": len(s), "games": int(round(sup * n)), "support": round(float(sup), 5)}
                for s, sup in zip(fi["itemsets"], fi["support"]) if not _redundant(s, same_tag)]
    rules: list[dict] = []
    if len(fi) and (fi["itemsets"].map(len) > 1).any():
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            try:
                ar = association_rules(fi, num_itemsets=n, metric="confidence", min_threshold=min_conf)
            except TypeError:                                  # older mlxtend without num_itemsets
                ar = association_rules(fi, metric="confidence", min_threshold=min_conf)
        if same_tag:
            ar = ar[[not _redundant(set(a) | set(c), same_tag) for a, c in zip(ar["antecedents"], ar["consequents"])]]
        ar = ar.sort_values(["leverage", "lift"], ascending=False).head(max_rules)
        for r in ar.to_dict("records"):
            conv = float(r["conviction"])
            rules.append({
                "antecedent": sorted(r["antecedents"]), "consequent": sorted(r["consequents"]),
                "games": int(round(r["support"] * n)), "antecedent_games": int(round(r["antecedent support"] * n)),
                "support": round(float(r["support"]), 5), "confidence": round(float(r["confidence"]), 4),
                "lift": round(float(r["lift"]), 4), "leverage": round(float(r["leverage"]), 5),
                "conviction": None if conv == float("inf") or conv != conv else round(conv, 4)})
    return itemsets, rules


def _bh(p: list[float]) -> list[float]:
    """Benjamini-Hochberg adjusted p-values (q-values), same order as the input."""
    m = len(p)
    order = sorted(range(m), key=lambda i: p[i])
    q = [1.0] * m
    prev = 1.0
    for rank, i in reversed(list(enumerate(order, start=1))):
        prev = min(prev, p[i] * m / rank)
        q[i] = prev
    return q


def rare_pairs(tx: list[dict], single_dims: dict[str, str], min_expected: float, fdr: float, min_item: int,
               same_tag: set[frozenset] | None = None) -> list[dict]:
    """Observed vs expected co-occurrence within (genre x store) groups, Poisson test + BH."""
    from scipy.stats import chi2, poisson

    groups: dict[tuple, list[set[str]]] = defaultdict(list)
    for t in tx:
        groups[(t["main_genre"], t["store"])].append(set(t["items"]))
    total = Counter(i for t in tx for i in t["items"])
    items = sorted(i for i, c in total.items() if c >= min_item)
    gstats = []
    for sets in groups.values():
        n = len(sets)
        c = Counter(i for s in sets for i in s)
        gstats.append((n, c, sets))
    obs = Counter()
    for t in tx:
        its = sorted(set(t["items"]) & set(items))
        for a, b in itertools.combinations(its, 2):
            obs[(a, b)] += 1
    rows = []
    for a, b in itertools.combinations(items, 2):
        da, db = single_dims.get(a), single_dims.get(b)
        if (da and da == db) or frozenset((a, b)) in (same_tag or set()):
            continue
        e = sum(c[a] * c[b] / n for n, c, _ in gstats if n and c[a] and c[b])
        o = obs[(a, b)]
        row = {"a": a, "b": b, "games_a": total[a], "games_b": total[b], "observed": o, "expected": round(e, 3)}
        if e >= min_expected:
            lo = 0.0 if o == 0 else chi2.ppf(0.025, 2 * o) / 2
            hi = chi2.ppf(0.975, 2 * (o + 1)) / 2
            p_low, p_high = poisson.cdf(o, e), poisson.sf(o - 1, e)
            row.update(ratio=round(o / e, 3), ratio_low=round(lo / e, 3), ratio_high=round(hi / e, 3),
                       p_value=float(min(1.0, 2 * min(p_low, p_high))))
        rows.append(row)
    tested = [r for r in rows if "p_value" in r]
    for r, q in zip(tested, _bh([r["p_value"] for r in tested])):
        r["q_value"] = round(q, 6)
        r["p_value"] = round(r["p_value"], 6)
        r["verdict"] = ("rarer" if r["observed"] < r["expected"] else "more_common") if q < fdr else "as_expected"
    for r in rows:
        r.setdefault("verdict", "too_little_evidence")
        for k in ("ratio", "ratio_low", "ratio_high", "p_value", "q_value"):
            r.setdefault(k, None)
    # keep every tested pair; untested pairs only if they occur at all (storage stays small)
    return [r for r in rows if r["verdict"] != "too_little_evidence" or r["observed"] > 0]


def run(store) -> dict:
    t0 = time.time()
    derived = store.rpc("intel_derive_rules", {})          # core loops implied by other traits (0021)
    refresh = store.rpc("mech_refresh", {})
    cfg = refresh.pop("config", None) or {}
    single = refresh.pop("single_valued", None) or {}
    same_tag = {frozenset(p) for p in refresh.pop("same_tag", None) or []}
    status = refresh
    min_count = int(cfg.get("mech_min_count", 5))
    params = {"min_count": min_count, "min_confidence": float(cfg.get("mech_min_confidence", 0.3)),
              "max_len": int(cfg.get("mech_max_len", 3)), "max_rules": int(cfg.get("mech_max_rules", 3000)),
              "rare_min_expected": float(cfg.get("mech_rare_min_expected", 5)), "rare_fdr": float(cfg.get("mech_rare_fdr", 0.10))}
    stats: dict = {"refresh": status, "derived": derived, "modes": {}}
    run_id = None
    for mode in MODES:
        tx = _transactions(store, mode)
        itemsets, rules = frequent_and_rules([t["items"] for t in tx], params["min_count"], params["min_confidence"],
                                             params["max_len"], params["max_rules"], same_tag)
        pairs = rare_pairs(tx, single, params["rare_min_expected"], params["rare_fdr"], min_count, same_tag)
        stats["modes"][mode] = {"transactions": len(tx), "itemsets": len(itemsets), "rules": len(rules),
                                "pairs_tested": sum(p["verdict"] != "too_little_evidence" for p in pairs),
                                "rarer": sum(p["verdict"] == "rarer" for p in pairs),
                                "more_common": sum(p["verdict"] == "more_common" for p in pairs)}
        for chunk_i in range(0, max(len(itemsets), len(rules), len(pairs), 1), 1000):
            payload = {"itemsets": [dict(r, mode=mode) for r in itemsets[chunk_i:chunk_i + 1000]],
                       "rules": [dict(r, mode=mode) for r in rules[chunk_i:chunk_i + 1000]],
                       "pairs": [dict(r, mode=mode) for r in pairs[chunk_i:chunk_i + 1000]]}
            if run_id is None:
                payload.update(method_version=METHOD_VERSION, params=params)
            else:
                payload["run_id"] = run_id
            run_id = store.rpc("mech_store_results", payload)
    stats["params"] = params
    stats["duration_s"] = round(time.time() - t0, 1)
    store.rpc("mech_store_results", {"run_id": run_id, "stats": stats})
    return {"run_id": run_id, **stats}
