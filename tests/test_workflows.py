"""Every workflow file must be valid YAML with jobs; GitHub only reports a broken file after the push."""
import glob
import os

import pytest

yaml = pytest.importorskip("yaml")
ROOT = os.path.join(os.path.dirname(__file__), "..", ".github", "workflows")


@pytest.mark.parametrize("path", sorted(glob.glob(os.path.join(ROOT, "*.yml"))), ids=os.path.basename)
def test_workflow_is_valid(path):
    with open(path, encoding="utf-8") as f:
        w = yaml.safe_load(f)
    assert all(j.get("steps") for j in w["jobs"].values())


def test_trends_run_between_gaps_and_scores():
    with open(os.path.join(ROOT, "intelligence.yml"), encoding="utf-8") as f:
        runs = [s.get("run", "") for s in yaml.safe_load(f)["jobs"]["intel"]["steps"]]
    at = [next(i for i, r in enumerate(runs) if f"python -m tracker {c} " in r) for c in ("gaps", "trends", "scores")]
    assert at == sorted(at)
