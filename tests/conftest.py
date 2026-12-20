import os
import sys
from datetime import datetime, timezone

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
FIXTURES = os.path.join(ROOT, "tests", "fixtures")


@pytest.fixture
def fixture_text():
    def _read(name: str) -> str:
        with open(os.path.join(FIXTURES, name), encoding="utf-8") as fh:
            return fh.read()
    return _read


@pytest.fixture
def ts():
    return datetime(2026, 12, 20, 20, 0, tzinfo=timezone.utc)
