"""Phase 3C.8 without a database: discovery, languages, labels, point-in-time forecast tests."""
import datetime as dt
import json

import numpy as np

from tests.test_google_play import FakeHttp, FakeResp, FakeStore, read
from tests.trend_market import START, Market, analyse
from tracker.intel import taxonomy, taxonomy_docs
from tracker.models import AppInfo, description_lang, now_utc
from tracker.sources import apple
from tracker.sources import google_play as gp
from tracker.storage import RpcStore


def item(package, genre):
    x = [None] * 15
    x[0], x[3], x[5], x[14] = [package, 7], package.split(".")[-1], genre, "Dev"
    return x


def page(similar=("com.a.one",), more=("com.b.two",), genre="Puzzle"):
    block = [[[[item(p, genre) for p in more], ["More by Dev", None]], [[item(p, "Tools") for p in ("com.t.tool",)] + [item(p, genre) for p in similar], ["Similar games"]],
              [[item("com.x.other", genre)], ["You might also like"]]]]
    return read("play_details_coc.html") + f"<script>AF_initDataCallback({{key: 'ds:8', hash: '1', data:{json.dumps(block)}, sideChannel: {{}}}});</script>"


def test_lists_under_a_game_are_read_as_suggestions_of_games_only():
    rel = gp.parse_related(page())
    assert {(r["relation"], r["store_app_id"]) for r in rel} == {("similar", "com.a.one"), ("same_developer", "com.b.two")}
    assert all("rank" not in r and "position" not in r for r in rel)
    assert gp.parse_related(read("play_featured_tr.html")) == []           # editorial collections are something else


class Pages(FakeHttp):
    def get(self, url, params=None, headers=None):
        r = super().get(url, params, headers)
        return r if "category/GAME" in url else FakeResp(page())


class Waiting(FakeStore):
    def related_due(self):
        return [f"com.found.g{i}" for i in range(50)]


def test_found_games_use_only_requests_that_are_left_over():
    for details, probes in ((5, 5), (1, 2)):
        http = Pages(missing={"com.nobody.missing"})
        out = gp.collect(http, Waiting(), countries=("us",), max_details=details, max_probes=probes)
        asked = [p["id"] for u, p in http.calls if "details" in u]
        assert len(asked) <= details + probes
        assert sum(a.startswith("com.found.") for a in asked) == details + probes - 1 - 2      # one featured game and two probes come first
        assert not out.results and out.related and out.related_pages


def test_developer_numbers_travel_apart_from_the_snapshot():
    got = apple.parse_lookup(json.loads(read("apple_lookup.json")), "us", now_utc())
    assert got[0].developer_id == "305003647" and "developer_id" not in got[0].to_row()
    assert apple._artist_id("https://apps.apple.com/us/developer/scopely-inc/id305003647?uo=2") == "305003647" and apple._artist_id(None) is None
    calls = []
    RpcStore(lambda n, p: calls.append((n, p)) or {}).save_apps(1, got + [AppInfo("google_play", "a.b", "us", "x", now_utc())])
    assert [n for n, _ in calls] == ["ingest_app_snapshots", "store_developer_ids"] and all(r["developer_id"] for r in calls[1][1]["rows"])


def test_languages_are_recognised_by_their_words():
    texts = {"it": "Benvenuto nel gioco di calcio: gioca con i tuoi amici, crea la tua squadra e vinci ogni partita con le stelle più forti del mondo. Il gioco è gratis.",
             "es": "Bienvenido al juego de fútbol: juega con tus amigos, crea tu equipo y gana todos los partidos con las estrellas más fuertes del mundo. El juego es gratis para todos.",
             "de": "Willkommen im Spiel: spiele mit deinen Freunden, baue dein Team auf und gewinne jedes Spiel. Das ist der Weg für dich und die Mannschaft.",
             "fr": "Bienvenue dans le jeu : jouez avec vos amis, créez votre équipe et gagnez tous les matchs avec les étoiles du monde. Le jeu est gratuit pour vous.",
             "pt": "Bem-vindo ao jogo de futebol: jogue com seus amigos, crie sua equipe e vença todas as partidas com os craques do mundo. O jogo é grátis para você.",
             "tr": "Kendi çay ocağını işlet! Demliği ocağa koy, bardakları doldur, esnafa sıcak sıcak yetiştir. Her müşteri kendi kıvamını ister.",
             "en": "Welcome to the game: play with your friends, build your team and win all of the matches with the best players. It is free for you and your friends.",
             "ja": "友達と一緒に遊べる新しいパズルゲームです。毎日たのしいステージが待っています。", "ko": "친구와 함께 즐기는 새로운 퍼즐 게임입니다.", "zh": "和朋友一起玩的全新益智游戏，每天都有新的关卡。"}
    assert {k: description_lang(v) for k, v in texts.items()} == {k: k for k in texts}
    assert description_lang("BrhtRnkParity är ett offline-kortbord. Två kort försvinner bara om båda reglerna uppfylls.") == "und"       # Swedish: not guessed


NEW = ["stacking", "drawing", "spatial_packing", "extraction", "survival_waves", "skill_combinations", "incremental_upgrades", "fishing", "social_deduction"]


def test_labels_have_definitions_and_old_ones_survive(monkeypatch):
    attrs = {a["key"]: a for a in taxonomy.attributes()}
    for k in NEW:
        a = attrs[k]
        assert a["description"] and a["examples_yes"] and a["examples_no"] and a["synonyms"] and a["evidence_rule"] and a["prompts"] and len(a["keywords"]) >= 5
    assert set(taxonomy_docs.EXAMPLES) <= set(attrs) and set(taxonomy_docs.MECHANIC_AREA) == {k for k, a in attrs.items() if a["dimension"] == "mechanic"}
    assert all(a["role"] in taxonomy_docs.AREAS for a in attrs.values())
    assert attrs["fantasy"]["role"] == "theme" and attrs["gacha"]["role"] == "monetization" and attrs["merge"]["role"] == "puzzle" and attrs["loop_bet_spin_win"]["role"] == "core_loop"
    before = taxonomy.version()
    monkeypatch.setitem(taxonomy_docs.EXAMPLES, "merge", (["x"], ["y"]))
    assert taxonomy.version() == before                 # an explanation is no reason to classify every game again


def test_forecasts_are_tested_on_what_was_written_down_each_day():
    e = analyse(Market(100, seed=3))
    ev, new = e.forecasts()
    assert new == [] and all(x["state"] == "not_enough_history" and x["basis"] == "recorded" for x in ev)      # today's view of old days is no evidence
    days = [str(START + dt.timedelta(days=i)) for i in range(100)]
    e.ctx["recorded"] = {r["seg_key"]: [[d, float(np.exp(y))] for d, y in zip(days, r["_y"])][30:] for r in e.rows if r["scope"] == "all"}
    ev, new = e.forecasts()
    assert new and all(x["state"] in ("beats_baseline", "no_better_than_baseline") for x in ev if x["horizon"] <= 7)


def test_archive_refuses_the_public_repository_and_cannot_delete():
    import pathlib
    import subprocess
    import sys
    root = pathlib.Path(__file__).resolve().parents[1]
    r = subprocess.run([sys.executable, str(root / "tools/archive.py"), "--before", "2026-01-01", "--out", str(root / "archive")], capture_output=True, text=True)
    assert r.returncode == 2 and "public repository" in r.stderr and not (root / "archive").exists()
    code = (root / "tools/archive.py").read_text(encoding="utf-8")
    assert not any(w in code.lower() for w in ("delete from", "truncate", "drop table"))
