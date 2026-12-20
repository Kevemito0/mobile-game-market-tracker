"""HTTP client behaviour, with a fake session (no network)."""
import json

import pytest

import requests

from tracker.http import BlockedError, BudgetExceeded, HttpClient, RobotsDisallowed, RobotsUnavailable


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
                item = queue.pop(0) if len(queue) > 1 else queue[0]
                if isinstance(item, Exception):
                    raise item
                return item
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


# --- finding 5: robots.txt fails closed -----------------------------------------

@pytest.mark.parametrize("robots", [
    [requests.ConnectionError("down")],
    [requests.Timeout("slow")],
    [FakeResp(500)],
    [FakeResp(503)],
    [FakeResp(418)],
])
def test_robots_unverifiable_means_no_fetch(robots):
    c = client({"robots.txt": robots, "/page": [FakeResp(200, "content")]})
    with pytest.raises(RobotsUnavailable):
        c.get("https://example.com/page")
    with pytest.raises(RobotsUnavailable):           # remembered for the run, robots.txt not re-fetched endlessly
        c.get("https://example.com/other")
    assert not any("/page" in u or "/other" in u for u in c.session.calls)
    assert sum("robots.txt" in u for u in c.session.calls) <= 3      # 1 try + 2 retries at most


def test_robots_429_blocks_host():
    c = client({"robots.txt": [FakeResp(429)], "/page": [FakeResp(200)]})
    with pytest.raises(BlockedError):
        c.get("https://example.com/page")
    assert "example.com" in c.blocked and not any("/page" in u for u in c.session.calls)


def test_robots_transient_error_then_ok():
    c = client({"robots.txt": [FakeResp(503), FakeResp(200, "User-agent: *\nAllow: /", "text/plain")],
                "/page": [FakeResp(200, "content")]})
    assert c.get("https://example.com/page").text == "content"


def test_robots_404_means_no_rules():
    c = client({"robots.txt": [FakeResp(404)], "/page": [FakeResp(200, "content")]})
    assert c.get("https://example.com/page").text == "content"


# --- finding 6: request caps count every attempt ----------------------------------

def test_host_cap_counts_retries_and_robots():
    c = HttpClient(sleep=lambda s: None, host_limits={"example.com": 3},
                   session=FakeSession({"robots.txt": [FakeResp(404)], "/p": [FakeResp(503)]}))
    with pytest.raises(BudgetExceeded):
        c.get("https://example.com/p")               # robots + 2 attempts = 3; the 2nd retry is refused
    with pytest.raises(BudgetExceeded):
        c.get("https://example.com/p")
    assert len(c.session.calls) == 3 and c.remaining("example.com") == 0


def test_apple_cap_is_configured():
    assert HttpClient(session=FakeSession({})).remaining("itunes.apple.com") == 49
