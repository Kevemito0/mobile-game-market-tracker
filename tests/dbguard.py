"""Safety rails for tests that create, change and drop databases.

Database tests run only when BOTH are set:
  TEST_DATABASE_URL            a connection to a LOCAL PostgreSQL server
                               (localhost, 127.0.0.1, ::1 or a Unix socket)
  TRACKER_DESTRUCTIVE_DB_TESTS=1

Even then the tests never touch the database in that URL: each test session
creates its own database named tracker_test_<random>, works only there and
drops it at the end. A Supabase (or any non-local) URL is refused outright.
"""
from __future__ import annotations

import os
import re
from urllib.parse import parse_qs, urlparse

FLAG = "TRACKER_DESTRUCTIVE_DB_TESTS"
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", ""}
SCRATCH_DB = re.compile(r"^tracker_test_[0-9a-f]{8}$")


class UnsafeTestDatabase(Exception):
    pass


def _host_of(url: str) -> str:
    u = urlparse(url)
    host = u.hostname or ""
    # libpq: ?host=/path/to/socket selects a Unix socket
    q = parse_qs(u.query).get("host", [""])[0]
    if not host and q:
        host = "" if q.startswith("/") else q
    return host


def check_admin_url(url: str | None, env: dict | None = None) -> str:
    """Return url if destructive tests may use it, else raise UnsafeTestDatabase."""
    env = os.environ if env is None else env
    if not url:
        raise UnsafeTestDatabase("TEST_DATABASE_URL is not set")
    if env.get(FLAG) != "1":
        raise UnsafeTestDatabase(f"{FLAG}=1 is not set")
    if not url.startswith(("postgresql://", "postgres://")):
        raise UnsafeTestDatabase("TEST_DATABASE_URL must be a postgresql:// URL")
    if "supabase" in url.lower() or "pooler" in url.lower():
        raise UnsafeTestDatabase("refusing a Supabase URL for destructive tests")
    host = _host_of(url)
    if host not in LOCAL_HOSTS:
        raise UnsafeTestDatabase(f"refusing non-local database host {host!r}")
    return url


def check_scratch_name(dbname: str) -> str:
    if not SCRATCH_DB.match(dbname):
        raise UnsafeTestDatabase(f"refusing to drop {dbname!r}: not a scratch test database")
    return dbname


def with_dbname(url: str, dbname: str) -> str:
    u = urlparse(url)
    return u._replace(path="/" + dbname).geturl()
