"""Finding 10: destructive database tests only ever run against a disposable local database."""
import pytest

from tests.dbguard import UnsafeTestDatabase, check_admin_url, check_scratch_name, with_dbname

OK = {"TRACKER_DESTRUCTIVE_DB_TESTS": "1"}


@pytest.mark.parametrize("url", [
    "postgresql://postgres@localhost:5432/postgres",
    "postgresql://postgres:pw@127.0.0.1/postgres",
    "postgresql://postgres@/postgres?host=/var/run/postgresql",
])
def test_local_urls_accepted_with_flag(url):
    assert check_admin_url(url, OK) == url


@pytest.mark.parametrize("url, env, reason", [
    ("postgresql://postgres@localhost/postgres", {}, "TRACKER_DESTRUCTIVE_DB_TESTS"),
    ("postgresql://postgres@localhost/postgres", {"TRACKER_DESTRUCTIVE_DB_TESTS": "yes"}, "TRACKER_DESTRUCTIVE_DB_TESTS"),
    (None, OK, "not set"),
    ("postgresql://postgres:pw@db.ojmwzrodlnxoppvzikix.supabase.co:5432/postgres", OK, "Supabase"),
    ("postgresql://postgres.x:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres", OK, "Supabase"),
    ("postgresql://u:pw@prod.example.com/postgres", OK, "non-local"),
    ("postgresql://u:pw@localhost.example.com/postgres", OK, "non-local"),
    ("mysql://root@localhost/db", OK, "postgresql://"),
])
def test_unsafe_urls_refused(url, env, reason):
    with pytest.raises(UnsafeTestDatabase, match=reason):
        check_admin_url(url, env)


def test_only_scratch_databases_may_be_dropped():
    assert check_scratch_name("tracker_test_0a1b2c3d")
    for name in ("postgres", "tracker", "tracker_test", "tracker_test_0a1b2c3d; drop", "TRACKER_TEST_0A1B2C3D"):
        with pytest.raises(UnsafeTestDatabase):
            check_scratch_name(name)


def test_scratch_url_keeps_server_changes_database():
    assert with_dbname("postgresql://p@localhost:5432/postgres?sslmode=disable", "tracker_test_0a1b2c3d") == \
        "postgresql://p@localhost:5432/tracker_test_0a1b2c3d?sslmode=disable"
