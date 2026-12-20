"""HTTP client behaviour, with a fake session (no network)."""
import json

import pytest

from tracker.http import BlockedError, HttpClient, RobotsDisallowed


class FakeResp:
    def __init__(self, status=200, text="ok", ctype="text/html"):
        self.status_code, self.text, self.headers = status, text, {"Content-Type": ctype}

    def json(self):
        return json.loads(self.text)


class FakeSession:
    def __init__(self, responses):
        self.responses = responses   # url-substring -> list of FakeResp (consumed in order)
        self.headers = {}
        self.calls = []

    def get(self, url, timeout=None, params=None, headers=None):
        self.calls.append(url)
        for key, queue in self.responses.items():
            if key in url:
                return queue.pop(0) if len(queue) > 1 else queue[0]
        raise AssertionError(f"unexpected url {url}")


def client(responses):
    return HttpClient(sleep=lambda s: None, session=FakeSession(responses))


def test_retry_then_success():
    c = client({"robots.txt": [FakeResp(404)], "/page": [FakeResp(503), FakeResp(200, "fine")]})
    assert c.get("https://example.com/page").text == "fine"


def test_429_blocks_host_for_rest_of_run():
    c = client({"robots.txt": [FakeResp(404)], "/a": [FakeResp(429)], "/b": [FakeResp(200)]})
    with pytest.raises(BlockedError):
        c.get("https://example.com/a")
    with pytest.raises(BlockedError):
        c.get("https://example.com/b")          # never sent
    assert not any("/b" in u for u in c.session.calls)


def test_challenge_page_blocks():
    c = client({"robots.txt": [FakeResp(404)], "/x": [FakeResp(200, "<title>Just a moment...</title>")]})
    with pytest.raises(BlockedError):
        c.get("https://example.com/x")


def test_robots_disallow_respected():
    c = client({"robots.txt": [FakeResp(200, "User-agent: *\nDisallow: /webapiv2/", "text/plain")]})
    with pytest.raises(RobotsDisallowed):
        c.get("https://www.taptap.cn/webapiv2/app-top/v2/hits")


def test_apple_d1_exemption():
    # itunes.apple.com disallows /*/rss/* for crawlers; decision D1 allows the documented feeds.
    c = client({"/us/rss/": [FakeResp(200, "{}", "application/json")]})
    assert c.get("https://itunes.apple.com/us/rss/topfreeapplications/limit=100/genre=6014/json").text == "{}"
    assert not any("robots.txt" in u for u in c.session.calls)
