"""Polite HTTP client.

* Per-host minimum interval between requests.
* robots.txt is checked before every request (with the documented D1 exemptions).
* Retries only transient failures (network errors, 500/502/503/504) with backoff.
* A block (403, 429, 567 or a bot-challenge page) stops ALL further requests to
  that host for the rest of the run. Nothing tries to get around it.
"""
from __future__ import annotations

import time
from collections import Counter
from urllib import robotparser
from urllib.parse import urlparse

import requests

from .config import DEFAULT_INTERVAL, HOST_INTERVALS, ROBOTS_EXEMPT, USER_AGENT

RETRYABLE_STATUS = {500, 502, 503, 504}
BLOCK_STATUS = {403, 429, 567}
CHALLENGE_MARKERS = ("just a moment...", "verify you are human", "captcha", "请求已被站点的安全策略拦截")


class FetchError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class BlockedError(FetchError):
    """The host refused us. The run stops talking to it."""


class RobotsDisallowed(FetchError):
    pass


class HttpClient:
    def __init__(self, timeout_s: int = 30, max_retries: int = 2, sleep=time.sleep, session=None):
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT})
        self.timeout_s = timeout_s
        self.max_retries = max_retries
        self._sleep = sleep
        self._last: dict[str, float] = {}
        self._robots: dict[str, robotparser.RobotFileParser | None] = {}
        self.blocked: dict[str, str] = {}
        self.requests_per_host: Counter = Counter()

    # -- politeness -------------------------------------------------------
    def _wait(self, host: str):
        gap = HOST_INTERVALS.get(host, DEFAULT_INTERVAL)
        elapsed = time.monotonic() - self._last.get(host, float("-inf"))
        if elapsed < gap:
            self._sleep(gap - elapsed)

    def _raw_get(self, url: str, **kw) -> requests.Response:
        host = urlparse(url).netloc
        self._wait(host)
        try:
            return self.session.get(url, timeout=self.timeout_s, **kw)
        finally:
            self._last[host] = time.monotonic()
            self.requests_per_host[host] += 1

    def robots_allows(self, url: str) -> bool:
        p = urlparse(url)
        if any(p.path.startswith(pre) for pre in ROBOTS_EXEMPT.get(p.netloc, ())):
            return True
        if p.netloc not in self._robots:
            rp = None
            try:
                r = self._raw_get(f"{p.scheme}://{p.netloc}/robots.txt")
                if r.status_code == 200:
                    rp = robotparser.RobotFileParser()
                    rp.parse(r.text.splitlines())
                elif r.status_code in (401, 403):
                    rp = robotparser.RobotFileParser()
                    rp.disallow_all = True
            except requests.RequestException:
                rp = None
            self._robots[p.netloc] = rp  # None = no robots.txt -> allowed
        rp = self._robots[p.netloc]
        return True if rp is None else rp.can_fetch(USER_AGENT, url)

    # -- public API -------------------------------------------------------
    def get(self, url: str, params: dict | None = None, headers: dict | None = None) -> requests.Response:
        host = urlparse(url).netloc
        if host in self.blocked:
            raise BlockedError(f"{host} blocked earlier in this run: {self.blocked[host]}")
        full = requests.Request("GET", url, params=params).prepare().url
        if not self.robots_allows(full):
            raise RobotsDisallowed(f"robots.txt disallows {full}")
        last_err: FetchError | None = None
        for attempt in range(self.max_retries + 1):
            if attempt:
                self._sleep(2 ** attempt)  # 2 s, 4 s
            try:
                r = self._raw_get(url, params=params, headers=headers)
            except requests.RequestException as e:
                last_err = FetchError(f"{type(e).__name__}: {e}"[:300])
                continue
            if r.status_code in BLOCK_STATUS:
                self.blocked[host] = f"HTTP {r.status_code}"
                raise BlockedError(f"HTTP {r.status_code} from {host}; stopping requests to this host", r.status_code)
            if r.status_code in RETRYABLE_STATUS:
                last_err = FetchError(f"HTTP {r.status_code}", r.status_code)
                continue
            if r.status_code != 200:
                raise FetchError(f"HTTP {r.status_code}", r.status_code)
            head = r.text[:3000].lower() if "html" in r.headers.get("Content-Type", "") else ""
            if any(m in head for m in CHALLENGE_MARKERS) and len(r.text) < 20000:
                self.blocked[host] = "bot challenge"
                raise BlockedError(f"Bot-challenge page from {host}; stopping requests to this host", r.status_code)
            return r
        raise last_err or FetchError("request failed")
