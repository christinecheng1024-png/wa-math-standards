"""Build data/standards.json and data/translations.json from OSPI's standards spreadsheet.

Usage (needs the openpyxl package):
    python3 scripts/build_data.py [path/to/math26-final-adoption-spreadsheet.xlsx]

Defaults to source/math26-final-adoption-spreadsheet.xlsx. Re-run whenever OSPI
publishes a new version of the spreadsheet.
"""
import json
import re
import sys
import warnings
from pathlib import Path

import openpyxl

warnings.filterwarnings("ignore", category=UserWarning)

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "source" / "math26-final-adoption-spreadsheet.xlsx"
SOURCE_URL = "https://ospi.k12.wa.us/student-success/resources-subject-area/mathematics/mathematics-k-12-learning-standards"

GRADES = ["K", "1", "2", "3", "4", "5", "6", "7", "8"]
COURSES = ["ALG 1", "GEO", "ALG 2", "INT 1", "INT 2", "INT 3", "HS-3rd Cr+"]
COURSE_NAMES = {
    "ALG 1": "Algebra 1",
    "GEO": "Geometry",
    "ALG 2": "Algebra 2",
    "INT 1": "Integrated Math 1",
    "INT 2": "Integrated Math 2",
    "INT 3": "Integrated Math 3",
    "HS-3rd Cr+": "Third-Credit Math",
}
DOMAINS = ["Quantity", "Relationships", "Data Analysis", "Spatial Reasoning"]

# Common Core (2011) domain names, keyed by the category letters inside 2026 codes.
CATS_K8 = {
    "CC": "Counting and Cardinality",
    "OA": "Operations and Algebraic Thinking",
    "NBT": "Number and Operations in Base Ten",
    "NF": "Number and Operations—Fractions",
    "MD": "Measurement and Data",
    "G": "Geometry",
    "RP": "Ratios and Proportional Relationships",
    "NS": "The Number System",
    "EE": "Expressions and Equations",
    "F": "Functions",
    "SP": "Statistics and Probability",
    "DS": "Data Science (new in 2026)",
}
CATS_HS = {
    "NRN": ("N-RN", "The Real Number System"),
    "NQ": ("N-Q", "Quantities"),
    "NCN": ("N-CN", "The Complex Number System"),
    "NVM": ("N-VM", "Vector and Matrix Quantities"),
    "ASSE": ("A-SSE", "Seeing Structure in Expressions"),
    "AAPR": ("A-APR", "Arithmetic with Polynomials and Rational Expressions"),
    "ACED": ("A-CED", "Creating Equations"),
    "AREI": ("A-REI", "Reasoning with Equations and Inequalities"),
    "FIF": ("F-IF", "Interpreting Functions"),
    "FBF": ("F-BF", "Building Functions"),
    "FLE": ("F-LE", "Linear, Quadratic, and Exponential Models"),
    "FTF": ("F-TF", "Trigonometric Functions"),
    "GCO": ("G-CO", "Congruence"),
    "GSRT": ("G-SRT", "Similarity, Right Triangles, and Trigonometry"),
    "GC": ("G-C", "Circles"),
    "GGPE": ("G-GPE", "Expressing Geometric Properties with Equations"),
    "GGMD": ("G-GMD", "Geometric Measurement and Dimension"),
    "GMG": ("G-MG", "Modeling with Geometry"),
    "SID": ("S-ID", "Interpreting Categorical and Quantitative Data"),
    "SIC": ("S-IC", "Making Inferences and Justifying Conclusions"),
    "SCP": ("S-CP", "Conditional Probability and the Rules of Probability"),
    "SMD": ("S-MD", "Using Probability to Make Decisions"),
    "DS": ("DS", "Data Science (new in 2026)"),
}
LANGS = [("zh", "中文 (Chinese, Simplified)"), ("ja", "日本語 (Japanese)"), ("ko", "한국어 (Korean)"),
         ("ru", "Русский (Russian)"), ("es", "Español (Spanish)"), ("vi", "Tiếng Việt (Vietnamese)")]

problems = []


def clean(v):
    if v is None:
        return ""
    s = str(v).replace("\r\n", "\n").replace("\xa0", " ")
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"(?<=\S) {2,}", " ", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def same_key(text):
    """Comparison key that ignores capitalization, punctuation and spacing."""
    return re.sub(r"[\W_]+", "", text.lower())


def yes(v):
    return clean(v).lower().startswith("y")


def grade_str(v):
    s = clean(v)
    return s[:-2] if s.endswith(".0") else s


def header_row(ws, first_col_name):
    for i, row in enumerate(ws.iter_rows(min_row=1, max_row=10, values_only=True), start=1):
        if row and clean(row[0]) == first_col_name or (len(row) > 1 and clean(row[1]) == first_col_name):
            return i
    raise SystemExit(f"Could not find header row in sheet {ws.title!r}")


def rows_as_dicts(ws, first_col_name):
    h = header_row(ws, first_col_name)
    cells = list(ws.iter_rows(min_row=h))
    names = [clean(c.value).replace("\n", " ") for c in cells[0]]
    out = []
    for row in cells[1:]:
        d = {}
        for name, c in zip(names, row):
            if name:
                d[name] = c.value
                if c.hyperlink and c.hyperlink.target:
                    d[name + " (link)"] = c.hyperlink.target
        out.append(d)
    return out


