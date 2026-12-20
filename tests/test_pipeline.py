"""End-to-end pipeline with fixture-backed fake HTTP and the JSON store (no network, no database)."""
import json

from tracker.config import Settings
from tracker.http import HttpClient
from tracker.pipeline import run
from tracker.storage import JsonStore
from tests.test_http import FakeResp, FakeSession


def test_pipeline_9game_and_xiaomi(tmp_path, fixture_text):
    html_9 = fixture_text("9game_daily.html")
    session = FakeSession({
        "robots.txt": [FakeResp(404)],
        "a.9game.cn/rank/": [FakeResp(200, html_9)],
        "catTopList/15": [FakeResp(200, fixture_text("xiaomi_page1.html")),
                          FakeResp(200, fixture_text("xiaomi_page_empty.html"))],
    })
    http = HttpClient(sleep=lambda s: None, session=session)
    store = JsonStore(str(tmp_path))
    summary = run(store, Settings(supabase_url=None, supabase_key=None), only=["9game", "xiaomi"],
                  trigger="test", http=http)
    assert summary["status"] == "partial"           # xiaomi page 1 only: 33 of 105 expected rows
    assert summary["charts"] == {"ok": 3, "partial": 1}
    data = json.load(open(summary["stored_at"], encoding="utf-8"))
    ids = {c["chart_id"]: c for c in data["charts"]}
    assert ids["9game_cn:cn:daily"]["entries"][0]["store_app_id"] == "wjmtjq"
    assert ids["xiaomi_cn:cn:game_top_list"]["status"] == "partial"
    # every app snapshot keeps its source and never invents missing fields
    xi = [a for a in data["apps"] if a["store_id"] == "xiaomi_cn"]
    assert xi and all(a["rating"] is None and a["developer"] is None for a in xi)
