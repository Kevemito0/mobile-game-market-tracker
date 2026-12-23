"""Command line entry point.

    python -m tracker collect --dry-run                 # write a local JSON file, no database
    python -m tracker collect                           # write to Supabase (needs env vars)
    python -m tracker collect --only apple,taptap --dry-run
    python -m tracker translate --model-dir models    # Chinese -> English cache (offline model)

Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, optional ENABLE_APPBRAIN (see DECISIONS.md D3).
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import subprocess
import sys

from .config import Settings
from .pipeline import SOURCES, run
from .storage import JsonStore, StorageError, SupabaseStore


def _code_version() -> str | None:
    if os.environ.get("GITHUB_SHA"):
        return os.environ["GITHUB_SHA"]
    try:
        return subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, timeout=5).stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="tracker")
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("collect", help="run one collection")
    c.add_argument("--dry-run", action="store_true", help="write to a local JSON file instead of Supabase")
    c.add_argument("--output", default="output", help="folder for --dry-run files")
    c.add_argument("--only", help=f"comma-separated source groups: {','.join(SOURCES)}")
    c.add_argument("--trigger", default="manual", choices=["schedule", "manual", "test"])
    t = sub.add_parser("translate", help="machine-translate queued Chinese names, labels and descriptions")
    t.add_argument("--model-dir", required=True, help="folder with an unpacked Argos zh->en model")
    t.add_argument("--limit", type=int, default=500)
    g = sub.add_parser("intel", help="game intelligence: embeddings, suggestions, classifiers, clusters")
    g.add_argument("--encoder", choices=["sentence-transformers", "hash"], default="sentence-transformers",
                   help="hash is a test encoder, never for production data")
    g.add_argument("--model", default=None, help="Sentence Transformers model name")
    g.add_argument("--limit", type=int, default=None, help="most games to process in this run")
    g.add_argument("--full", action="store_true", help="process every game again")
    g.add_argument("--no-clusters", action="store_true")
    sub.add_parser("mechanics", help="mechanic intelligence: transactions, association rules, rare combinations")
    sub.add_parser("gaps", help="market gap detection: supply, demand indicators, findings (after mechanics)")
    args = p.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    settings = Settings()
    if args.cmd == "translate":
        from . import translate
        try:
            store = SupabaseStore(settings.supabase_url, settings.supabase_key)
        except StorageError as e:
            p.error(str(e))
        summary = translate.run(store, translate.ArgosEngine(args.model_dir), limit=args.limit)
        print(json.dumps(summary, ensure_ascii=False, indent=1))
        return 0
    if args.cmd == "intel":
        from .intel import encoders, pipeline
        try:
            store = SupabaseStore(settings.supabase_url, settings.supabase_key)
        except StorageError as e:
            p.error(str(e))
        enc = encoders.HashEncoder() if args.encoder == "hash" else encoders.SentenceEncoder(args.model or encoders.DEFAULT_MODEL)
        summary = pipeline.run(store, enc, limit=args.limit, full=args.full, code_version=_code_version(),
                               clusters=not args.no_clusters)
        print(json.dumps(summary, ensure_ascii=False, indent=1, default=str))
        return 0
    if args.cmd == "mechanics":
        from .intel import mechanics
        try:
            store = SupabaseStore(settings.supabase_url, settings.supabase_key)
        except StorageError as e:
            p.error(str(e))
        print(json.dumps(mechanics.run(store), ensure_ascii=False, indent=1, default=str))
        return 0
    if args.cmd == "gaps":
        from .intel import gaps
        try:
            store = SupabaseStore(settings.supabase_url, settings.supabase_key)
        except StorageError as e:
            p.error(str(e))
        print(json.dumps(gaps.run(store), ensure_ascii=False, indent=1, default=str))
        return 0
    only = [x.strip() for x in args.only.split(",")] if args.only else None
    if only and (bad := set(only) - set(SOURCES)):
        p.error(f"unknown source group(s): {', '.join(sorted(bad))}")
    if only and "appbrain" in only and not settings.enable_appbrain:
        logging.warning("appbrain requested but ENABLE_APPBRAIN is not set (DECISIONS.md D3): skipped")
    try:
        store = JsonStore(args.output) if args.dry_run else SupabaseStore(settings.supabase_url, settings.supabase_key)
    except StorageError as e:
        p.error(str(e))
    try:
        summary = run(store, settings, only=only, trigger=args.trigger, code_version=_code_version())
    except StorageError as e:   # could not open or close the run record: the run is not trustworthy
        logging.error("storage error: %s", e)
        return 1
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    return 0 if summary["status"] in ("success", "partial") else 1


if __name__ == "__main__":
    sys.exit(main())
