#!/usr/bin/env python3
"""Build data/sampleitems.json: links to Smarter Balanced sample items for each SBA standard.

Source: source/sample-items-<date>.json, item counts read from
https://sampleitems.smarterbalanced.org/BrowseItems (math, each tested grade) in a browser:
for each grade, items per claim, Claim 1 items per target, and Claim 1 items per standard label
as the sample items site writes it ("5.NBT.3b", "F-IF.B.6"). Claims 2-4 items aren't tied to one standard.
The site loads items with JavaScript, so the counts were collected by hand; re-collect them
and run this again when Smarter Balanced adds items.

Run after scripts/build_data.py:
    python3 scripts/build_sample_items.py
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCE = sorted((ROOT / "source").glob("sample-items-*.json"))[-1]
GRADE_PARAM = {"3": 1, "4": 2, "5": 4, "6": 8, "7": 16, "8": 32, "10": 960}  # the site's grade codes


def label_key(label):
    """'5.NBT.3b' -> ('5.NBT.3', 'b');  'F-IF.B.6' -> ('F-IF.6', '');  '5.OA.A' (a cluster) -> (None, '')."""
    m = re.match(r"^(\d\.[A-Z]+|[NAFGS]-[A-Z]+)\.(?:[A-Z]\.)?(\d+)([a-z]?)$", label)
    return (f"{m[1]}.{m[2]}", m[3]) if m else (None, "")


def old_key(old):
    """WA site 2011 code -> sample items form: '5.NBT.A.3' -> '5.NBT.3';  'HSF.IF.C.7' -> 'F-IF.7'."""
    m = re.match(r"^(\d)\.([A-Z]+)\.[A-Z]\.(\d+)$", old)
    if m:
        return f"{m[1]}.{m[2]}.{m[3]}"
    m = re.match(r"^HS([NAFGS])\.([A-Z]+)\.[A-Z]\.(\d+)$", old)
    return f"{m[1]}-{m[2]}.{m[3]}" if m else None


def main():
    src = json.loads(SOURCE.read_text(encoding="utf-8"))
    collected = re.search(r"(\d{4}-\d{2}-\d{2})", SOURCE.name)[1]

    by_key = {}
    for g, d in src.items():
        for label, n in d["stds"].items():
            key, part = label_key(label)
            if key:
                by_key.setdefault((g, key), []).append([label, n])

    # Match every WA 2026 standard, not only those in OSPI's claim distribution:
    # a few (F-IF.6, F-BF.2) have Claim 1 sample items but aren't listed by OSPI.
    all_stds = json.loads((ROOT / "data" / "standards.json").read_text(encoding="utf-8"))["standards"]
    standards, used = {}, set()
    for s in all_stds:
        if s.get("removed") or not s.get("old"):
            continue
        g = "10" if s["band"] == "HS" else s["grade"]
        key = old_key(s["old"]["code"])
        labels = by_key.get((g, key))
        if labels:
            standards[s["code"]] = {"grade": g, "labels": sorted(labels)}
            used.add((g, key))
    unused = sorted(f"{g}:{k}" for (g, k) in by_key if (g, k) not in used)

    out = {
        "meta": {
            "url": "https://sampleitems.smarterbalanced.org/BrowseItems",
            "collected": collected,
            "gradeParam": GRADE_PARAM,
        },
        "grades": {g: {"claims": d["claims"], "targets": d["targets"]} for g, d in src.items()},
        "standards": standards,
    }
    (ROOT / "data" / "sampleitems.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(standards)} WA 2026 standards have Claim 1 sample items.")
    if unused:
        print("Sample item standards not matched to a WA 2026 SBA standard:", ", ".join(unused))
    print("Wrote data/sampleitems.json")


if __name__ == "__main__":
    main()