def col(d, *prefixes):
    for k in d:
        for p in prefixes:
            if k.lower().startswith(p.lower()) and not k.endswith("(link)"):
                return d[k]
    return None


def link(d, prefix):
    for k in d:
        if k.lower().startswith(prefix.lower()) and k.endswith("(link)"):
            return d[k]
    return None


def code_parts(code):
    # M.7.R.RP.2  -> grade 7, domain R, category RP, number 2
    p = code.split(".")
    if len(p) != 5 or p[0] != "M":
        problems.append(f"Unexpected code format: {code}")
    return p


def main():
    wb = openpyxl.load_workbook(SRC, data_only=True)
    version = ""
    for row in wb["File Overview"].iter_rows(max_row=5, values_only=True):
        for v in row:
            if v and "v" in str(v) and "|" in str(v):
                version = clean(v)
                break
        if version:
            break

    # ---- Crosswalk: 2026 code -> 2011 Common Core code and text
    cross = {}
    removed = []
    for d in rows_as_dicts(wb["Crosswalk"], "Grade Level"):
        new = clean(col(d, "2026 Mathematics Standard Code", "2026 Math Standard Code"))
        old = clean(col(d, "Common Core Code"))
        old_text = clean(col(d, "Common Core Standard"))
        if not new and not old:
            continue
        if new and new != "NA":
            if old and old != "NA":
                cross[new] = {"code": old, "text": old_text}
        elif old and old != "NA":
            removed.append({"code": old, "text": old_text, "grade": grade_str(col(d, "Grade Level"))})

    standards = []
    order = 0

    # ---- K-8
    for d in rows_as_dicts(wb["K-8 and Connections"], "Full Code"):
        code = clean(col(d, "Full Code"))
        if not code.startswith("M."):
            continue
        p = code_parts(code)
        grade = grade_str(col(d, "Grade Level"))
        if grade not in GRADES or p[1] != grade:
            problems.append(f"{code}: grade column says {grade!r}")
        domain = clean(col(d, "Domain"))
        if domain not in DOMAINS:
            problems.append(f"{code}: unknown domain {domain!r}")
        cat = p[3]
        if cat not in CATS_K8:
            problems.append(f"{code}: unknown K-8 category {cat}")
        order += 1
        standards.append({
            "code": code,
            "band": "K8",
            "grade": grade,
            "domain": domain,
            "cat": cat,
            "versions": [{"courses": None, "text": clean(col(d, "2026 Mathematics Standard"))}],
            "priority": yes(col(d, "Priority")),
            "isNew": yes(col(d, "New in 2026")),
            "old": cross.get(code),
            "oer": link(d, "Washington OER Hub"),
            "order": order,
        })

    # ---- High school: one record per code, wording grouped by course
    hs = {}
    for d in rows_as_dicts(wb["HS and Connections"], "Full Code"):
        code = clean(col(d, "Full Code"))
        if not code.startswith("M."):
            continue
        course = clean(col(d, "Course"))
        if course not in COURSES:
            problems.append(f"{code}: unknown course {course!r}")
        p = code_parts(code)
        if p[3] not in CATS_HS:
            problems.append(f"{code}: unknown HS category {p[3]}")
        text = clean(col(d, "2026 Mathematics Standard"))
        rec = hs.get(code)
        if rec is None:
            order += 1
            rec = hs[code] = {
                "code": code,
                "band": "HS",
                "courses": [],
                "domain": clean(col(d, "Domain")),
                "cat": p[3],
                "versions": [],
                "priorityIn": [],
                "isNew": False,
                "old": cross.get(code),
                "oer": link(d, "Washington OER Hub"),
                "order": order,
            }
        rec["courses"].append(course)
        if yes(col(d, "Priority")):
            rec["priorityIn"].append(course)
        rec["isNew"] = rec["isNew"] or yes(col(d, "New in 2026"))
        for v in rec["versions"]:
            if same_key(v["text"]) == same_key(text):
                v["courses"].append(course)
                break
        else:
            rec["versions"].append({"courses": [course], "text": text})

    for rec in hs.values():
        key = COURSES.index
        rec["courses"].sort(key=key)
        rec["priorityIn"].sort(key=key)
        for v in rec["versions"]:
            v["courses"].sort(key=key)
        rec["versions"].sort(key=lambda v: key(v["courses"][0]))
        if len(rec["versions"]) == 1:
            rec["versions"][0]["courses"] = None
        standards.append(rec)

    # ---- Standards removed in 2026 (searchable by old code only)
    for r in removed:
        m = re.match(r"^(\w+)\.([A-Z]+)\.", r["code"])
        order += 1
        standards.append({
            "code": r["code"],
            "band": "K8" if r["grade"] in GRADES else "HS",
            "grade": r["grade"],
            "domain": "",
            "cat": m.group(2) if m else "",
            "versions": [{"courses": None, "text": r["text"]}],
            "priority": False,
            "isNew": False,
            "removed": True,
            "old": {"code": r["code"], "text": r["text"]},
            "oer": None,
            "order": order,
        })

    # ---- OER Hub links. In the v4.0 spreadsheet the K-8 links sit on the wrong rows, so match
    # each link to its standard by the code at the end of the URL instead of by row.
    oer_by_code = {}
    for s in standards:
        url = s.pop("oer")
        m = re.search(r"f\.wa__26_alignment=WA\.(M\.[^&#]+)$", url or "")
        if m:
            oer_by_code[m.group(1)] = url
    for s in standards:
        if s.get("removed"):
            continue
        s["oer"] = oer_by_code.get(s["code"])
        if not s["oer"]:
            problems.append(f"{s['code']}: no OER Hub link found")

    # ---- Checks
    for s in standards:
        if s.get("removed"):
            continue
        for v in s["versions"]:
            if not v["text"]:
                problems.append(f"{s['code']}: empty text")
    missing_old = [s["code"] for s in standards if not s["isNew"] and not s["old"]]
    if missing_old:
        problems.append(f"{len(missing_old)} standards not marked new but have no crosswalk entry: {missing_old[:8]}")

    # ---- SMPs and glossary
    smps = []
    for row in wb["SMPs"].iter_rows(values_only=True):
        t = clean(row[0]) if row else ""
        if re.match(r"^\d\.\s", t) and len(row) > 1:
            num, title = t.split(".", 1)
            smps.append({"num": int(num), "title": title.strip().rstrip("."), "text": clean(row[1])})
    glossary = []
    for d in rows_as_dicts(wb["Glossary"], "Term"):
        term, definition = clean(col(d, "Term")), clean(col(d, "Definition"))
        if term and definition:
            glossary.append({"term": term, "def": definition})

    # ---- Translations (one per code)
    translations = {}
    by_code = {x["code"]: x for x in standards}
    tr_ws = wb["Translations"]
    hrow = header_row(tr_ws, "Full Code")
    for row in tr_ws.iter_rows(min_row=hrow + 1, values_only=True):
        code = clean(row[0])
        if not code.startswith("M."):
            continue
        vals = [clean(v) for v in row[5:11]]
        entry = dict(zip([l for l, _ in LANGS], vals))
        rec = by_code.get(code)
        if rec and len(rec["versions"]) > 1:
            # Record which course wording the translation was made from.
            english = clean(row[3])
            idx = next((i for i, v in enumerate(rec["versions"]) if same_key(v["text"]) == same_key(english)), -1)
            if idx < 0:
                problems.append(f"{code}: translated English text matches no course version")
            entry["v"] = idx
        translations[code] = entry
    no_tr = [s["code"] for s in standards if not s.get("removed") and s["code"] not in translations]
    if no_tr:
        problems.append(f"{len(no_tr)} standards have no translation: {no_tr[:5]}")

    meta = {
        "title": "Washington State K–12 Learning Standards for Mathematics (2026)",
        "version": version,
        "sourceUrl": SOURCE_URL,
        "sourceFile": SRC.name,
        "license": "This resource was adapted from original materials provided by the Office of Superintendent of "
                   "Public Instruction. Original materials may be accessed at Mathematics K–12 Learning Standards. "
                   "Except where otherwise noted, OSPI's work is licensed under a Creative Commons Attribution 4.0 "
                   "License (CC BY 4.0). This site reorganizes the standards for searching and does not change "
                   "their wording. Previous (2011) wording is from the Common Core State Standards for "
                   "Mathematics, © Copyright 2010 National Governors Association Center for Best Practices and "
                   "Council of Chief State School Officers.",
        "grades": GRADES,
        "courses": [{"id": c, "name": COURSE_NAMES[c]} for c in COURSES],
        "domains": DOMAINS,
        "catsK8": [{"id": k, "name": v} for k, v in CATS_K8.items()],
        "catsHS": [{"id": k, "label": v[0], "name": v[1]} for k, v in CATS_HS.items()],
        "langs": [{"id": l, "name": n} for l, n in LANGS],
    }
    out = {"meta": meta, "standards": standards, "smps": smps, "glossary": glossary}
    (ROOT / "data").mkdir(exist_ok=True)
    (ROOT / "data" / "standards.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (ROOT / "data" / "translations.json").write_text(json.dumps(translations, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    k8 = sum(1 for s in standards if s["band"] == "K8" and not s.get("removed"))
    hsn = sum(1 for s in standards if s["band"] == "HS" and not s.get("removed"))
    print(f"Spreadsheet version: {version}")
    print(f"K-8 standards: {k8}   HS standards: {hsn}   removed (old-code only): {len(removed)}")
    print(f"HS standards with course-specific wording: {sum(1 for s in standards if len(s['versions']) > 1)}")
    print(f"With 2011 wording: {sum(1 for s in standards if s['old'] and not s.get('removed'))}")
    print(f"SMPs: {len(smps)}   glossary terms: {len(glossary)}   translations: {len(translations)}")
    if problems:
        print(f"\n{len(problems)} things to check:")
        for p in problems:
            print("  -", p)


if __name__ == "__main__":
    main()
