"""Phase 1 data-source validation runner.

Usage:  python run_validation.py [robots|apple|appbrain|gplay|taptap|cn_android ...]
Writes results/test_results_<group>.json and results/samples/*.json.
Low-volume by design: one request per (country, store, chart) plus a few
enrichment lookups, with a fixed delay between requests to each host.
"""
from __future__ import annotations

import os
import sys

from collectors import apple, google_play, appbrain, taptap
from collectors.common import COUNTRIES, write_json, polite_get, now_iso

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "results")
SAMPLES = os.path.join(OUT, "samples")
os.makedirs(SAMPLES, exist_ok=True)


def save_sample(name, records, n=10, extra=None):
    write_json(os.path.join(SAMPLES, f"{name}.json"),
               {"saved_at": now_iso(), "total_records": len(records),
                "records": [r.to_dict() for r in records[:n]], **(extra or {})})


def run_apple():
    results = []
    for cc in COUNTRIES:
        for ch in ["top_free", "top_paid", "top_grossing", "new_apps", "new_free", "new_paid"]:
            res, recs = apple.legacy_rss(cc, ch, limit=100)
            if ch == "top_free" and recs:
                res.notes = "lookup enrichment: " + str(apple.enrich_with_lookup(recs, cc))
                res.fields_present = __import__("collectors.common", fromlist=["x"]).field_coverage(recs)
            results.append(res.to_dict())
            if recs:
                save_sample(f"apple_legacy_{cc}_{ch}", recs)
            print(f"apple legacy {cc} {ch}: ok={res.ok} n={res.count} {res.error or ''}"[:200])
        for ch in ["top_free", "top_paid"]:
            res, recs = apple.marketing_rss_v2(cc, ch, limit=100)
            results.append(res.to_dict())
            if recs:
                save_sample(f"apple_v2_{cc}_{ch}", recs, n=5)
            print(f"apple v2 {cc} {ch}: ok={res.ok} n={res.count} {res.error or ''}"[:200])
    # max depth probe
    res, recs = apple.legacy_rss("us", "top_free", limit=200)
    d = res.to_dict(); d["notes"] = "depth probe limit=200"; results.append(d)
    print("apple legacy us top_free limit=200:", res.count)
    res, recs = apple.legacy_rss("us", "top_free_ipad", limit=100)
    d = res.to_dict(); d["notes"] = "iPad chart probe"; results.append(d)
    print("apple legacy us top_free_ipad:", res.count, res.error)
    write_json(os.path.join(OUT, "test_results_apple.json"), results)


def run_gplay():
    """Direct Play: chart probe on the public /store/games page + details enrichment of AppBrain-found ids."""
    results = []
    for cc in COUNTRIES:
        res = google_play.chart_probe(cc)
        results.append(res.to_dict())
        print(f"gplay chart probe {cc}: {res.http_status} {res.notes[:150]}")
    # details pages for a few known chart ids (taken from AppBrain samples if present)
    import json
    details_out = []
    for cc in ["us", "de"]:
        f = os.path.join(SAMPLES, f"appbrain_{cc}_top_grossing.json")
        ids = ([r["store_app_id"] for r in json.load(open(f, encoding="utf-8"))["records"][:3]]
               if os.path.exists(f) else ["com.roblox.client"])
        for app_id in ids:
            d, status, ms, err = google_play.details(app_id, cc)
            details_out.append({"country": cc, "app_id": app_id, "http_status": status, "latency_ms": ms,
                                "error": err, "fields": d})
            print(f"gplay details {cc} {app_id}: {status} {err or ''} {d and {k: d[k] for k in ('genre','released','score','ratings')}}")
    write_json(os.path.join(OUT, "test_results_gplay.json"), {"chart_probes": results, "details": details_out})


def run_appbrain():
    results = []
    for cc in [c for c in COUNTRIES if c != "cn"] + ["cn"]:
        for ch in appbrain.CHARTS:
            res, recs = appbrain.chart(cc, ch)
            results.append(res.to_dict())
            if recs:
                ranks = [r.rank for r in recs]
                missing = sorted(set(range(1, max(ranks) + 1)) - set(ranks))
                res_d = results[-1]; res_d["notes"] += f"; missing_ranks={missing}"
                save_sample(f"appbrain_{cc}_{ch}", recs)
            print(f"appbrain {cc} {ch}: ok={res.ok} n={res.count} {res.error or ''}"[:300])
            if res.http_status in (403, 429) or (res.error and "challenge" in res.error):
                print("Stopping AppBrain run: source is refusing requests"); write_json(os.path.join(OUT, "test_results_appbrain.json"), results); return
            if cc == "cn":
                break
    write_json(os.path.join(OUT, "test_results_appbrain.json"), results)


def run_taptap():
    results, by_chart, pages = taptap.charts()
    for chart, recs in by_chart.items():
        if chart in ("hot", "new"):
            st = taptap.enrich(recs, 3)
            for r in results:
                if r["chart"] == f"taptap_{chart}":
                    r["notes"] += f"; detail enrichment (3 apps): {st}"
                    r["fields_present_first3_enriched"] = __import__("collectors.common", fromlist=["x"]).field_coverage(recs[:3])
        save_sample(f"taptap_{chart}", recs)
        print(f"taptap {chart}: n={len(recs)}")
    write_json(os.path.join(OUT, "test_results_taptap.json"), {"charts": results, "pages": pages})


def run_robots():
    out = {}
    for host in ["https://itunes.apple.com", "https://rss.marketingtools.apple.com", "https://apps.apple.com",
                 "https://play.google.com", "https://www.appbrain.com", "https://www.taptap.cn",
                 "https://app.xiaomi.com", "https://a.9game.cn", "https://appgallery.huawei.com"]:
        r, ms, err = polite_get(host + "/robots.txt")
        out[host] = {"status": r.status_code if r is not None else None, "error": err,
                     "body": r.text[:6000] if r is not None else None, "fetched_at": now_iso()}
        print(host, out[host]["status"], err or "")
    write_json(os.path.join(OUT, "robots_txt.json"), out)


def run_cn_android():
    from collectors import cn_android
    results = []
    res, recs = cn_android.xiaomi_games()
    results.append(res.to_dict()); save_sample("xiaomi_game_top_list", recs)
    print(f"xiaomi games: ok={res.ok} n={res.count} {res.error or ''}")
    for ch in cn_android.NINEGAME_CHARTS:
        res, recs = cn_android.ninegame(ch)
        results.append(res.to_dict()); save_sample(f"9game_{ch}", recs)
        print(f"9game {ch}: ok={res.ok} n={res.count} {res.error or ''}")
    write_json(os.path.join(OUT, "test_results_cn_android.json"), results)


if __name__ == "__main__":
    groups = sys.argv[1:] or ["robots", "apple", "appbrain", "gplay", "taptap", "cn_android"]
    for g in groups:
        globals()[f"run_{g}"]()

