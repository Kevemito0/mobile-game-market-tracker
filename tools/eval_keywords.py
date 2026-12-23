"""Compare keyword phrases with the traits the stores state (Google Play / TapTap tags).

Usage: python tools/eval_keywords.py texts.json zero_shot.json official.json
  texts.json      [{app_id, store_id, lang, name, body}]
  zero_shot.json  [{app_id, attr_key, method}]     stored suggestions
  official.json   [{app_id, attr_key}]             store tags
Only games with at least one store tag count. Stores list few tags, so agreement is a lower
bound of precision; it is meant for comparing phrase lists, not as an accuracy figure."""
import json
import sys
from collections import Counter, defaultdict

sys.path.insert(0, ".")
from tracker.intel import taxonomy                                     # noqa: E402
from tracker.intel.keywords_i18n import extra                          # noqa: E402
from tracker.intel.text import keyword_hits                            # noqa: E402

DIMS = ("mechanic", "subgenre", "setting", "core_loop")


def main(texts, zs, off):
    T = json.load(open(texts)); Z = json.load(open(zs)); O = json.load(open(off))
    zero = {(z["app_id"], z["attr_key"]) for z in Z if z["method"] == "zero_shot"}
    official = {(o["app_id"], o["attr_key"]) for o in O}
    tagged = {a for a, _ in official}
    attrs = [a for a in taxonomy.attributes() if a["dimension"] in DIMS]
    tagged_attrs = {k for _, k in official}
    phrase = defaultdict(Counter)
    tiers = {"old": Counter(), "new": Counter()}
    for t in T:
        text = f"{t['name']}\n{t['body']}"
        for a in attrs:
            ex = set(extra(a["key"]))
            hits = [k for k, _ in keyword_hits(text, a["keywords"])]
            if not hits:
                continue
            key = (t["app_id"], a["key"])
            if t["app_id"] not in tagged or a["key"] not in tagged_attrs:
                continue
            both = key in zero
            for name, on in (("old", any(h not in ex for h in hits)), ("new", True)):
                if on:
                    tiers[name][("both" if both else "kw", key in official)] += 1
            for h in hits:
                if h in ex:
                    phrase[(a["key"], h)][(both, key in official)] += 1
    for name, c in tiers.items():
        for tier in ("both", "kw"):
            ok, bad = c[(tier, True)], c[(tier, False)]
            print(f"{name:4s} {tier:5s} n={ok + bad:5d} agree={ok / max(ok + bad, 1):.3f}")
    print("\nweak phrases (used with zero-shot, n >= 4, agreement < 0.3)")
    for (k, h), c in sorted(phrase.items()):
        n = c[(True, True)] + c[(True, False)]
        if n >= 4 and c[(True, True)] / n < 0.3:
            print(f"  {k:24s} {h:28s} {c[(True, True)]}/{n}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
