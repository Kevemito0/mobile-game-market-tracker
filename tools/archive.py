"""Copies old daily rows to Parquet files and proves that the copy is complete (docs/STORAGE.md).

    pip install pyarrow duckdb
    DATABASE_URL=... python tools/archive.py --before 2026-12-01 --out /private/folder [--table chart_entries]

It only reads the database: nothing is deleted, and there is deliberately no option for it. The files hold store data that must not
be published, so a folder inside the repository is refused. Each file is read back with DuckDB and compared with the database row by row."""
import argparse
import datetime as dt
import hashlib
import json
import os
import pathlib

# table -> query with one placeholder: rows older than the given day
TABLES = {
    "chart_snapshots": "select * from chart_snapshots where collected_at < %s order by snapshot_id",
    "chart_entries": "select e.* from chart_entries e join chart_snapshots s using (snapshot_id) where s.collected_at < %s order by e.snapshot_id, e.rank, e.app_id",
    "app_snapshots": "select * from app_snapshots where collected_at < %s order by app_snapshot_id",
    "app_metrics": "select * from app_metrics where collected_at < %s order by app_id, source_id, country, collected_at",
    "featured_entries": "select e.*, c.page_id from featured_entries e join featured_collections c using (collection_id) join featured_pages p using (page_id) where p.collected_at < %s order by e.collection_id, e.position",
}


def cell(v):
    """One spelling per value, the same before writing and after reading: numbers keep every digit, times are UTC."""
    if v is None or isinstance(v, (bool, int, str)):
        return v
    if isinstance(v, dt.datetime):
        return (v.astimezone(dt.timezone.utc) if v.tzinfo else v).strftime("%Y-%m-%dT%H:%M:%S.%f")
    if isinstance(v, (dict, list)):
        return json.dumps(v, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)
    return str(v)


def digest(rows) -> str:
    h = hashlib.sha256()
    for r in rows:
        h.update(json.dumps(r, ensure_ascii=False).encode() + b"\n")
    return h.hexdigest()


def export(conn, table: str, before: str, out: pathlib.Path) -> dict:
    import duckdb
    import pyarrow as pa
    import pyarrow.parquet as pq
    cur = conn.execute(TABLES[table], [before])
    names = [c.name for c in cur.description]
    rows = [[cell(v) for v in r] for r in cur.fetchall()]
    count = conn.execute(f"select count(*) from ({TABLES[table]}) x", [before]).fetchone()[0]
    path = out / f"{table}_before_{before}.parquet"
    # a column with numbers and text mixed would lose its type: such a column is written as text
    cols = [[r[i] for r in rows] for i in range(len(names))]
    types = [pa.bool_() if (k := {type(v) for v in c if v is not None}) == {bool} else pa.int64() if k == {int} else pa.string() for c in cols]
    cols = [c if t != pa.string() else [None if v is None else str(v) for v in c] for c, t in zip(cols, types)]
    pq.write_table(pa.Table.from_arrays([pa.array(c, type=t) for c, t in zip(cols, types)], names=names), path, compression="zstd", compression_level=9)
    back = [list(r) for r in duckdb.connect().execute("select * from read_parquet(?)", [str(path)]).fetchall()]
    want = digest(zip(*cols)) if rows else digest([])
    ok = len(back) == count == len(rows) and digest(back) == want
    return {"table": table, "before": before, "rows": count, "file": path.name, "bytes": path.stat().st_size, "sha256_rows": want, "sha256_file": hashlib.sha256(path.read_bytes()).hexdigest(), "verified": ok}


def main() -> int:
    import psycopg
    ap = argparse.ArgumentParser()
    ap.add_argument("--before", required=True, type=lambda s: dt.date.fromisoformat(s).isoformat())
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--table", choices=TABLES, action="append")
    a = ap.parse_args()
    if pathlib.Path(__file__).resolve().parents[1] in [a.out.resolve(), *a.out.resolve().parents]:
        ap.error("the folder is inside the public repository; choose one outside it")
    a.out.mkdir(parents=True, exist_ok=True)
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        conn.execute("set transaction isolation level repeatable read, read only")          # every query sees the same moment
        done = [export(conn, t, a.before, a.out) for t in a.table or TABLES]
    (a.out / f"manifest_before_{a.before}.json").write_text(json.dumps(done, indent=1))
    for d in done:
        print(f"{d['table']:<18}{d['rows']:>9} rows {d['bytes'] / 1024:>9.0f} kB  {'verified' if d['verified'] else 'FAILED'}")
    return 0 if all(d["verified"] for d in done) else 1


if __name__ == "__main__":
    raise SystemExit(main())
