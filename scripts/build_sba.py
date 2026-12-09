#!/usr/bin/env python3
"""Build data/sba.json: which Smarter Balanced (SBA) claims assess each standard.

Sources (downloaded to source/sba/, not committed):
  - OSPI's "Smarter Balanced Mathematics Claims Distribution" for grades 3-8 and
    high school (grade 10). OSPI says these match the Smarter Balanced item
    specifications: each standard is listed with its claims and its Claim 1 target.
  - Smarter Balanced's Mathematics Content Specifications, for the Depth of
    Knowledge (DOK) range of each Claim 1 target.

SBA items are written to the 2011 standards, so each WA 2026 standard is matched
through its 2011 code. When the 2011 standard has lettered parts and only some of
them are listed (or the parts are assessed in different claims), the standard is
marked as partly assessed and each part is listed.

Needs the Python package pypdf (pip3 install pypdf). Run after scripts/build_data.py:
    python3 scripts/build_sba.py
Pass --offline to reuse the PDFs already in source/sba/.
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

from pypdf import PdfReader

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "source" / "sba"
OSPI = "https://ospi.k12.wa.us/sites/default/files/2022-12/Grade_{}_FM_and_Claim_Distribution_2020.pdf"
PAGE_URL = ("https://ospi.k12.wa.us/student-success/testing/state-testing/"
            "washington-state-smarter-balanced-assessment-consortium/mathematics-assessment")
SPECS_URL = "https://csaa.wested.org/wp-content/uploads/2019/11/Mathematics-content-specifications.pdf"
TEST_GRADES = ["3", "4", "5", "6", "7", "8", "10"]  # Washington gives the high school SBA in grade 10

CLAIMS = {
    1: "Concepts and Procedures",
    2: "Problem Solving",
    3: "Communicating Reasoning",
    4: "Modeling and Data Analysis",
}

# What each claim means and the math practices that support it (page 2 of every OSPI claim distribution).
CLAIM_INFO = {
    1: {"desc": "Students can explain and apply mathematical concepts and interpret and carry out "
                "mathematical procedures with precision and fluency.", "smps": [5, 6, 7, 8]},
    2: {"desc": "Students can solve a range of complex well-posed problems in pure and applied mathematics, "
                "making productive use of knowledge and problem-solving strategies.", "smps": [1, 5, 7, 8]},
    3: {"desc": "Students can clearly and precisely construct viable arguments to support their own "
                "reasoning and to critique the reasoning of others.", "smps": [3, 6]},
    4: {"desc": "Students can analyze complex, real-world scenarios and can construct and use "
                "mathematical models to interpret and solve problems.", "smps": [2, 4, 5]},
}


def fetch(url, path):
    if "--offline" in sys.argv and path.exists():
        return
    print("Downloading", url)
    req = urllib.request.Request(url, headers={"User-Agent": "wa-math-standards-build"})
    path.write_bytes(urllib.request.urlopen(req, timeout=60).read())


def pdf_text(path):
    return "\n".join(p.extract_text() or "" for p in PdfReader(str(path)).pages)


# "5.NBT.A.3a" -> ("5.NBT.3", "a");  "F-IF.C.7e", "A.REI.B.4a", "N-RN.8.3" -> ("F-IF.7", "e") ...
# The cluster letter is dropped: OSPI's documents have a few typos there.
def split_code(code):
    code = code.strip().rstrip(".")
    m = re.match(r"^(\d)\.([A-Z]+)\.[A-Z0-9]+\.(\d+)([a-z]?)$", code)
    if m:
        return f"{m[1]}.{m[2]}.{m[3]}", m[4]
    m = re.match(r"^([NAFGS])[-.]([A-Z]+)\.[A-Z0-9]+\.(\d+)([a-z]?)$", code)
    if m:
        return f"{m[1]}-{m[2]}.{m[3]}", m[4]
    return None, None


# Site 2011 codes: "5.NBT.A.3" -> "5.NBT.3";  "HSF.IF.C.7" -> "F-IF.7"
def site_key(old):
    m = re.match(r"^(\d)\.([A-Z]+)\.[A-Z]\.(\d+)$", old)
    if m:
        return f"{m[1]}.{m[2]}.{m[3]}"
    m = re.match(r"^HS([NAFGS])\.([A-Z]+)\.[A-Z]\.(\d+)$", old)
    if m:
        return f"{m[1]}-{m[2]}.{m[3]}"
    return None


def parse_note(note):
    note = re.sub(r"\s+", " ", note.replace("▪", " ")).strip()
    m = re.search(r"Claim\s*1\s+Target\s+([A-Z])", note)
    target = m[1] if m else None
    rest = note[m.end():] if m else note
    claims = {1} if target else set()
    r = re.search(r"([1-4])\s+through\s+([1-4])", rest)
    if r:
        claims |= set(range(int(r[1]), int(r[2]) + 1))
    else:
        claims |= {int(x) for x in re.findall(r"(?<![\d.])([1-4])(?![\d.])", rest)}
    return {"target": target, "claims": sorted(claims), "eligible": note.startswith("Eligible")}


def parse_ospi(text, grade):
    """Return clusters {letter-less id: {...}} and standards {key: {part: note}}."""
    lines = [l.strip() for l in text.splitlines()]
    start = next(i for i, l in enumerate(lines) if l.startswith("Domain:"))
    clusters, stds = {}, {}
    cur_cluster = None
    cluster_buf = None
    cur_std = None
    note_buf = []

    def flush_std():
        nonlocal cur_std, note_buf
        if cur_std:
            key, part, ccode = cur_std
            stds.setdefault(key, {})[part] = dict(parse_note(" ".join(note_buf)), cluster=ccode)
        cur_std, note_buf = None, []

    def flush_cluster():
        nonlocal cluster_buf, cur_cluster
        if cluster_buf is not None:
            t = re.sub(r"\s+", " ", " ".join(cluster_buf)).strip()
            m = re.match(r"^([0-9A-Z][\w.\-]*?)\.?\s+(.*)$", t)
            ccode, title = m[1].rstrip("."), m[2]
            supporting = "(Supporting" in title
            title = re.sub(r"\s*\(Supporting\s+Cluster\)\s*", "", title).strip()
            clusters[ccode] = {"title": title, "supporting": supporting}
            cur_cluster = ccode
        cluster_buf = None

    for l in lines[start:]:
        if not l or re.fullmatch(r"\d+", l):
            continue
        if l.startswith("*In Claims") or l.startswith("Except where"):
            break
        if l.startswith("Domain:") or l.startswith("Conceptual Category"):
            flush_std(); flush_cluster()
            continue
        if "Cluster:" in l:
            flush_std(); flush_cluster()
            cluster_buf = [l.split("Cluster:", 1)[1]]
            continue
        m = re.search(r"Standard:?\s+([0-9A-Z][\w.\-]*)", l)
        if m:
            flush_std(); flush_cluster()
            key, part = split_code(m[1])
            if not key:
                print("  ! could not read standard code", m[1], "in grade", grade)
                continue
            if part in stds.get(key, {}):
                # OSPI typo: a code listed twice in a row (grade 7 lists 7.SP.A.1 twice; the second is 7.SP.A.2).
                base, n = key.rsplit(".", 1)
                print(f"  note: {m[1]} is listed twice in grade {grade}; reading the second as {base}.{int(n) + 1}")
                key = f"{base}.{int(n) + 1}"
            cur_std = (key, part, cur_cluster)
            continue
        if cluster_buf is not None:
            cluster_buf.append(l)
        elif cur_std:
            note_buf.append(l)
    flush_std(); flush_cluster()
    return clusters, stds


def parse_specs(text):
    """DOK for each Claim 1 target: {grade: {letter: "1, 2"}} (grade 11 section -> "10")."""
    out = {}
    heads = [(m.start(), m[1]) for m in re.finditer(r"Grade\s+(\d+)\s+SUMMATI\s?VE ASSESSMENT TARGETS", text)]
    g4 = heads[0][0]
    g3_start = text.rfind("Target A [m]: Represent and solve problems involving multiplication", 0, g4)
    sections = [("3", g3_start, g4)]
    for i, (pos, g) in enumerate(heads):
        end = heads[i + 1][0] if i + 1 < len(heads) else text.find("Notes on Grades 9-12", pos)
        sections.append(("10" if g == "11" else g, pos, end))
    for g, a, b in sections:
        chunk = text[a:b]
        out[g] = {m[1]: re.sub(r"\s+", "", m[2]).replace(",", ", ")
                  for m in re.finditer(r"Target ([A-P])\s*(?:\[[^\]]*\])?\s*:?[^()]*?(?:\([^D][^)]*\)[^()]*?)*\(DOK ([\d,\s]+)\)", chunk)}
    return out


def old_parts(text):
    return re.findall(r"(?m)^\s*([a-f])\.\s", text or "")


def main():
    SRC.mkdir(parents=True, exist_ok=True)
    for g in TEST_GRADES:
        fetch(OSPI.format(g), SRC / f"claim-distribution-grade-{g}.pdf")
    fetch(SPECS_URL, SRC / "mathematics-content-specifications.pdf")

    dok = parse_specs(pdf_text(SRC / "mathematics-content-specifications.pdf"))

    grades, by_key = {}, {}
    for g in TEST_GRADES:
        clusters, stds = parse_ospi(pdf_text(SRC / f"claim-distribution-grade-{g}.pdf"), g)
        targets = {}
        for key, parts in stds.items():
            for p in parts.values():
                if p["target"]:
                    c = clusters[p["cluster"]]
                    targets[p["target"]] = {
                        "title": c["title"],
                        "supporting": c["supporting"],
                        "dok": dok.get(g, {}).get(p["target"]),
                    }
            by_key[key] = (g, parts)
        grades[g] = {"targets": dict(sorted(targets.items())), "source": OSPI.format(g)}
        missing = [t for t in targets if not targets[t]["dok"]]
        print(f"Grade {g}: {len(stds)} standards, Claim 1 targets {''.join(sorted(targets))}" +
              (f"  (no DOK found for {missing})" if missing else ""))

    standards = json.loads((ROOT / "data" / "standards.json").read_text(encoding="utf-8"))["standards"]
    out, unmatched = {}, set(by_key)
    for s in standards:
        if s.get("removed") or not s.get("old"):
            continue
        key = site_key(s["old"]["code"])
        if key not in by_key:
            continue
        unmatched.discard(key)
        g, parts = by_key[key]
        subs = {p: v for p, v in parts.items() if p}
        listed = [v for v in parts.values()]
        target = next((v["target"] for v in listed if v["target"]), None)
        claims = sorted({c for v in listed for c in v["claims"]})
        rec = {
            "grade": g,
            "old": s["old"]["code"],
            "target": target,
            "claims": claims,
        }
        if all(v["eligible"] for v in listed):
            rec["eligible"] = True
        oparts = old_parts(s["old"]["text"])
        if subs and oparts:
            # Partly assessed: a 2011 part isn't listed, or only some parts are in Claim 1.
            # (Parts listed with fewer of Claims 2-4 than the whole standard don't count.)
            whole_part = all(p in subs for p in oparts) and len({bool(subs[p]["target"]) for p in oparts}) == 1
            if not whole_part:
                rec["parts"] = [
                    {"part": p, "claims": subs[p]["claims"], "target": subs[p]["target"]} if p in subs
                    else {"part": p, "claims": []}
                    for p in oparts
                ]
        out[s["code"]] = rec

    for key in sorted(unmatched):
        grades[by_key[key][0]].setdefault("notIn2026", []).append(key)
    if unmatched:
        print("Listed by OSPI but not matched to a WA 2026 standard:", ", ".join(sorted(unmatched)))
    partial = [c for c, r in out.items() if "parts" in r]
    print(f"{len(out)} WA 2026 standards have SBA claims; {len(partial)} only partly: {', '.join(partial)}")

    result = {
        "meta": {
            "claims": {str(k): v for k, v in CLAIMS.items()},
            "claimInfo": {str(k): v for k, v in CLAIM_INFO.items()},
            "pageUrl": PAGE_URL,
            "specsUrl": SPECS_URL,
            "explorerUrl": "https://contentexplorer.smarterbalanced.org/",
        },
        "grades": grades,
        "standards": out,
    }
    (ROOT / "data" / "sba.json").write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("Wrote data/sba.json")


if __name__ == "__main__":
    main()
