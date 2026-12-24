"""A statement timeout is repeated once, only for steps that are safe to repeat."""
import pytest

from tracker import storage


class Reply:
    def __init__(self, code, text):
        self.status_code, self.text = code, text

    def json(self):
        return {"ok": 1}


class Session:
    def __init__(self, *replies):
        self.headers, self.replies, self.calls = {}, list(replies), 0

    def post(self, *a, **k):
        self.calls += 1
        return self.replies.pop(0)


SLOW = Reply(500, '{"code":"57014","message":"canceling statement due to statement timeout"}')


@pytest.mark.parametrize("name, replies, calls, ok", [
    ("intel_derive_rules", (SLOW, Reply(200, "{}")), 2, True), ("intel_derive_rules", (SLOW, SLOW), 2, False),
    ("intel_derive_rules", (Reply(500, '{"code":"23505"}'),), 1, False), ("ingest_chart_snapshot", (SLOW,), 1, False)])
def test_one_retry(monkeypatch, name, replies, calls, ok):
    waits = []
    monkeypatch.setattr(storage.time, "sleep", waits.append)
    s = Session(*replies)
    st = storage.SupabaseStore("https://x.invalid", "k", s)
    if ok:
        assert st._post_rpc(name, {}) == {"ok": 1}
    else:
        with pytest.raises(storage.StorageError):
            st._post_rpc(name, {})
    assert s.calls == calls and len(waits) == calls - 1
