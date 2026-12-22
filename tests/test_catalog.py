"""The Python catalog must match the seed and hardening migrations."""
from tracker.catalog import build_catalog


def test_catalog_counts():
    charts = build_catalog()
    assert len(charts) == 78 and sum(c.active for c in charts) == 48     # + tr x4, jp x2, kr x2 (0008)
    assert not any(c.active for c in charts if c.source_id == "appbrain_web")      # D3
    assert all(c.country == "cn" for c in charts if c.store_id in ("taptap_cn", "xiaomi_cn", "9game_cn"))
    assert not any(c.country == "cn" for c in charts if c.store_id == "google_play")


def test_thresholds_are_source_specific():
    by_id = {c.chart_id: c for c in build_catalog()}
    assert by_id["apple_app_store:us:top_free"].min_complete_rows == 95
    assert by_id["apple_app_store:us:new_releases"].min_complete_rows == 1
    assert by_id["taptap_cn:cn:hot"].min_complete_rows == 10
    assert by_id["xiaomi_cn:cn:game_top_list"].min_complete_rows == 100
    assert by_id["9game_cn:cn:daily"].min_complete_rows == 20
    assert all(c.min_complete_rows <= (c.expected_depth or 1) for c in by_id.values())


def test_catalog_matches_database(db):
    rows = db.execute("select chart_id, source_id, coalesce(expected_depth, 0), rank_basis, is_ranking, active, "
                      "min_complete_rows, max_rank from charts").fetchall()
    py = {(c.chart_id, c.source_id, c.expected_depth or 0, c.rank_basis, c.is_ranking, c.active,
           c.min_complete_rows, c.max_rank) for c in build_catalog()}
    assert set(rows) == py
