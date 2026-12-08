#!/usr/bin/env python3
"""Build data/coherence.json from Achieve the Core's Coherence Map.

For each WA 2026 standard that has a 2011 Common Core code, this records:
  - from:  standards it builds on (earlier in the progression)
  - to:    standards it leads to (later in the progression)
  - notes: the Coherence Map's progression notes (simple HTML)
  - url:   the standard's page on the Coherence Map

Connected standards are given by WA 2026 code when Washington kept them; otherwise
by 2011 code and wording, marked as not in the 2026 standards.

Run after scripts/build_data.py:
    python3 scripts/build_coherence.py

The map's data file is downloaded to source/coherence-map-data.js (not committed).
Pass --offline to reuse the copy already there.
"""
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC_URL = "https://achievethecore.org/coherence-map/data.js"
SRC = ROOT / "source" / "coherence-map-data.js"
MAP_URL = "https://achievethecore.org/coherence-map/"


def load_map():
    if "--offline" not in sys.argv or not SRC.exists():
        print("Downloading", SRC_URL)
        req = urllib.request.Request(SRC_URL, headers={"User-Agent": "wa-math-standards-build"})
        SRC.write_bytes(urllib.request.urlopen(req, timeout=60).read())
    text = SRC.read_text(encoding="utf-8")
    text = re.sub(r"^\s*window\.cc\s*=\s*", "", text).rstrip().rstrip(";")
    return json.loads(text)


def clean_notes(raw):
    """Keep only simple formatting. Images become a flag (they live on the map's site)."""
    if not raw or not raw.strip():
        return "", False
    has_fig = bool(re.search(r"<img\b", raw, re.I))
    s = re.sub(r"<img\b[^>]*>", "", raw, flags=re.I)
    s = re.sub(r"<(/?)(p|br|ul|li|sup|sub|em)\b[^>]*>",
               lambda m: "\x00" + m.group(1) + m.group(2).lower() + "\x01", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)                      # drop every other tag (links, spans…)
    s = html.unescape(s).replace("\xa0", " ")
    s = html.escape(s, quote=False)
    s = s.replace("\x00", "<").replace("\x01", ">")
    s = re.sub(r"<br>", "<br>", s, flags=re.I)
    s = re.sub(r"<p>\s*(<br>\s*)*</p>", "", s)          # empty paragraphs
    s = re.sub(r"(<br>\s*)+</p>", "</p>", s)
    s = re.sub(r"[ \t\r\n]+", " ", s).strip()
    if not re.sub(r"<[^>]+>", "", s).strip():
        return "", has_fig
    return s, has_fig


def plain(raw):
    s = re.sub(r"<[^>]+>", " ", raw or "")
    return " ".join(html.unescape(s).replace("\xa0", " ").split())


def main():
    cc = load_map()
    S, C, D = cc["standards"], cc["clusters"], cc["domains"]

    # Coherence Map standard id -> 2011 code in the site's format (7.RP.A.2, HSA.SSE.A.1, 3.NF.A.3.a)
    code_of, url_of = {}, {}
    for sid, st in S.items():
        c = C.get(st["ccmathcluster_id"])
        if not c:
            continue
        dm = D[c["ccmathdomain_id"]]
        if dm["grade"] == "HS":
            code_of[sid] = "HS" + dm["ordinal"].replace("-", ".") + "." + c["ordinal"] + "." + st["ordinal"]
            cat = dm["ordinal"].split("-")[0]
            url_of[sid] = MAP_URL + "/".join(["HS", cat, dm["id"], sid, sid])
        else:
            code_of[sid] = dm["grade"] + "." + dm["ordinal"] + "." + c["ordinal"] + "." + st["ordinal"]
            url_of[sid] = MAP_URL + "/".join([dm["grade"], dm["id"], sid, sid])

    # Sub-parts (3.NF.A.3.a) count as their parent standard (3.NF.A.3).
    def parent(code):
        return re.sub(r"\.[a-z]$", "", code)

    ids_by_code = {}
    for sid, code in code_of.items():
        ids_by_code.setdefault(parent(code), []).append(sid)

    data = json.loads((ROOT / "data" / "standards.json").read_text(encoding="utf-8"))
    standards = [s for s in data["standards"] if not s.get("removed")]
    wa_by_old = {s["old"]["code"]: s for s in standards if s["old"]}

    def ref(old_code):
        wa = wa_by_old.get(old_code)
        if wa:
            return {"code": wa["code"], "old": old_code}
        sid = next((i for i in ids_by_code.get(old_code, []) if code_of[i] == old_code), ids_by_code[old_code][0])
        return {"old": old_code, "text": plain(S[sid]["desc"]), "url": url_of[sid]}

    order = {s["code"]: s["order"] for s in standards}
    gr = {"K": 0, "HS": 99}

    def sort_key(r):
        if "code" in r:
            return (0, order.get(r["code"], 0), "")
        g = r["old"].split(".")[0]
        return (1, gr.get(g, int(g) if g.isdigit() else 98), r["old"])

    out_edges = {}
    for e in cc["edges"]:
        if e["from"] in code_of and e["to"] in code_of:
            a, b = parent(code_of[e["from"]]), parent(code_of[e["to"]])
            if a != b:
                out_edges.setdefault(a, set()).add(b)
    in_edges = {}
    for a, bs in out_edges.items():
        for b in bs:
            in_edges.setdefault(b, set()).add(a)

    result, missing = {}, []
    for s in standards:
        if not s["old"]:
            continue
        old = s["old"]["code"]
        if old not in ids_by_code:
            missing.append(old)
            continue
        main_id = next((i for i in ids_by_code[old] if code_of[i] == old), ids_by_code[old][0])
        notes, fig = clean_notes(S[main_id].get("progressions", ""))
        entry = {
            "from": sorted((ref(x) for x in in_edges.get(old, ())), key=sort_key),
            "to": sorted((ref(x) for x in out_edges.get(old, ())), key=sort_key),
            "url": url_of[main_id],
        }
        if notes:
            entry["notes"] = notes
        if fig:
            entry["fig"] = 1
        result[s["code"]] = entry

    out = {
        "source": {
            "name": "Coherence Map, Achieve the Core (Student Achievement Partners)",
            "url": MAP_URL,
        },
        "standards": result,
    }
    (ROOT / "data" / "coherence.json").write_text(
        json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    n_from = sum(1 for v in result.values() if v["from"])
    n_to = sum(1 for v in result.values() if v["to"])
    n_notes = sum(1 for v in result.values() if "notes" in v)
    dropped = {r["old"] for v in result.values() for r in v["from"] + v["to"] if "code" not in r}
    print(f"WA standards with Coherence Map data: {len(result)} of {len(standards)}")
    print(f"  with 'comes from': {n_from}   with 'leads to': {n_to}   with notes: {n_notes}")
    print(f"  connected 2011 standards not in WA 2026: {len(dropped)}")
    print(f"Not on the Coherence Map ({len(missing)}): {', '.join(missing)}")
    print(f"New in 2026 (no 2011 code): {sum(1 for s in standards if not s['old'])}")


if __name__ == "__main__":
    main()
