"""The daily briefing: only what complete lists on both days show, each sentence with its kind and a link to its data."""
import json

from tracker.briefing import MIN_PLACES, compare, movers, weight, write

D1, D2, D3 = "2026-12-22", "2026-12-23", "2026-12-24"


def chart(cid, *days, store="apple_app_store", country="us", type="top_free"):
    return {"chart_id": cid, "store": store, "country": country, "type": type,
            "days": [{"day": d, "collected_at": f"{d}T10:15:00+00:00", "apps": apps, "ranks": ranks} for d, apps, ranks in days]}


def ctx(charts, **kw):
    ids = {a for c in charts for d in c["days"] for a in d["apps"]}
    return {"charts": charts, "apps": {str(a): [f"Game {a}", "Puzzle" if a % 2 else "Casual", None] for a in ids}, "totals": {"chart_days": 3, "verified": 0}, **kw}


def text(out):
    return " ".join(i["text"] for s in out["data"]["sections"] for i in s["items"])


def test_only_lists_complete_on_both_days_are_compared():
    good = chart("a", (D3, [1, 2, 3], None), (D2, [2, 1, 4], None))
    skipped = chart("b", (D3, [5, 6], None), (D1, [6, 7], None), country="gb")     # the day before is missing
    old = chart("c", (D2, [8], None), (D1, [9], None), country="de")               # nothing complete today
    out = compare(ctx([good, skipped, old]))
    assert (out["day"], out["previous"]) == (D3, D2)
    assert [x["compared"] for x in out["lists"]] == [True, False]
    assert {x["chart_id"] for x in out["left_out"]} == {"b", "c"}
    a = out["lists"][0]
    assert a["entered"] == [(3, 3)] and a["left"] == [(3, 4)] and sorted(a["moved"]) == [(1, 2, 1), (2, 1, 2)]
    t = text(write(ctx([good, skipped, old])))
    assert "1 game came onto a list we read and 1 left one, across 1 list." in t
    assert "Germany · Top Free is left out of the comparison" in t and "United Kingdom · Top Free is left out" in t


def test_holes_in_a_list_keep_their_real_positions():
    out = compare(ctx([chart("a", (D3, [1, 2], [1, 5]), (D2, [1, 2], [1, 9]))]))
    assert out["lists"][0]["moved"] == [(2, 9, 5)]


def test_one_day_gives_no_change_sentences():
    out = write(ctx([chart("a", (D3, [1, 2], None))]))
    assert out["previous_day"] is None and out["data"]["compared"] == 0 and out["data"]["entered"] == 0
    assert "nothing can be compared" in text(out)
    assert not any(s["key"] in ("entered", "moved", "genres") for s in out["data"]["sections"])
    assert write({"charts": []})["day"] is None


def test_moves_near_the_top_count_more_and_noise_is_left_out():
    assert weight(40, 10) > weight(95, 65) > 0 > weight(10, 40)
    up, down = movers([{"chart_id": "a", "moved": [(1, 40, 10), (2, 95, 65), (3, 10, 10 + MIN_PLACES - 1), (4, 5, 30)]}, {"chart_id": "b", "moved": [(1, 20, 8)]}])
    assert [m["app"] for m in up] == [1, 2] and [m["app"] for m in down] == [4]
    assert up[0]["lists"] == 2 and up[0]["chart_id"] == "a"


def test_every_sentence_has_a_kind_and_a_link_and_ideas_are_never_facts():
    opp = {"opp_key": "all|trait|x", "name": "Merging", "position": 1, "coverage": 70, "n_games": 9, "opp_type": "trait", "demand_low": 40, "demand_high": 60, "before": {"coverage": 60}}
    out = write(ctx([chart("a", (D3, [1, 2, 3], None), (D2, [2, 1, 4], None), country="tr"), chart("b", (D3, [2], None), (D2, [2], None))], opportunities=[opp],
                    new_games=[{"app_id": 1, "cohort": "genre_list"}], quality=[{"label": "Failed or late jobs", "subject": "x", "detail": "y", "level": "problem"}]))
    items = [(s["key"], i) for s in out["data"]["sections"] for i in s["items"]]
    assert all(i["kind"] in ("fact", "estimate", "hypothesis", "gap") and i["links"] and i["links"][0]["to"].startswith("/") for _, i in items)
    assert {i["kind"] for k, i in items if k == "investigate"} == {"hypothesis"}
    assert {i["kind"] for k, i in items if k == "stronger"} == {"estimate"}
    t = text(out)
    assert "New to us does not mean newly released" in t and "not to call anything a trend" in t
    assert "2 games on Türkiye's Top Free list are on none of the other App Store rankings we read" in t
    for word in ("because", "caused", "thanks to", "will ", "success"):
        assert word not in t.lower()
    json.dumps(out)


def test_chinese_stores_never_count_towards_app_store_genres():
    out = write(ctx([chart("t", (D3, list(range(1, 11)), None), (D2, list(range(11, 21)), None), store="taptap_cn", country="cn", type="hot")]))
    assert not any(s["key"] == "genres" for s in out["data"]["sections"])
    assert "not all of China" in text(out)
