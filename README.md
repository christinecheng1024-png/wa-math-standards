# WA Math Standards Search

A fast, installable search for the **Washington State K–12 Learning Standards for Mathematics (2026)**. Teachers can search by new code (`M.7.R.RP.2`), by 2011 Common Core code (`7.RP.A.2`, `A-SSE.1`), or by keyword. They can also filter by grade or course, by 2026 domain, and by 2011 domain.

It's a static site with no login, server, or build step. It runs on GitHub Pages for free and works offline once installed.

## Features

- Search by new or old code, including partial codes like `7.RP`, keywords, and phrases in `"quotes"`. A query can name a grade or course, e.g. `grade 7 proportional` or `algebra 2 interpret`.
- Filters:
  - grade (K–8) or course (Algebra 1, Geometry, Algebra 2, Integrated Math 1–3, Third-Credit Math)
  - 2026 domain
  - 2011 domain
  - priority standards only
  - new in 2026 only
- Each result shows:
  - code and former code
  - grade or courses
  - domains
  - full text, with sub-parts on their own lines
  - 2011 wording
  - an optional translation (Chinese, Japanese, Korean, Russian, Spanish, Vietnamese)
  - **Smarter Balanced (SBA):** for standards on the grade 3–8 and high school SBA, a button showing the claims that assess it. Click it for the Claim 1 target, its DOK range, whether it's a priority or supporting cluster, and, when only some parts of a standard are assessed, which parts.
  - **where it comes from and where it's going:** the standards it builds on and leads to, plus progression notes, from Achieve the Core's [Coherence Map](https://achievethecore.org/coherence-map/). Click a connected standard to open it.
- Course-specific wording: when a high school standard is worded differently in different courses, each version is shown with its courses. Selecting a course shows only that course's wording.
- Copy buttons for standard + text or the 2011 wording.
- Larger and smaller text buttons (A⁻ / A⁺), light and dark mode, and a print-friendly layout.
- Standards for Mathematical Practice and glossary pages.
- Installable on iPhone, iPad, Android, and Chromebook, and works offline.

## Files

| Path | What it is |
|---|---|
| `index.html`, `assets/` | The site |
| `data/standards.json`, `data/translations.json` | Standards data, generated from OSPI's spreadsheet |
| `source/math26-final-adoption-spreadsheet.xlsx` | OSPI's spreadsheet (November 2026, v4.0) |
| `scripts/build_data.py` | Rebuilds `data/` from the spreadsheet |
| `data/coherence.json` | Connections and progression notes, generated from the Coherence Map |
| `scripts/build_coherence.py` | Rebuilds `data/coherence.json` from the Coherence Map |
| `data/sba.json` | Smarter Balanced claims and Claim 1 targets, generated from OSPI's claim distributions |
| `scripts/build_sba.py` | Rebuilds `data/sba.json` (needs `pip3 install pypdf`) |
| `scripts/make_icons.py` | Redraws the app icons |
| `manifest.webmanifest`, `sw.js`, `icons/` | Install and offline support |

## Updating when OSPI publishes a new spreadsheet

1. Download the new "Mathematics Learning Standards Spreadsheet" from the [OSPI standards page](https://ospi.k12.wa.us/student-success/resources-subject-area/mathematics/mathematics-k-12-learning-standards). Save it as `source/math26-final-adoption-spreadsheet.xlsx`.
2. Rebuild the data. This needs the Python package `openpyxl` (`pip3 install openpyxl`):
   ```
   python3 scripts/build_data.py
   ```
   The script prints counts and lists anything that looks wrong.
   Then rebuild the Coherence Map connections, which are matched to the new codes:
   ```
   python3 scripts/build_coherence.py
   ```
   This downloads the Coherence Map's data, matches each WA standard to it through its 2011 code, and prints what it couldn't match.
   Then rebuild the Smarter Balanced claims (needs `pip3 install pypdf`):
   ```
   python3 scripts/build_sba.py
   ```
   This downloads OSPI's claim distribution PDFs and the Smarter Balanced content specifications into `source/sba/` and matches them through each standard's 2011 code.
3. In `sw.js`, change `const VERSION = "v1"` to `"v2"` (then `"v3"`, and so on). Installed copies only notice an update when this value changes.
4. Commit and push. GitHub Pages republishes in about a minute.

## Trying it on your computer

From this folder, run:
```
python3 -m http.server 8000
```
Then open http://localhost:8000. Opening `index.html` directly as a file won't work, because browsers block loading the data that way.

## Publishing on GitHub Pages

1. Create a new **public** repository on GitHub, e.g. `wa-math-standards`. Free GitHub Pages requires a public repository.
2. Push this folder to that repository.
3. In the repository, go to **Settings → Pages**. Under "Build and deployment," choose **Deploy from a branch**, then select the branch `main` and the folder `/ (root)`, and click **Save**.
4. After a minute or two the site is live at `https://<your-username>.github.io/wa-math-standards/`.

## Credits and license

This resource was adapted from original materials provided by the Office of Superintendent of Public Instruction. Original materials may be accessed at [Mathematics K–12 Learning Standards](https://ospi.k12.wa.us/student-success/resources-subject-area/mathematics/mathematics-k-12-learning-standards). OSPI's work is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The 2011 wording is from the Common Core State Standards for Mathematics, © 2010 National Governors Association Center for Best Practices and Council of Chief State School Officers. Smarter Balanced claims and targets are from OSPI's Smarter Balanced Mathematics Claims Distribution documents (CC BY 4.0; Smarter Balanced content © The Regents of the University of California, used with permission) and the Smarter Balanced Mathematics Content Specifications. Standard connections and progression notes are from the [Coherence Map](https://achievethecore.org/coherence-map/) by Achieve the Core (Student Achievement Partners); the notes draw on the Progressions for the Common Core State Standards. This is not an official OSPI site.
