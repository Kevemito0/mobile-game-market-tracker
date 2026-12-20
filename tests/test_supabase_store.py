"""SupabaseStore speaks PostgREST /rpc/ correctly (fake HTTP, no network)."""
import json

import pytest

from tracker.storage import StorageError, SupabaseStore


class Resp:
    def __init__(self, status, body):
        self.status_code, self.text = status, json.dumps(body)

    def json(self):
        return json.loads(self.text)


class Session:
    def __init__(self, status=200, body=7):
        self.headers, self.posts, self.status, self.body = {}, [], status, body

    def post(self, url, data=None, timeout=None):
        self.posts.append((url, json.loads(data)))
        return Resp(self.status, self.body)


def test_rpc_call_shape_and_keys():
    s = Session()
    store = SupabaseStore("https://x.supabase.co/", "sb_secret_abc", session=s)
    assert store.start_run("schedule", "abc123") == 7
    url, body = s.posts[0]
    assert url == "https://x.supabase.co/rest/v1/rpc/start_collection_run"
    assert body == {"payload": {"trigger": "schedule", "code_version": "abc123"}}
    assert s.headers["apikey"] == "sb_secret_abc" and "Authorization" not in s.headers
    s2 = Session()
    SupabaseStore("https://x.supabase.co", "eyJlegacy", session=s2)
    assert s2.headers["Authorization"] == "Bearer eyJlegacy"


def test_http_error_raises_storage_error():
    store = SupabaseStore("https://x.supabase.co", "k", session=Session(409, {"message": "duplicate key"}))
    with pytest.raises(StorageError, match="409"):
        store.start_run("manual", None)


def test_missing_settings_refused():
    with pytest.raises(StorageError):
        SupabaseStore(None, "k")
