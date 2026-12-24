"""Phase 3C.9B: the matrix behind the map, the network, the heatmaps and the regional pages (migration 0036)."""
import numpy as np
import pytest
from psycopg import errors

from tests.test_dataset_db import UID, d  # noqa: F401  (fixture)
from tests.test_mechanics_db import intel, mech  # noqa: F401  (fixtures)
from tests.test_views_db import as_
from tracker.intel import atlas


def vectors(n, seed=0, groups=3):
    r = np.random.default_rng(seed)
    X = r.normal(size=(groups, 16))[np.arange(n) % groups] + 0.15 * r.normal(size=(n, 16))
    return X / np.linalg.norm(X, axis=1, keepdims=True)


@pytest.fixture
def flat(monkeypatch):
    """Stands in for UMAP: a fixed projection, turned by 90 degrees whenever it starts from an earlier map."""
    turn = np.array([[0.0, -1.0], [1.0, 0.0]])
    monkeypatch.setattr(atlas, "_fit", lambda X, init: X[:, :2] @ (np.eye(2) if isinstance(init, str) else turn) * 3 + 5)


def test_a_redrawn_map_is_turned_back_onto_the_last_one(flat):
    X, ids = vectors(60), list(range(100, 160))
    first, note = atlas.layout(ids[:50], X[:50], "m", None)
    assert (first["version"], note["kind"], note["new_games"]) == (1, "full", 50)
    second, note = atlas.layout(ids, X, "m", first)
    assert (second["version"], note["kind"], note["new_games"]) == (1, "update", 10)
    old, new = dict(zip(first["ids"], first["xy"])), dict(zip(second["ids"], second["xy"]))
    assert max(np.hypot(*(np.array(old[i]) - new[i])) for i in old) < 0.5 and note["quality"]["moved_p95"] < 0.001
    assert atlas.layout(ids, X, "m", second) == (second, None)          # nothing changed, nothing drawn


def test_another_model_or_method_starts_a_new_version(flat, monkeypatch):
    X, ids = vectors(40), list(range(40))
    first, _ = atlas.layout(ids, X, "m", None)
    assert atlas.layout(ids, X, "other", first)[0]["version"] == 2
    monkeypatch.setattr(atlas, "PARAMS", {**atlas.PARAMS, "n_neighbors": 30})
    assert atlas.layout(ids, X, "m", first)[0]["version"] == 2


def test_umap_gives_the_same_map_twice():
    pytest.importorskip("umap")
    X, ids = vectors(90), list(range(90))
    a, b = (atlas.layout(ids, X, "m", None)[0] for _ in range(2))
    assert a["xy"] == b["xy"] and a["quality"]["trust"] > 0.6


def ctx(n=30, **k):
    games = [[i, [i, 1000 + i], "genre_puzzle", ["google_play"], ["google_play:tr"], None, None, ["merge"] if i < 6 else [], ["farm"] if i % 2 else []] for i in range(n)]
    return {"model": "m", "traits": ["merge", "farm", "genre_puzzle"], "games": games, "lists": {}, "rules": [], "same_tag": [], "clusters": [[1, "x", list(range(6))], [2, "y", list(range(6, 9))]], "previous": None, **k}


def test_each_game_is_one_dot_even_with_two_store_pages(flat):
    data, note, problem = atlas.build(ctx(), [*range(20), *range(1000, 1025)], vectors(45))
    assert problem is None and note["games"] == 25 and data["map"]["ids"] == list(range(25))
    assert [3, 3] not in data["pages"] and [1003, 3] in data["pages"]
    assert data["games"][0][2] == [0] and data["games"][29][2] == [] and data["games"][29][3] == [1]   # checked and suggested stay apart
    assert [(g[0], g[1], g[5]) for g in data["groups"]] == [(1, "merge", 6)]                           # three games are no group


def test_counts_are_kept_when_the_map_cannot_be_drawn(monkeypatch):
    def broken(X, init): raise RuntimeError("no umap")
    monkeypatch.setattr(atlas, "_fit", broken)
    data, note, problem = atlas.build(ctx(), list(range(30)), vectors(30))
    assert note is None and "no umap" in problem and data["map"] is None and len(data["games"]) == 30


def test_context_and_storage(d):
    d.db.execute("delete from view_data where view_key = 'atlas'")
    a = d.app("apple_app_store", "1", "Merge Garden", "Dev A")
    d.names()
    c = d.rpc("atlas_context", {})
    assert [g[0] for g in c["games"] if a in g[1]] == [a] and c["previous"] is None
    note = {"version": 1, "kind": "full", "method": "umap", "model": "m", "games": 1, "new_games": 1, "quality": {"k": 10}}
    d.rpc("view_store", {"view_key": "atlas", "version": "1", "data": {"map": {"version": 1}}, "projection": note})
    assert d.rpc("atlas_context", {})["previous"]["map"] == {"version": 1}
    d.rpc("view_store", {"view_key": "atlas", "version": "1", "data": {"map": {"version": 1}}, "projection": None})
    assert as_(d.db, UID, "select count(*) from projection_runs")[0][0] == 1
    for sql in ("select atlas_context('{}')", "select view_store('{}')", "delete from projection_runs"):
        with pytest.raises(errors.InsufficientPrivilege):
            as_(d.db, UID, sql)
    d.db.execute("delete from view_data where view_key = 'atlas'")
