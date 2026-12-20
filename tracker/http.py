"""Polite HTTP client.

* Per-host minimum interval between requests.
* robots.txt is checked before every request (with the documented D1 exemptions).
  It fails closed: if robots.txt cannot be read (network error, 429, 5xx), the host
  is treated as off-limits for the rest of the run. Only 404/410 mean "no rules".
* Per-host hard request caps (config.HOST_REQUEST_LIMITS) count every request,
  retries and robots.txt included.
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

from .config import DEFAULT_INTERVAL, HOST_INTERVALS, HOST_REQUEST_LIMITS, ROBOTS_EXEMPT, USER_AGENT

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


class RobotsUnavailable(FetchError):
    """robots.txt could not be verified, so the host is not fetched (fail closed)."""


class BudgetExceeded(FetchError):
    """The per-run request cap for this host is used up."""


_NO_RULES = "no-rules"   # robots.txt answered 404/410: everything allowed


class HttpClient:
    def __init__(self, timeout_s: int = 30, max_retries: int = 2, sleep=time.sleep, session=None,
                 host_limits: dict[str, int] | None = None):
        self.session = session or requests.Session()
        self.session.headers.update({"User-Agent": USER_AGENT})
        self.timeout_s = timeout_s
        self.max_retries = max_retries
        self._sleep = sleep
        self._last: dict[str, float] = {}
        self._robots: dict[str, robotparser.RobotFileParser | str] = {}
        self.host_limits = dict(HOST_REQUEST_LIMITS if host_limits is None else host_limits)
        self.blocked: dict[str, str] = {}
        self.requests_per_host: Counter = Counter()

    # -- politeness -------------------------------------------------------
    def _wait(self, host: str):
        gap = HOST_INTERVALS.get(host, DEFAULT_INTERVAL)
        elapsed = time.monotonic() - self._last.get(host, float("-inf"))
        if elapsed < gap:
            self._sleep(gap - elapsed)

    def remaining(self, host: str) -> float:
        """Requests still allowed to host in this run (inf when uncapped)."""
        limit = self.host_limits.get(host)
        return float("inf") if limit is None else max(0, limit - self.requests_per_host[host])

    def _raw_get(self, url: str, **kw) -> requests.Response:
        host = urlparse(url).netloc
        if self.remaining(host) <= 0:
            raise BudgetExceeded(f"request cap of {self.host_limits[host]} for {host} reached in this run")
        self._wait(host)
        try:
            return self.session.get(url, timeout=self.timeout_s, **kw)
        finally:
            self._last[host] = time.monotonic()
            self.requests_per_host[host] += 1

    def _load_robots(self, scheme: str, host: str):
        """Fetch robots.txt once per run. Returns a parser, _NO_RULES, or raises RobotsUnavailable."""
        url = f"{scheme}://{host}/robots.txt"
        problem = "no response"
        for attempt in range(self.max_retries + 1):
            if attempt:
                self._sleep(2 ** attempt)
            try:
                r = self._raw_get(url)
            except BudgetExceeded:
                raise
            except requests.RequestException as e:
                problem = type(e).__name__
                continue
            if r.status_code == 200:
                rp = robotparser.RobotFileParser()
                rp.parse(r.text.splitlines())
                return rp
            if r.status_code in (404, 410):
                return _NO_RULES
            if r.status_code in (401, 403):
                rp = robotparser.RobotFileParser()
                rp.disallow_all = True
                return rp
            if r.status_code in BLOCK_STATUS:
                self.blocked[host] = f"HTTP {r.status_code} on robots.txt"
                raise BlockedError(f"HTTP {r.status_code} from {host} robots.txt; stopping requests to this host",
                                   r.status_code)
            problem = f"HTTP {r.status_code}"
            if r.status_code not in RETRYABLE_STATUS:
                break
        raise RobotsUnavailable(f"robots.txt of {host} could not be verified ({problem}); host skipped")

    def robots_allows(self, url: str) -> bool:
        p = urlparse(url)
        if any(p.path.startswith(pre) for pre in ROBOTS_EXEMPT.get(p.netloc, ())):
            return True
        if p.netloc not in self._robots:
            try:
                self._robots[p.netloc] = self._load_robots(p.scheme, p.netloc)
            except RobotsUnavailable as e:
                self._robots[p.netloc] = str(e)       # remembered: no retry storm within the run
                raise
        rp = self._robots[p.netloc]
        if rp == _NO_RULES:
            return True
        if isinstance(rp, str):
            raise RobotsUnavailable(rp)
        return rp.can_fetch(USER_AGENT, url)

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
