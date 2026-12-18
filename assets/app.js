/* WA Math Standards Search — no build step, no dependencies. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const els = {
    q: $("q"), level: $("level"), path: $("path"), domain: $("domain"), cat: $("cat"), lang: $("lang"),
    onlyPriority: $("onlyPriority"), onlyNew: $("onlyNew"), showOld: $("showOld"), showCoh: $("showCoh"),
    results: $("results"), summary: $("summary"), loading: $("loading"),
  };

  let DATA = null;          // standards.json
  let TR = null;            // translations.json (loaded on demand)
  let trLoading = null;
  let COH = null;           // coherence.json (Coherence Map connections)
  let SBA = null;           // sba.json (Smarter Balanced claims and targets)
  let SI = null;            // sampleitems.json (Smarter Balanced sample item counts)
  const sbaOpen = new Set(); // codes whose SBA panel is open
  const byCode = {};        // WA code -> record
  let current = [];         // records currently listed
  const courseName = {};
  const catInfo = { K8: {}, HS: {} };

  // ---------- Utilities ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("show"), 1600);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    toast("Copied");
  }

  // ---------- Text formatting ----------
  // Split standard text into lines: sub-parts like "a. ..." become their own items.
  function parseLines(text) {
    return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^([a-z])\.\s*(.*)$/);
      if (m) return { sub: m[1], text: m[2] };
      return { text: l };
    });
  }

  // terms is a search matcher (see buildMatcher): phrases are marked as they are; other words are
  // marked when their word stem matches one searched for.
  function highlight(text, terms) {
    if (!terms || (!terms.phrases.length && !terms.stems.length)) return esc(text);
    const marked = [];
    if (terms.phrases.length) {
      const re = new RegExp(terms.phrases.map(reEsc).join("|"), "gi");
      let m;
      while ((m = re.exec(text))) { if (!m[0]) { re.lastIndex++; continue; } marked.push([m.index, m.index + m[0].length]); }
    }
    if (terms.stems.length) {
      const re = /[A-Za-z0-9\u00C0-\u024F]+/g;
      let m;
      while ((m = re.exec(text))) if (terms.wordHit(m[0])) marked.push([m.index, m.index + m[0].length]);
    }
    if (!marked.length) return esc(text);
    marked.sort((a, b) => a[0] - b[0]);
    let out = "", pos = 0;
    for (const [a, b] of marked) {
      if (a < pos) continue;
      out += esc(text.slice(pos, a)) + "<mark>" + esc(text.slice(a, b)) + "</mark>";
      pos = b;
    }
    return out + esc(text.slice(pos));
  }

  function textHTML(text, terms) {
    return '<div class="std-text">' + parseLines(text).map((l) => {
      if (l.sub) return '<div class="sub"><span class="sub-l">' + l.sub + '.</span><span>' + highlight(l.text, terms) + "</span></div>";
      const note = /^Plus standards are addressed/i.test(l.text) ? ' class="note"' : "";
      return "<p" + note + ">" + highlight(l.text, terms) + "</p>";
    }).join("") + "</div>";
  }

  function plainText(code, text, label) {
    const lines = parseLines(text);
    const head = code + (label ? " (" + label + ")" : "") + " – ";
    return lines.map((l, i) => (l.sub ? l.sub + ". " + l.text : (i === 0 ? head : "") + l.text)).join("\n");
  }

  // ---------- Records ----------
  function gradeLabel(g) { return g === "K" ? "Kindergarten" : "Grade " + g; }
  function coursesLabel(list) { return list.map((c) => courseName[c] || c).join(", "); }
  // High school pathways: teachers follow one sequence, so the other one can be hidden.
  const PATHS = { trad: ["ALG 1", "GEO", "ALG 2"], int: ["INT 1", "INT 2", "INT 3"] };
  function pathOf(c) { return PATHS.trad.includes(c) ? "trad" : PATHS.int.includes(c) ? "int" : ""; }
  function shownCourses(list) {
    const p = els.path.value;
    if (!p) return list;
    const other = p === "trad" ? PATHS.int : PATHS.trad;
    const r = list.filter((c) => !other.includes(c));
    return r.length ? r : list;
  }
  function catLabel(s) {
    const info = catInfo[s.band][s.cat];
    if (!info) return s.cat;
    return s.band === "HS" ? info.label + " " + info.name : s.cat + " " + info.name;
  }

  function prepare() {
    DATA.meta.courses.forEach((c) => { courseName[c.id] = c.name; });
    DATA.meta.catsK8.forEach((c) => { catInfo.K8[c.id] = c; });
    DATA.meta.catsHS.forEach((c) => { catInfo.HS[c.id] = c; });

    for (const s of DATA.standards) {
      if (!s.removed) byCode[s.code] = s;
      // Code keys: lists of code segments that a typed code can match.
      const keys = [];
      const add = (code) => { if (code) keys.push(code.toLowerCase().split(/[\s.\-]+/).filter(Boolean)); };
      if (!s.removed) {
        const p = s.code.split(".");                 // M, 7, R, RP, 2
        add(s.code);
        add(p.slice(1).join("."));                  // 7.R.RP.2
        add([p[1], p[3], p[4]].join("."));          // 7.RP.2
        if (s.band === "HS") add([p[3], p[4]].join("."));   // ASSE.1
      }
      if (s.old) {
        const o = s.old.code;                        // 7.RP.A.2 or HSA.SSE.A.1
        add(o);
        const op = o.split(".");
        if (op.length === 4) add([op[0], op[1], op[3]].join("."));  // 7.RP.2 / HSA.SSE.1
        const hs = o.match(/^HS([A-Z])\.(\w+)\.(\w)\.(\d+)$/);
        if (hs) {
          add(hs[1] + "." + hs[2] + "." + hs[3] + "." + hs[4]);     // A.SSE.A.1 (= A-SSE.A.1)
          add(hs[1] + "." + hs[2] + "." + hs[4]);                    // A-SSE.1
          add(hs[1] + hs[2] + "." + hs[4]);                          // ASSE.1
        }
      }
      s._keys = keys;

      const words = [];
      if (s.band === "K8") words.push(gradeLabel(s.grade), s.grade === "K" ? "K" : "");
      else words.push("high school", coursesLabel(s.courses), s.courses.join(" "));
      words.push(s.domain, catLabel(s), s.cat);
      s._newText = fold(s.versions.map((v) => v.text).join("\n"));
      s._oldText = s.old ? fold(s.old.text) : "";
      s._meta = fold(words.join(" "));
      s._newStems = stemIndex(s._newText);
      s._oldStems = stemIndex(s._oldText);
      s._metaStems = stemIndex(s._meta);
      for (const w of (s._newStems + s._oldStems + s._metaStems).split(" ")) if (w) VOCAB.add(w);
    }
  }

  // ---------- Word matching ----------
  // A light stemmer so "graphing", "graphs" and "graph" match, and "solve", "solving", "solved" all match.
  function stem(w) {
    if (w.length <= 3 || /\d/.test(w)) return w;
    if (/ies$/.test(w) && w.length > 4) w = w.slice(0, -3) + "y";
    else if (/(sses|xes|zes|ches|shes)$/.test(w)) w = w.slice(0, -2);
    else if (/[^siu]s$/.test(w)) w = w.slice(0, -1);
    if (/ing$/.test(w) && w.length > 5) { w = w.slice(0, -3); if (w.length > 3 && /([^aeiouls])\1$/.test(w)) w = w.slice(0, -1); }
    else if (/ed$/.test(w) && w.length > 4) { w = w.slice(0, -2); if (w.length > 3 && /([^aeiouls])\1$/.test(w)) w = w.slice(0, -1); }
    if (/ation$/.test(w)) w = w.slice(0, -3);   // estimation -> estimat (= estimate)
    if (/ly$/.test(w) && w.length > 5) w = w.slice(0, -2);
    if (/e$/.test(w) && w.length > 4) w = w.slice(0, -1);
    return w;
  }
  const wordsOf = (t) => t.match(/[a-z0-9\u00C0-\u024F]+/g) || [];
  const stemIndex = (t) => " " + wordsOf(t).map(stem).join(" ") + " ";
  const VOCAB = new Set();

  // Words that don't narrow a search.
  const STOP = new Set(("a an and are as at be by can do does for from how i in into is it of on or that the their " +
    "this to use using what when where which with about students student kids teach teaching lesson standard standards math mathematics").split(" "));

  // Teacher words for ideas the standards word differently. Keys and values are matched after stemming.
  const SYNONYMS = {
    slope: ["rate of change"], average: ["mean"], mean: ["average"],
    addition: ["add", "sum"], plus: ["add", "sum"], add: ["addition"],
    subtraction: ["subtract", "difference"], minus: ["subtract"], subtract: ["subtraction"],
    multiplication: ["multiply", "product"], multiply: ["multiplication", "product"], tabl: ["table"],
    division: ["divide", "quotient"], divid: ["division", "quotient"],
    fluency: ["efficiently, flexibly", "fluently"], fluent: ["efficiently, flexibly", "fluently"], fact: ["efficiently, flexibly"],
    "3d": ["three-dimensional"], "2d": ["two-dimensional"], solid: ["three-dimensional"],
    shap: ["figure"], figur: ["shape"], trig: ["trigonometric"], stat: ["statistic", "data"],
    chanc: ["probability", "likely"], odd: ["probability"], negativ: ["integer"], integer: ["negative"],
    exponent: ["power"], power: ["exponent"], money: ["dollar", "coin", "cent"], clock: ["time"],
    transformation: ["translation", "reflection", "rotation", "dilation"], algorithm: ["strateg"],
    percentag: ["percent"], decimal: ["decimal"], round: ["round"],
  };

  // Edit distance, for small typos ("quadradic").
  function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let rowMin = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  // One search term -> the stems and phrases that count as a match for it.
  function expandTerm(raw, quoted) {
    if (quoted) return { label: raw, stems: [], phrases: [raw] };
    const st = stem(raw);
    const stems = [st], phrases = [];
    let fixed = null;
    for (const alt of SYNONYMS[st] || SYNONYMS[raw] || []) {
      if (/[\s,\-]/.test(alt)) phrases.push(alt); else stems.push(stem(alt));
    }
    // Typo: the word isn't in the standards at all, even as the start of a word.
    const known = (x) => VOCAB.has(x) || [...VOCAB].some((v) => v.startsWith(x));
    if (st.length >= 5 && !/\d/.test(st) && !known(st)) {
      const max = st.length >= 8 ? 2 : 1;
      let best = null, bestD = max + 1;
      for (const v of VOCAB) {
        if (v.length < 4) continue;
        const d = editDistance(st, v, max);
        if (d < bestD || (d === bestD && best && v.length < best.length)) { best = v; bestD = d; }
      }
      if (best && bestD <= max) { stems.push(best); fixed = best; }
    }
    return { label: raw, stems, phrases, fixed };
  }

  // Does a term appear in one field? 2 = whole word, 1 = start of a longer word / phrase.
  function termIn(term, stemsStr, text) {
    let hit = 0;
    for (const p of term.phrases) if (text.includes(p)) return 2;
    for (const x of term.stems) {
      if (stemsStr.includes(" " + x + " ")) return 2;
      if (x.length >= 3 && stemsStr.includes(" " + x)) hit = 1;
    }
    return hit;
  }

  // For highlighting: every stem and phrase searched for, in a form highlight() can use.
  function buildMatcher(terms) {
    const stems = [...new Set(terms.flatMap((t) => t.stems))].filter((x) => x.length > 1);
    const phrases = [...new Set(terms.flatMap((t) => t.phrases))].filter((x) => x.length > 1);
    return {
      stems, phrases,
      wordHit: (w) => {
        const s = stem(fold(w));
        return stems.some((x) => s === x || (x.length >= 3 && s.startsWith(x)));
      },
    };
  }

  // ---------- Search ----------
  function parseQuery(raw) {
    const q = raw.trim();
    if (!q) return { kind: "none" };
    // A code: no spaces, has a separator, starts with a letter/number and has a digit.
    if (/^[A-Za-z0-9]+([.\-][A-Za-z0-9+]+)+\.?$/.test(q) && /\d|^m\./i.test(q)) {
      let parts = q.toLowerCase().split(/[.\-]+/).filter(Boolean);
      const last = parts[parts.length - 1];
      const sub = last.match(/^(\d+)([a-z])$/);   // 7.RP.A.2a -> part a
      if (sub) parts[parts.length - 1] = sub[1];
      return { kind: "code", parts, sub: sub ? sub[2] : null };
    }
    // Grade or course named in the query ("grade 7", "7th grade", "kindergarten", "algebra 1", "integrated 2")
    let rest = " " + q + " ", grade = null, course = null;
    const take = (re, fn) => { rest = rest.replace(re, (...m) => { fn(m); return " "; }); };
    take(/\s(?:grade|gr\.?)\s*(k|[1-8])(?=\s)/i, (m) => { grade = m[1].toUpperCase(); });
    take(/\s([1-8])(?:st|nd|rd|th)[\s-]+grade(?=\s)/i, (m) => { grade = m[1]; });
    take(/\s(?:kindergarten|kinder)(?=\s)/i, () => { grade = "K"; });
    take(/\s(?:algebra|alg\.?)\s*(1|2|i|ii)(?=\s)/i, (m) => { course = /^(2|ii)$/i.test(m[1]) ? "ALG 2" : "ALG 1"; });
    take(/\s(?:integrated|int\.?)\s*(?:math\s*)?([1-3])(?=\s)/i, (m) => { course = "INT " + m[1]; });
    take(/\s(?:third[\s-]credit|3rd[\s-]credit)(?:\s+math)?(?=\s)/i, () => { course = "HS-3rd Cr+"; });
    const toks = [];
    rest.replace(/"([^"]+)"|(\S+)/g, (_, phrase, word) => {
      if (phrase) { const p = fold(phrase).trim(); if (p) toks.push({ w: p, q: true }); return; }
      for (const w of wordsOf(fold(word))) toks.push({ w, q: false });
    });
    // Drop filler words and single letters, unless that would leave nothing.
    let kept = toks.filter((r) => r.q || (!STOP.has(r.w) && (r.w.length > 1 || /\d/.test(r.w))));
    if (!kept.length) kept = toks.filter((r) => r.w.length > 1);
    const terms = kept.map((r) => expandTerm(r.w, r.q));
    return { kind: terms.length || grade || course ? "words" : "none", terms, grade, course };
  }

  function codeScore(s, parts) {
    let best = 0;
    for (const key of s._keys) {
      if (key.length < parts.length) continue;
      let ok = true;
      for (let i = 0; i < parts.length - 1; i++) if (key[i] !== parts[i]) { ok = false; break; }
      if (!ok) continue;
      const lastK = key[parts.length - 1], lastP = parts[parts.length - 1];
      if (lastK === lastP) best = Math.max(best, key.length === parts.length ? 3 : 2);
      else if (lastK.startsWith(lastP)) best = Math.max(best, 1);
    }
    return best;
  }

  function wordScore(s, terms) {
    let score = 0, matched = 0, onlyOld = true;
    for (const t of terms) {
      const inNew = termIn(t, s._newStems, s._newText), inMeta = termIn(t, s._metaStems, s._meta), inOld = termIn(t, s._oldStems, s._oldText);
      if (!inNew && !inMeta && !inOld) continue;
      matched++;
      if (inNew || inMeta) onlyOld = false;
      score += inNew * 3 + inMeta * 2 + inOld;
    }
    return { score, matched, onlyOld: matched > 0 && onlyOld };
  }

  function readState() {
    return {
      q: els.q.value, level: els.level.value, domain: els.domain.value, cat: els.cat.value,
      lang: els.lang.value, pri: els.onlyPriority.checked, nw: els.onlyNew.checked, old: els.showOld.checked,
      coh: els.showCoh.checked,
    };
  }

  function filterAndRank(st) {
    const pq = parseQuery(st.q);
    const course = st.level.startsWith("c:") ? st.level.slice(2) : null;
    let out = [];
    for (const s of DATA.standards) {
      // Removed standards appear only for code searches.
      if (s.removed && pq.kind !== "code") continue;
      if (st.level) {
        if (st.level === "HS") { if (s.band !== "HS") continue; }
        else if (course) { if (s.band !== "HS" || !s.courses.includes(course)) continue; }
        else if (s.band !== "K8" || s.grade !== st.level) continue;
      }
      if (st.domain && s.domain !== st.domain) continue;
      if (st.cat) {
        const [band, id] = st.cat.split(":");
        if (s.band !== band || s.cat !== id) continue;
      }
      if (st.pri) {
        const p = s.band === "K8" ? s.priority : (course ? s.priorityIn.includes(course) : s.priorityIn.length > 0);
        if (!p) continue;
      }
      if (st.nw && !s.isNew) continue;

      let score = 1, onlyOld = false;
      if (pq.kind === "code") {
        score = codeScore(s, pq.parts);
        if (!score) continue;
      } else if (pq.kind === "words") {
        if (pq.grade && (s.band !== "K8" || s.grade !== pq.grade)) continue;
        if (pq.course && (s.band !== "HS" || !s.courses.includes(pq.course))) continue;
        const r = pq.terms.length ? wordScore(s, pq.terms) : { score: 1, matched: 0, onlyOld: false };
        if (!r.score) continue;
        score = r.score; onlyOld = r.onlyOld;
        out.push({ s, score, onlyOld, matched: r.matched });
        continue;
      }
      out.push({ s, score, onlyOld });
    }
    // Keep standards with every word. If none has them all, keep the closest: the most words matched.
    let partial = null;
    if (pq.kind === "words" && pq.terms.length) {
      const need = pq.terms.length;
      const best = out.reduce((m, it) => Math.max(m, it.matched), 0);
      if (best === need) out = out.filter((it) => it.matched === need);
      else if (best > 0) {
        // With 3+ words, also keep standards one word short, so a single odd word doesn't hide good matches.
        const min = need >= 3 && best >= 3 ? best - 1 : best;
        out = out.filter((it) => it.matched >= min);
        partial = { best, need, min };
      }
      else out = [];
    }
    if (pq.kind !== "none") out.sort((a, b) => (b.matched || 0) - (a.matched || 0) || b.score - a.score || a.s.order - b.s.order);
    return { list: out, pq, course: course || pq.course || null, partial };
  }

  // ---------- Rendering ----------
  function versionsFor(s, course) {
    if (s.versions.length < 2) return s.versions;
    if (course) return s.versions.filter((v) => v.courses.includes(course));
    const shown = shownCourses(s.courses);
    const r = s.versions.filter((v) => v.courses.some((c) => shown.includes(c)));
    return r.length ? r : s.versions;
  }

  function translationHTML(s, st) {
    if (!st.lang || s.removed) return "";
    if (!TR) return '<div class="translation"><div class="tr-label">Loading translation…</div></div>';
    const t = TR[s.code];
    if (!t || !t[st.lang]) return "";
    const langName = DATA.meta.langs.find((l) => l.id === st.lang).name;
    let note = "";
    if (s.versions.length > 1) {
      note = t.v >= 0
        ? " — translation of the " + coursesLabel(s.versions[t.v].courses) + " wording"
        : " — translation covers the full standard, including parts some courses don’t teach";
    }
    return '<div class="translation" lang="' + st.lang + '"><div class="tr-label" lang="en">' + esc(langName + note) +
      "</div>" + textHTML(t[st.lang], []) + "</div>";
  }

  // ---------- Coherence Map ----------
  function firstLine(s) {
    const lines = s.versions[0].text.split("\n").map((l) => l.trim()).filter(Boolean);
    const t = lines.find((l) => !/^Plus standards are addressed/i.test(l)) || lines[0] || "";
    return t.length > 140 ? t.slice(0, 137).replace(/\s+\S*$/, "") + "…" : t;
  }

  function cohItem(r) {
    if (r.code && byCode[r.code]) {
      const s = byCode[r.code];
      const where = s.band === "K8" ? gradeLabel(s.grade) : "High school";
      return '<li><a class="coh-code" href="#/?q=' + encodeURIComponent(r.code) + '&coh=1">' + esc(r.code) + "</a>" +
        '<span class="coh-old">' + esc(r.old) + " · " + esc(where) + "</span>" +
        '<span class="coh-text">' + esc(firstLine(s)) + "</span></li>";
    }
    return '<li class="coh-dropped"><a class="coh-code" href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.old) + " ↗</a>" +
      '<span class="badge removed">Not in WA 2026</span>' +
      '<span class="coh-text">' + esc(r.text.length > 140 ? r.text.slice(0, 137).replace(/\s+\S*$/, "") + "…" : r.text) + "</span></li>";
  }

  function coherenceHTML(s, st) {
    if (!COH || s.removed) return "";
    const c = COH.standards[s.code];
    if (!c) {
      const why = s.isNew ? "New in 2026, so it isn’t on the Coherence Map." : "This standard isn’t on the Coherence Map.";
      return '<p class="coh-none">' + why + "</p>";
    }
    const list = (items, empty) => items.length
      ? '<ul class="coh-list">' + items.map(cohItem).join("") + "</ul>"
      : '<p class="coh-empty">' + empty + "</p>";
    const count = (n, one, many) => n + " " + (n === 1 ? one : many);
    const label = "Where it comes from (" + c.from.length + ") and where it’s going (" + c.to.length + ")";
    const notes = c.notes
      ? '<div class="coh-notes"><h3>Progression notes</h3>' + c.notes +
        (c.fig ? '<p class="coh-fig">This note has a figure. <a href="' + esc(c.url) + '" target="_blank" rel="noopener">See it on the Coherence Map ↗</a></p>' : "") + "</div>"
      : "";
    return '<details class="coh"' + (st.coh ? " open" : "") + "><summary>" + esc(label) + "</summary>" +
      '<div class="coh-grid">' +
      '<section><h3>← Comes from <span>' + esc(count(c.from.length, "standard", "standards")) + "</span></h3>" +
      list(c.from, "Nothing earlier on the Coherence Map. This is a starting point.") + "</section>" +
      '<section><h3>Leads to → <span>' + esc(count(c.to.length, "standard", "standards")) + "</span></h3>" +
      list(c.to, "Nothing later on the Coherence Map.") + "</section>" +
      "</div>" + notes +
      '<p class="coh-src">Connections and notes from the <a href="' + esc(c.url) + '" target="_blank" rel="noopener">Coherence Map ↗</a> by Achieve the Core, matched to WA 2026 codes through each standard’s 2011 code.</p>' +
      "</details>";
  }

  // ---------- Smarter Balanced (SBA) ----------
  const claimList = (cs) => cs.length === 1 ? "Claim " + cs[0] : "Claims " + cs.slice(0, -1).join(", ") + (cs.length > 2 ? "," : "") + " and " + cs[cs.length - 1];

  // ---------- Smarter Balanced sample items ----------
  // A link to sampleitems.smarterbalanced.org, filtered to math, a grade, a claim, and a target or standard.
  function siUrl(grade, claim, opts) {
    const p = new URLSearchParams({ Subject: "MATH", Grade: String(SI.meta.gradeParam[grade]), Claim: "MATH" + claim });
    if (opts && opts.target) p.set("Target", opts.target);
    if (opts && opts.std) p.set("CoreStandards", opts.std);
    return SI.meta.url + "?" + p.toString();
  }
  const items = (n) => n + (n === 1 ? " item" : " items");
  const siLink = (url, text) => '<a class="si-link" href="' + esc(url) + '" target="_blank" rel="noopener">' + text + " ↗</a>";

  // The "Practice with sample items" block for one standard.
  function sampleItemsHTML(s, a) {
    if (!SI) return "";
    const own = SI.standards[s.code];
    const grade = a ? a.grade : own && own.grade;
    const gi = grade && SI.grades[grade];
    if (!gi) return "";
    const links = [];
    if (own) {
      links.push("<li><strong>This standard:</strong> " + own.labels.map(([label, n]) =>
        siLink(siUrl(grade, 1, { std: label }), esc(label) + " · " + items(n))).join(" ") + "</li>");
    } else {
      links.push('<li class="sba-no">No Claim 1 sample items for this standard yet.</li>');
    }
    if (a && a.target && gi.targets[a.target]) {
      links.push("<li><strong>Same target:</strong> " + siLink(siUrl(grade, 1, { target: a.target }), "Claim 1 Target " + esc(a.target) + " · " + items(gi.targets[a.target])) + "</li>");
    }
    const other = (a ? a.claims : []).filter((c) => c > 1 && gi.claims[c]);
    if (other.length) {
      links.push("<li><strong>Claims 2–4</strong> (not tied to one standard): " + other.map((c) =>
        siLink(siUrl(grade, c), "Claim " + c + " · " + items(gi.claims[c]))).join(" ") + "</li>");
    }
    return '<div class="si"><h4>Practice with sample items</h4><ul>' + links.join("") + "</ul>" +
      '<p class="sba-note">Opens Smarter Balanced’s Sample Items site, filtered for you. Counts as of ' + esc(SI.meta.collected) + ".</p></div>";
  }

  function sbaButton(s, idx) {
    const a = SBA && SBA.standards[s.code];
    if (!a) {
      // Not in OSPI's claim distribution, but Smarter Balanced has sample items for it.
      if (!(SI && SI.standards[s.code])) return "";
      const open = sbaOpen.has(s.code);
      return '<button type="button" class="btn btn-small btn-sba" data-act="sba" data-i="' + idx + '" aria-expanded="' + open + '" aria-controls="sba-' + idx + '">SBA sample items</button>';
    }
    const open = sbaOpen.has(s.code);
    const label = a.eligible ? "SBA: eligible in Claims 2–4"
      : "SBA: " + claimList(a.claims) + (a.target ? " · Target " + a.target : "") + (a.parts ? " · partly" : "");
    return '<button type="button" class="btn btn-small btn-sba" data-act="sba" data-i="' + idx + '" aria-expanded="' + open + '" aria-controls="sba-' + idx + '">' + esc(label) + "</button>";
  }

  function sbaHTML(s, idx) {
    const a = SBA && SBA.standards[s.code];
    if (!a) {
      if (!(SI && SI.standards[s.code])) return "";
      return '<div class="sba" id="sba-' + idx + '"' + (sbaOpen.has(s.code) ? "" : " hidden") + ">" +
        "<h3>Smarter Balanced · High school SBA (grade 10)</h3>" +
        '<p class="sba-note">OSPI’s claim distribution doesn’t list this standard, but Smarter Balanced has Claim 1 sample items for it.</p>' +
        sampleItemsHTML(s, null) + "</div>";
    }
    const g = SBA.grades[a.grade];
    const names = SBA.meta.claims;
    const testName = a.grade === "10" ? "High school SBA (grade 10)" : "Grade " + a.grade + " SBA";
    const t = a.target && g.targets[a.target];
    const rows = a.claims.map((c) => {
      let r = "<li><strong>Claim " + c + "</strong> · " + esc(names[c]);
      if (c === 1 && t) {
        r += '<div class="sba-target">Target ' + esc(a.target) + ": " + esc(t.title) +
          '<span class="sba-tags">' + (t.dok ? "<span>DOK " + esc(t.dok) + "</span>" : "") +
          "<span>" + (t.supporting ? "Supporting cluster" : "Priority cluster") + "</span></span></div>";
      }
      return r + "</li>";
    }).join("");
    let parts = "";
    if (a.parts) {
      const text = {};
      (s.old.text || "").split("\n").forEach((l) => { const m = l.match(/^\s*([a-f])\.\s*(.*)$/); if (m) text[m[1]] = m[2]; });
      parts = '<div class="sba-parts"><p><strong>Only part of this standard is assessed.</strong> The parts of the 2011 standard (' + esc(a.old) + "):</p><ul>" +
        a.parts.map((p) => "<li" + (p.claims.length ? "" : ' class="sba-no"') + "><span class=\"sba-part-status\">" +
          esc(p.claims.length ? claimList(p.claims) + (p.target ? " (Target " + p.target + ")" : "") : "Not assessed") + "</span> " +
          "<strong>" + esc(p.part) + ".</strong> " + esc(text[p.part] || "") + "</li>").join("") +
        "</ul></div>";
    }
    const eligible = a.eligible ? '<p class="sba-note">Not a focus of any claim, but eligible to appear in Claims 2–4.</p>' : "";
    return '<div class="sba" id="sba-' + idx + '"' + (sbaOpen.has(s.code) ? "" : " hidden") + ">" +
      "<h3>Smarter Balanced · " + esc(testName) + "</h3>" +
      '<ul class="sba-claims">' + rows + "</ul>" + eligible + parts + sampleItemsHTML(s, a) +
      '<p class="sba-src">From OSPI’s <a href="' + esc(g.source) + '" target="_blank" rel="noopener">claim distribution ↗</a>, which follows the Smarter Balanced item specifications. ' +
      "The SBA is written to the 2011 standards, so this is matched through " + esc(a.old) + ". " +
      'Item specs and sample items: <a href="' + esc(SBA.meta.explorerUrl) + '" target="_blank" rel="noopener">Smarter Content Explorer ↗</a></p></div>';
  }

  function priorityLabel(s, course) {
    if (s.band === "K8") return s.priority ? "Priority" : "";
    if (!s.priorityIn.length) return "";
    if (course) return s.priorityIn.includes(course) ? "Priority" : "";
    const shown = shownCourses(s.courses);
    const pin = s.priorityIn.filter((c) => shown.includes(c));
    return !pin.length ? "" : pin.length === shown.length ? "Priority" : "Priority in " + coursesLabel(pin);
  }

  function cardHTML(item, idx, ctx) {
    const { s, onlyOld } = item;
    const { st, course, terms } = ctx;
    const b = [];
    if (s.removed) b.push('<span class="badge removed">Removed in 2026</span>');
    if (s.band === "K8") b.push('<span class="badge">' + esc(gradeLabel(s.grade)) + "</span>");
    else shownCourses(s.courses).forEach((c) => b.push('<span class="badge course" title="' + esc(courseName[c]) + '">' + esc(courseName[c]) + "</span>"));
    if (s.domain) b.push('<span class="badge">' + esc(s.domain) + "</span>");
    if (s.cat) b.push('<span class="badge" title="Previous (2011) domain">' + esc(catLabel(s)) + "</span>");
    const pLabel = priorityLabel(s, course);
    if (pLabel) b.push('<span class="badge priority">' + esc(pLabel) + "</span>");
    if (s.isNew) b.push('<span class="badge new">New in 2026</span>');

    const vs = versionsFor(s, course);
    let body;
    if (vs.length === 1) {
      body = textHTML(vs[0].text, terms);
      const shownAll = shownCourses(s.courses);
      if (course && s.versions.some((v) => v !== vs[0] && v.courses.some((c) => shownAll.includes(c))))
        body += '<p class="old-match">Wording differs in other courses.</p>';
    } else {
      body = vs.map((v) => {
        const vi = s.versions.indexOf(v);
        const shown = shownCourses(s.courses);
        return '<div class="version"><div class="version-label">' + esc(coursesLabel(v.courses.filter((c) => shown.includes(c)))) + "</div>" +
          textHTML(v.text, terms) +
          '<div class="actions"><button type="button" class="btn btn-small" data-act="copy" data-i="' + idx + '" data-v="' + vi + '">Copy this wording</button></div></div>';
      }).join("");
    }

    const old = s.old && !s.removed
      ? '<details class="old"' + (st.old || onlyOld ? " open" : "") + "><summary>2011 wording (" + esc(s.old.code) + ")</summary>" +
        textHTML(s.old.text, terms) +
        '<div class="actions"><button type="button" class="btn btn-small btn-quiet" data-act="copyOld" data-i="' + idx + '">Copy 2011 wording</button></div></details>'
      : "";

    const formerly = s.old && !s.removed ? '<span class="formerly">formerly <code>' + esc(s.old.code) + "</code></span>" : "";
    const removedNote = s.removed ? '<p class="old-match">This Common Core standard is not in the 2026 standards.</p>' : "";
    const matchNote = onlyOld ? '<p class="old-match">Matched in the 2011 wording.</p>' : "";

    const acts = [];
    if (vs.length === 1) acts.push('<button type="button" class="btn btn-small" data-act="copy" data-i="' + idx + '" data-v="' + s.versions.indexOf(vs[0]) + '">Copy standard + text</button>');
    if (!s.removed) acts.push(sbaButton(s, idx));

    return '<article class="card' + (s.removed ? " removed" : "") + '">' +
      '<div class="card-head"><span class="code">' + esc(s.code) + "</span>" + formerly + "</div>" +
      '<div class="badges">' + b.join("") + "</div>" + removedNote + matchNote + body +
      translationHTML(s, st) + old + coherenceHTML(s, st) + '<div class="actions">' + acts.join("") + "</div>" +
      (s.removed ? "" : sbaHTML(s, idx)) + "</article>";
  }

  let lastCtx = null;
  let browseAll = false;
  // Make sure every card is on the page (large lists render in two steps).
  function finishRender() { if (render._rest) render._rest(); }
  function hsChips(chip) {
    const m = DATA.meta;
    const p = els.path.value;
    const row = (key, label) => '<div class="chip-group chip-sub"><span class="chip-sublabel">' + label + "</span>" +
      m.courses.filter((c) => pathOf(c.id) === key).map((c) => chip("c:" + c.id, c.name)).join("") + "</div>";
    const rest = m.courses.filter((c) => !pathOf(c.id)).map((c) => chip("c:" + c.id, c.name)).join("");
    return '<div class="chip-group"><span class="chip-label">High school</span>' + chip("HS", "All high school") + rest + "</div>" +
      (p ? row(p, "") : row("trad", "Traditional") + row("int", "Integrated")) +
      (p ? '<p class="path-note">Showing ' + (p === "trad" ? "Algebra 1, Geometry, Algebra 2" : "Integrated Math 1–3") +
        ' courses. <button type="button" class="link-btn" data-act="pathBoth">Show both pathways</button></p>' : "");
  }
  function startHTML(total) {
    const chip = (v, label) => '<button type="button" class="chip" data-act="pickLevel" data-level="' + esc(v) + '">' + esc(label) + "</button>";
    const m = DATA.meta;
    return '<div class="start">' +
      "<h2>Find a standard</h2>" +
      "<p>Search above, or pick a grade or course to start.</p>" +
      '<div class="chip-group"><span class="chip-label">K–8</span>' + m.grades.map((g) => chip(g, g === "K" ? "K" : "Grade " + g)).join("") + "</div>" +
      hsChips(chip) +
      '<p class="start-all"><button type="button" class="link-btn" data-act="browseAll">Or browse all ' + total + " standards</button></p>" +
      "</div>";
  }
  function render() {
    if (!DATA) return;
    const st = readState();
    if (st.lang && !TR) loadTranslations();
    const { list, pq, course, partial } = filterAndRank(st);
    current = list;
    const terms = pq.kind === "words" && pq.terms.length ? buildMatcher(pq.terms) : null;
    lastCtx = { st, course, terms };

    const parts = [];
    if (st.level) parts.push(els.level.options[els.level.selectedIndex].text);
    if (st.domain) parts.push(st.domain);
    if (st.cat) parts.push(els.cat.options[els.cat.selectedIndex].text);
    if (st.pri) parts.push("priority");
    if (st.nw) parts.push("new in 2026");
    const anyFilter = st.q || parts.length;
    const active = parts.length + (st.old ? 1 : 0) + (st.coh ? 1 : 0) + (st.lang ? 1 : 0);
    $("filtersToggle").textContent = "Filters" + (active ? " (" + active + ")" : "");
    // The pathway only matters for high school; hide it when a K–8 grade is picked.
    $("pathField").hidden = DATA.meta.grades.includes(st.level);
    if (anyFilter) browseAll = false;
    if (!anyFilter && !browseAll) {
      // Start screen: no standards until the user searches or picks a filter.
      render._token = null;
      els.summary.innerHTML = "";
      els.results.innerHTML = startHTML(list.length);
      writeHash(st);
      return;
    }
    els.summary.innerHTML = esc(list.length + (list.length === 1 ? " standard" : " standards") +
      (parts.length ? " · " + parts.join(" · ") : "")) +
      (anyFilter ? ' <button type="button" class="link-btn" data-act="clear">Clear search and filters</button>' : "") +
      (list.length ? ' <button type="button" class="btn btn-small print-btn" data-act="print"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/></svg>Print / Save as PDF</button>' : "");
    const notes = [];
    const fixes = pq.kind === "words" ? pq.terms.filter((t) => t.fixed) : [];
    if (fixes.length) notes.push("Also searched for " + fixes.map((t) => "“" + esc(t.fixed) + "”").join(", ") + " (close to what you typed).");
    if (partial) notes.push("No standard has all " + partial.need + " of your words, so these have " + (partial.min < partial.best ? partial.min + " or " + partial.best : partial.best) + " of them, best matches first. Try fewer words for a closer match.");
    if (notes.length) els.summary.innerHTML += '<span class="search-note">' + notes.join(" ") + "</span>";

    if (!list.length) {
      let hint = "Try fewer words, or a shorter code (like <code>7.RP</code>).";
      if (st.q && parts.length) {
        const n = filterAndRank(Object.assign({}, st, { level: "", domain: "", cat: "", pri: false, nw: false })).list.length;
        if (n) hint = "<strong>" + n + (n === 1 ? " standard matches" : " standards match") + " with no filters</strong> (you have " + esc(parts.join(", ")) +
          ' selected). <button type="button" class="btn btn-small" data-act="clearFilters">Show all ' + n + "</button>";
      }
      els.results.innerHTML = '<div class="card"><p>No standards match.</p><p class="old-match">' + hint + "</p></div>";
    } else {
      // Render in chunks so large lists stay responsive.
      const first = 60;
      els.results.innerHTML = list.slice(0, first).map((it, i) => cardHTML(it, i, lastCtx)).join("");
      if (list.length > first) {
        const token = (render._token = {});
        render._rest = () => {
          render._rest = null;
          if (render._token !== token) return;
          els.results.insertAdjacentHTML("beforeend", list.slice(first).map((it, i) => cardHTML(it, i + first, lastCtx)).join(""));
        };
        requestAnimationFrame(() => render._rest && render._rest());
      }
    }
    writeHash(st);
  }

  // ---------- Filters ----------
  function opt(value, label) { const o = document.createElement("option"); o.value = value; o.textContent = label; return o; }
  function group(label, items) { const g = document.createElement("optgroup"); g.label = label; items.forEach((i) => g.appendChild(i)); return g; }

  function buildFilters() {
    const m = DATA.meta;
    els.path.append(opt("", "Both"), opt("trad", "Alg 1, Geo, Alg 2"), opt("int", "Integrated 1–3"));
    fillLevels();
    els.domain.append(opt("", "All domains"), ...m.domains.map((d) => opt(d, d)));
    els.lang.append(opt("", "None"), ...m.langs.map((l) => opt(l.id, l.name)));
    fillCats();
  }

  // Course choices depend on the high school pathway.
  function fillLevels() {
    const m = DATA.meta;
    const keep = els.level.value;
    const p = els.path.value;
    const courses = m.courses.filter((c) => !p || !pathOf(c.id) || pathOf(c.id) === p);
    els.level.textContent = "";
    els.level.append(opt("", "All grades & courses"),
      group("K–8", m.grades.map((g) => opt(g, gradeLabel(g)))),
      group("High school", [opt("HS", "All high school")].concat(courses.map((c) => opt("c:" + c.id, c.name)))));
    els.level.value = [...els.level.options].some((o) => o.value === keep) ? keep : (keep.startsWith("c:") ? "HS" : "");
  }
  function setPath(p) {
    els.path.value = p;
    try { localStorage.setItem("path", p); } catch (e) {}
    fillLevels();
  }

  // Previous-domain choices depend on the grade/course filter.
  function fillCats() {
    const keep = els.cat.value;
    const lv = els.level.value;
    const inUse = (band, pred) => new Set(DATA.standards.filter((s) => s.band === band && !s.removed && pred(s)).map((s) => s.cat));
    els.cat.textContent = "";
    els.cat.append(opt("", "All previous domains"));
    const k8 = !lv || (lv !== "HS" && !lv.startsWith("c:"));
    const hs = !lv || lv === "HS" || lv.startsWith("c:");
    if (k8) {
      const used = inUse("K8", (s) => !lv || s.grade === lv);
      els.cat.append(group("K–8", DATA.meta.catsK8.filter((c) => used.has(c.id)).map((c) => opt("K8:" + c.id, c.id + " – " + c.name))));
    }
    if (hs) {
      const course = lv.startsWith("c:") ? lv.slice(2) : null;
      const used = inUse("HS", (s) => !course || s.courses.includes(course));
      els.cat.append(group("High school", DATA.meta.catsHS.filter((c) => used.has(c.id)).map((c) => opt("HS:" + c.id, c.label + " – " + c.name))));
    }
    els.cat.value = [...els.cat.options].some((o) => o.value === keep) ? keep : "";
  }

  // ---------- URL state ----------
  function writeHash(st) {
    if (view() !== "standards") return;
    const p = new URLSearchParams();
    if (st.q) p.set("q", st.q);
    if (st.level) p.set("level", st.level);
    if (st.domain) p.set("domain", st.domain);
    if (st.cat) p.set("cat", st.cat);
    if (st.lang) p.set("lang", st.lang);
    if (els.path.value) p.set("path", els.path.value);
    if (st.pri) p.set("priority", "1");
    if (st.nw) p.set("new", "1");
    if (st.old) p.set("old", "1");
    if (st.coh) p.set("coh", "1");
    const h = "#/" + (p.toString() ? "?" + p.toString() : "");
    if (location.hash !== h) history.replaceState(null, "", h);
  }

  function readHash() {
    const h = location.hash.replace(/^#\/?/, "");
    const i = h.indexOf("?");
    const p = new URLSearchParams(i >= 0 ? h.slice(i + 1) : "");
    const setSel = (el, v) => { if ([...el.options].some((o) => o.value === v)) el.value = v; else el.value = ""; };
    els.q.value = p.get("q") || "";
    let path = p.get("path");
    if (path === null) { try { path = localStorage.getItem("path") || ""; } catch (e) { path = ""; } }
    const lvl = p.get("level") || "";
    if (lvl.startsWith("c:") && pathOf(lvl.slice(2))) path = pathOf(lvl.slice(2));
    setSel(els.path, path);
    fillLevels();
    setSel(els.level, lvl);
    fillCats();
    setSel(els.domain, p.get("domain") || "");
    setSel(els.cat, p.get("cat") || "");
    setSel(els.lang, p.get("lang") || (localStorage.getItem("lang") || ""));
    els.onlyPriority.checked = p.get("priority") === "1";
    els.onlyNew.checked = p.get("new") === "1";
    els.showOld.checked = p.get("old") === "1";
    els.showCoh.checked = p.get("coh") === "1";
  }

  function view() {
    const h = location.hash.replace(/^#\/?/, "").split("?")[0];
    return ["sba", "practices", "glossary", "about"].includes(h) ? h : "standards";
  }

  function showView() {
    const v = view();
    for (const name of ["standards", "sba", "practices", "glossary", "about"]) $("view-" + name).hidden = name !== v;
    if (v === "sba") renderSbaView();
    document.querySelectorAll(".tabs a").forEach((a) => {
      if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
  }

  // ---------- Translations ----------
  function loadTranslations() {
    if (TR || trLoading) return trLoading;
    trLoading = fetch("data/translations.json").then((r) => r.json()).then((d) => { TR = d; render(); })
      .catch(() => { trLoading = null; toast("Couldn’t load translations"); });
    return trLoading;
  }

  // ---------- SBA claim distribution view ----------
  const SBA_GRADES = ["3", "4", "5", "6", "7", "8", "10"];
  const sbaGradeName = (g) => g === "10" ? "Grade 10 (high school)" : "Grade " + g;

  function sbaGrade() {
    const h = location.hash.replace(/^#\/?/, "");
    const i = h.indexOf("?");
    const g = new URLSearchParams(i >= 0 ? h.slice(i + 1) : "").get("grade");
    if (SBA_GRADES.includes(g)) return g;
    try { const saved = localStorage.getItem("sbaGrade"); if (SBA_GRADES.includes(saved)) return saved; } catch (e) {}
    return "3";
  }

  function renderSbaView() {
    if (!SBA || !DATA) return;
    const g = sbaGrade();
    try { localStorage.setItem("sbaGrade", g); } catch (e) {}
    $("sbaGrades").innerHTML = SBA_GRADES.map((x) =>
      '<a href="#/sba?grade=' + x + '"' + (x === g ? ' aria-current="page"' : "") + ">" + (x === "10" ? "Grade 10" : "Grade " + x) + "</a>").join("");

    const info = SBA.grades[g];
    const names = SBA.meta.claims;
    const claimInfo = SBA.meta.claimInfo || {};
    const rows = Object.entries(SBA.standards).filter(([, a]) => a.grade === g)
      .map(([code, a]) => ({ code, a, s: byCode[code] })).filter((r) => r.s)
      .sort((x, y) => x.s.order - y.s.order);

    // Claim totals for this grade
    const count = { 1: 0, 2: 0, 3: 0, 4: 0 };
    rows.forEach((r) => r.a.claims.forEach((c) => { count[c]++; }));
    const targets = Object.keys(info.targets);

    const si = SI && SI.grades[g];
    const claimCards = ["1", "2", "3", "4"].map((c) => {
      const ci = claimInfo[c] || {};
      const smps = (ci.smps || []).map((n) => '<a href="#/practices">SMP ' + n + "</a>").join(", ");
      const n = count[c];
      return '<article class="claim-card claim-' + c + '"><h3><span class="claim-num">Claim ' + c + "</span> " + esc(names[c]) + "</h3>" +
        (ci.desc ? "<p>" + esc(ci.desc) + "</p>" : "") +
        '<p class="claim-meta"><strong>' + n + "</strong> standard" + (n === 1 ? "" : "s") +
        (c === "1" ? " in " + targets.length + " targets (A–" + targets[targets.length - 1] + ")" : " listed") +
        (smps ? " · Practices: " + smps : "") + "</p>" +
        (si && si.claims[c] ? '<p class="claim-si">' + siLink(siUrl(g, c), "Sample items · " + items(si.claims[c])) + "</p>" : "") + "</article>";
    }).join("");

    const stdRow = (r) => {
      const a = r.a, s = r.s;
      const text = s.versions[0].text.split("\n")[0];
      const chips = [1, 2, 3, 4].map((c) => '<span class="cl' + (a.claims.includes(c) ? " on" : "") + '" title="Claim ' + c + ": " +
        esc(names[c]) + (a.claims.includes(c) ? "" : " (not listed)") + '">' + c + "</span>").join("");
      return '<li class="dist-std"><div class="dist-codes"><a href="#/?q=' + encodeURIComponent(s.code) + '">' + esc(s.code) + "</a>" +
        '<span class="dist-old">' + esc(a.old) + "</span>" + (a.parts ? '<span class="dist-partly">partly</span>' : "") +
        (SI && SI.standards[s.code] ? SI.standards[s.code].labels.map(([label, n]) =>
          siLink(siUrl(g, 1, { std: label }), (SI.standards[s.code].labels.length > 1 ? esc(label) + ": " : "") + items(n))).join("") : "") + "</div>" +
        '<p class="dist-text">' + esc(text) + "</p>" +
        '<div class="dist-claims" aria-label="' + esc(claimList(a.claims)) + '">' + chips + "</div></li>";
    };

    const blocks = targets.map((t) => {
      const ti = info.targets[t];
      const list = rows.filter((r) => r.a.target === t);
      return '<section class="dist-target"><h3><span class="dist-letter">Target ' + esc(t) + "</span> " + esc(ti.title) + "</h3>" +
        '<p class="sba-tags dist-tags"><span class="' + (ti.supporting ? "" : "pri") + '">' + (ti.supporting ? "Supporting cluster" : "Priority cluster") + "</span>" +
        (ti.dok ? "<span>DOK " + esc(ti.dok) + "</span>" : "") +
        (si && si.targets[t] ? siLink(siUrl(g, 1, { target: t }), "Sample items · " + items(si.targets[t])) : "") + "</p>" +
        '<ul class="dist-list">' + list.map(stdRow).join("") + "</ul></section>";
    });
    const other = rows.filter((r) => !r.a.target);
    if (other.length) blocks.push('<section class="dist-target"><h3><span class="dist-letter">Claims 2–4</span> Not in a Claim 1 target</h3>' +
      '<p class="sba-note">OSPI lists these for Claims 2–4 only.</p><ul class="dist-list">' + other.map(stdRow).join("") + "</ul></section>");

    const gone = (info.notIn2026 || []).length
      ? '<p class="sba-note">OSPI’s document also lists ' + info.notIn2026.map(esc).join(", ") + ", which is not in the WA 2026 standards.</p>" : "";

    $("sbaView").innerHTML =
      '<h2 class="dist-h">' + esc(sbaGradeName(g)) + " · " + rows.length + " standards</h2>" +
      '<div class="claim-cards">' + claimCards + "</div>" +
      '<p class="sba-note dist-key">Each standard shows the claims it’s assessed in, highlighted 1–4. All standards are eligible for Claims 2–4; the ones listed make up most of the items for that claim. ' +
      "This shows where standards are assessed, not how much of the test each claim makes up.</p>" +
      blocks.join("") + gone +
      '<p class="sba-src">From OSPI’s <a href="' + esc(info.source) + '" target="_blank" rel="noopener">' + esc(sbaGradeName(g)) + " claim distribution ↗</a> " +
      '(<a href="' + esc(SBA.meta.pageUrl || "") + '" target="_blank" rel="noopener">all grades ↗</a>). DOK from the Smarter Balanced Content Specifications. ' +
      "The SBA is written to the 2011 standards, so each 2026 standard is matched through its 2011 code; standards new in 2026 aren’t listed.</p>";
  }

  // ---------- Other views ----------
  function renderPractices() {
    $("practices").innerHTML = DATA.smps.map((p) =>
      '<article class="smp"><h2>SMP ' + p.num + ". " + esc(p.title) + "</h2>" +
      p.text.split(/\n+/).map((para) => "<p>" + esc(para) + "</p>").join("") + "</article>").join("");
  }

  function renderGlossary() {
    const q = fold($("gq").value.trim());
    const items = DATA.glossary.filter((g) => !q || fold(g.term + " " + g.def).includes(q));
    $("glossary").innerHTML = items.length
      ? items.map((g) => "<div><dt>" + esc(g.term) + "</dt><dd>" + esc(g.def) + "</dd></div>").join("")
      : "<p>No terms match.</p>";
  }

  // ---------- Events ----------
  function bind() {
    let t;
    els.q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(render, 120); });
    els.q.addEventListener("keydown", (e) => { if (e.key === "Enter") { clearTimeout(t); render(); els.q.blur(); } });
    els.level.addEventListener("change", () => {
      const v = els.level.value;
      const p = v.startsWith("c:") ? pathOf(v.slice(2)) : "";
      if (p && p !== els.path.value) { setPath(p); els.level.value = v; }
      fillCats(); render();
    });
    els.path.addEventListener("change", () => { setPath(els.path.value); fillCats(); render(); });
    [els.domain, els.cat, els.onlyPriority, els.onlyNew, els.showOld, els.showCoh].forEach((el) => el.addEventListener("change", render));
    els.lang.addEventListener("change", () => { try { localStorage.setItem("lang", els.lang.value); } catch (e) {} render(); });
    $("clearAll").addEventListener("click", clearAll);
    $("filtersToggle").addEventListener("click", () => {
      const open = $("filters").classList.toggle("open");
      $("filtersToggle").setAttribute("aria-expanded", String(open));
    });

    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === "clear") return clearAll();
      if (act === "pickLevel") {
        const v = btn.dataset.level;
        const p = v.startsWith("c:") ? pathOf(v.slice(2)) : "";
        if (p && p !== els.path.value) setPath(p);
        els.level.value = v; fillCats(); render();
        els.summary.scrollIntoView({ block: "nearest" }); return;
      }
      if (act === "pathBoth") { setPath(""); fillCats(); render(); return; }
      if (act === "browseAll") { browseAll = true; render(); return; }
      if (act === "print") { openPrintOptions(); return; }
      if (act === "clearFilters") {
        els.level.value = ""; els.domain.value = ""; els.cat.value = "";
        els.onlyPriority.checked = els.onlyNew.checked = false;
        fillCats(); render(); return;
      }
      const item = current[+btn.dataset.i];
      if (!item) return;
      const s = item.s;
      if (act === "copy") {
        const v = s.versions[+btn.dataset.v];
        const label = s.versions.length > 1 ? coursesLabel(v.courses) : "";
        copyText(plainText(s.code, v.text, label));
      } else if (act === "copyOld") copyText(plainText(s.old.code, s.old.text, ""));
      else if (act === "sba") {
        const panel = $("sba-" + btn.dataset.i);
        const open = panel.hidden;
        panel.hidden = !open;
        btn.setAttribute("aria-expanded", String(open));
        if (open) sbaOpen.add(s.code); else sbaOpen.delete(s.code);
      }
    });

    // "/" focuses search (when not typing elsewhere)
    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) {
        e.preventDefault(); location.hash = location.hash.startsWith("#/?") ? location.hash : "#/"; els.q.focus();
      }
    });

    $("gq").addEventListener("input", renderGlossary);
    window.addEventListener("hashchange", () => {
      showView();
      if (view() === "standards") { readHash(); render(); }
      window.scrollTo(0, 0);
    });

    // Text size and theme
    const sizes = [0.9, 1, 1.15, 1.3, 1.5, 1.75];
    const getSize = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale")) || 1;
    const setSize = (dir) => {
      const cur = getSize();
      let i = sizes.findIndex((z) => Math.abs(z - cur) < 0.01);
      if (i < 0) i = 1;
      const z = sizes[Math.max(0, Math.min(sizes.length - 1, i + dir))];
      document.documentElement.style.setProperty("--text-scale", z);
      try { localStorage.setItem("textSize", z); } catch (e) {}
      toast("Text size " + Math.round(z * 100) + "%");
    };
    $("textSmaller").addEventListener("click", () => setSize(-1));
    $("textLarger").addEventListener("click", () => setSize(1));
    $("themeToggle").addEventListener("click", () => {
      const dark = document.documentElement.dataset.theme
        ? document.documentElement.dataset.theme === "dark"
        : matchMedia("(prefers-color-scheme: dark)").matches;
      const next = dark ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem("theme", next); } catch (e) {}
    });
  }

  function clearAll() {
    els.q.value = ""; els.level.value = ""; els.domain.value = ""; els.cat.value = "";
    els.onlyPriority.checked = els.onlyNew.checked = els.showOld.checked = els.showCoh.checked = false;
    browseAll = false;
    fillCats(); render(); els.q.focus();
  }

  // ---------- Install (PWA) ----------
  function setupInstall() {
    const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    let deferred = null;
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault(); deferred = e; $("installBtn").hidden = false;
    });
    $("installBtn").addEventListener("click", async () => {
      if (!deferred) return;
      deferred.prompt();
      await deferred.userChoice;
      deferred = null; $("installBtn").hidden = true;
    });
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    let dismissed = false;
    try { dismissed = localStorage.getItem("iosTipDismissed") === "1"; } catch (e) {}
    if (ios && !standalone && !dismissed) $("iosInstall").hidden = false;
    $("iosInstallClose").addEventListener("click", () => {
      $("iosInstall").hidden = true;
      try { localStorage.setItem("iosTipDismissed", "1"); } catch (e) {}
    });
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      // When an update takes over, reload once so the page runs the new code with the new data.
      const hadController = !!navigator.serviceWorker.controller;
      let reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || reloaded) return;
        reloaded = true;
        location.reload();
      });
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
  }

  // ---------- How to use (welcome) ----------
  function setupWelcome() {
    const dlg = $("welcome");
    if (!dlg || typeof dlg.showModal !== "function") return;
    const open = () => { $("welcomeHide").checked = true; dlg.showModal(); $("welcomeGo").focus(); };
    $("helpBtn").addEventListener("click", open);
    dlg.addEventListener("close", () => {
      try {
        if ($("welcomeHide").checked) localStorage.setItem("welcomeSeen", "1");
        else localStorage.removeItem("welcomeSeen");
      } catch (e) {}
    });
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    let seen = false;
    try { seen = localStorage.getItem("welcomeSeen") === "1"; } catch (e) {}
    if (!seen) open();
  }

  // ---------- Print ----------
  // The printout is its own document (#printDoc), built from the current results.
  // The app icon drawn in SVG, so nothing has to load once printing starts.
  const PRINT_LOGO = '<svg class="pd-logo" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="9" fill="#fff"/>' +
    '<g stroke="#1d4ed8" stroke-width="3" stroke-linecap="round"><path d="M8 12h8M12 8v8M24 12h8M9 25l6 6M15 25l-6 6M24 28h8"/></g>' +
    '<circle cx="28" cy="24" r="1.6" fill="#1d4ed8"/><circle cx="28" cy="32" r="1.6" fill="#1d4ed8"/></svg>';
  const PRINT_DEFAULTS = { layout: "cards", size: "normal", tags: true, sba: true, old: false };
  const DOMAIN_COLORS = { "Quantity": "#1d4ed8", "Relationships": "#6d28d9", "Data Analysis": "#0f766e", "Spatial Reasoning": "#be185d" };
  function printOpts() {
    try { return Object.assign({}, PRINT_DEFAULTS, JSON.parse(localStorage.getItem("printOpts") || "{}")); }
    catch (e) { return Object.assign({}, PRINT_DEFAULTS); }
  }
  function sbaText(s) {
    const a = SBA && SBA.standards[s.code];
    if (!a) return "";
    if (a.eligible) return "Eligible in Claims 2–4";
    return claimList(a.claims) + (a.target ? " · Target " + a.target : "") + (a.parts ? " (partly)" : "");
  }
  function printTitle(st) {
    const lv = st.level;
    if (!lv) return "K–12 Math Standards";
    if (lv === "HS") return "High School Math Standards";
    if (lv.startsWith("c:")) return (courseName[lv.slice(2)] || lv.slice(2)) + " Math Standards";
    return gradeLabel(lv) + " Math Standards";
  }
  function printGroups(list) {
    const items = list.map((it) => it.s).sort((a, b) => a.order - b.order);
    const order = DATA.meta.domains.concat([""]);
    return order.map((d) => {
      const inD = items.filter((s) => (s.domain || "") === d);
      const cats = [];
      inD.forEach((s) => {
        const label = s.cat ? catLabel(s) : "";
        let g = cats.find((c) => c.label === label);
        if (!g) cats.push((g = { label, items: [] }));
        g.items.push(s);
      });
      return { domain: d || "Other", color: DOMAIN_COLORS[d] || "#475569", count: inD.length, cats };
    }).filter((g) => g.count);
  }
  function printTextHTML(s, course) {
    const vs = versionsFor(s, course);
    if (vs.length === 1) return textHTML(vs[0].text, null);
    const shown = shownCourses(s.courses);
    return vs.map((v) => '<div class="pd-vlabel">' + esc(coursesLabel(v.courses.filter((c) => shown.includes(c)))) + "</div>" + textHTML(v.text, null)).join("");
  }
  // Only what the title and headings don't already say.
  function printTagText(s, st) {
    if (s.band === "K8") return DATA.meta.grades.includes(st.level) ? "" : gradeLabel(s.grade);
    return coursesLabel(shownCourses(s.courses));
  }
  function printTranslation(s, st) {
    if (!st.lang || !TR || !TR[s.code] || !TR[s.code][st.lang]) return "";
    return '<div class="pd-tr" lang="' + esc(st.lang) + '">' + textHTML(TR[s.code][st.lang], null) + "</div>";
  }
  function printItemHead(s, course, o) {
    const pl = priorityLabel(s, course);
    return '<span class="pd-code">' + esc(s.code) + "</span>" +
      (pl ? '<span class="pd-pri">★ ' + esc(pl) + "</span>" : "") +
      (s.isNew ? '<span class="pd-new">NEW</span>' : "") +
      (s.old && !s.removed ? '<span class="pd-formerly">formerly ' + esc(s.old.code) + "</span>" : "");
  }
  function printLeft(s, course) {
    const pl = priorityLabel(s, course);
    return '<div class="pd-code">' + esc(s.code) + "</div>" +
      (pl ? '<div class="pd-pri">★ ' + esc(pl) + "</div>" : "") +
      (s.isNew ? '<div><span class="pd-new">NEW</span></div>' : "") +
      (s.old && !s.removed ? '<div class="pd-formerly">formerly ' + esc(s.old.code) + "</div>" : "");
  }
  function buildPrintDoc() {
    const doc = $("printDoc");
    const st = lastCtx ? lastCtx.st : readState();
    const course = st.level.startsWith("c:") ? st.level.slice(2) : null;
    const o = printOpts();
    const list = current;
    const groups = printGroups(list);
    const title = printTitle(st);

    const sub = [];
    if (st.q) sub.push("Search: “" + st.q + "”");
    if (st.domain) sub.push(st.domain);
    if (st.cat) sub.push(els.cat.options[els.cat.selectedIndex].text);
    if (st.pri) sub.push("Priority only");
    if (st.nw) sub.push("New in 2026 only");
    if ((st.level === "HS" || !st.level) && els.path.value) sub.push(els.path.value === "trad" ? "Algebra 1, Geometry, Algebra 2 pathway" : "Integrated Math 1–3 pathway");
    sub.push(list.length + (list.length === 1 ? " standard" : " standards"));
    const date = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    sub.push(date);

    const legend = '<div class="pd-legend">' +
      '<span><span class="pd-star">★</span> Priority standard</span>' +
      '<span><span class="pd-new">NEW</span> New in 2026</span>' +
      groups.map((g) => '<span><span class="pd-dot" style="--dc:' + g.color + '"></span>' + esc(g.domain) + "</span>").join("") + "</div>";
    const head = '<header class="pd-head"><div class="pd-band">' + PRINT_LOGO +
      '<div><div class="pd-kicker">Washington State K–12 Learning Standards for Mathematics (2026)</div>' +
      "<h1>" + esc(title) + "</h1></div></div>" +
      '<p class="pd-sub">' + esc(sub.join(" · ")) + "</p>" + legend + "</header>";

    let body = "";
    const count = (n) => n + (n === 1 ? " standard" : " standards");
    const oldHTML = (s, label) => o.old && s.old && !s.removed ? '<div class="pd-old"><strong>' + label + ":</strong> " + textHTML(s.old.text, null) + "</div>" : "";
    const tagHTML = (s) => { const t = o.tags ? printTagText(s, st) : ""; return t ? '<div class="pd-tags">' + esc(t) + "</div>" : ""; };
    if (o.layout === "table") {
      const cols = 4 + (o.sba ? 1 : 0);
      body = '<table class="pd-table"><colgroup><col class="c-code"><col>' + (o.sba ? '<col class="c-sba">' : "") +
        '<col class="c-notes"><col class="c-done"></colgroup><thead><tr><th>Code</th><th>Standard</th>' +
        (o.sba ? "<th>SBA</th>" : "") + "<th>Unit / Notes</th><th>✓ Taught</th></tr></thead>" +
        groups.map((g) => '<tbody style="--dc:' + g.color + '"><tr class="pd-row-domain"><th colspan="' + cols + '">' + esc(g.domain) +
          " <span>· " + count(g.count) + "</span></th></tr>" +
          g.cats.map((c) => (c.label ? '<tr class="pd-row-cat"><th colspan="' + cols + '">' + esc(c.label) + "</th></tr>" : "") +
            c.items.map((s) => "<tr><td>" + printLeft(s, course) + "</td><td>" + tagHTML(s) + printTextHTML(s, course) + oldHTML(s, "2011") + "</td>" +
              (o.sba ? "<td>" + esc(sbaText(s).replace(", and ", ", ").replace(" and ", ", ")).replace(" · ", "<br>") + "</td>" : "") +
              '<td></td><td class="pd-done"><span class="pd-box"></span></td></tr>').join("")).join("") + "</tbody>").join("") + "</table>";
    } else {
      const compact = o.layout === "compact";
      const item = (s) => {
        const pri = priorityLabel(s, course) ? " pri" : "";
        const extra = oldHTML(s, "2011 wording") +
          (o.sba && sbaText(s) ? '<div class="pd-meta">SBA: ' + esc(sbaText(s)) + "</div>" : "") +
          printTranslation(s, st);
        return compact
          ? '<div class="pd-item' + pri + '"><div class="pd-item-head">' + printItemHead(s, course, o) + "</div>" + printTextHTML(s, course) + extra + "</div>"
          : '<div class="pd-row' + pri + '"><div class="pd-left">' + printLeft(s, course) + "</div>" +
            '<div class="pd-right">' + tagHTML(s) + printTextHTML(s, course) + extra + "</div></div>";
      };
      // Headings are kept on the same page as the first standard under them.
      body = groups.map((g) => {
        const h2 = "<h2>" + esc(g.domain) + " <span>· " + count(g.count) + "</span></h2>";
        const cats = g.cats.map((c, ci) => {
          const h3 = c.label ? '<h3 class="pd-cat">' + esc(c.label) + "</h3>" : "";
          const first = '<div class="pd-keep">' + (compact ? "" : (ci === 0 ? h2 : "")) + h3 + item(c.items[0]) + "</div>";
          return first + c.items.slice(1).map(item).join("");
        }).join("");
        return '<section class="pd-domain" style="--dc:' + g.color + '">' +
          (compact ? h2 + '<div class="pd-cols">' + cats + "</div>" : cats) + "</section>";
      }).join("");
    }

    const end = '<p class="pd-end">Source: Washington Office of Superintendent of Public Instruction (OSPI), Mathematics K–12 Learning Standards, licensed CC BY 4.0. ' +
      "Not an official OSPI document; check the official documents for authoritative wording. Printed " + esc(date) + " from " + esc(location.href.split("#")[0]) + "</p>";

    doc.className = "pd pd-" + o.layout + (o.size === "small" ? " pd-small" : "");
    doc.innerHTML = head + body + end;
    // Footer with the title and page numbers (Chrome and Edge).
    const css = (t) => '"' + t.replace(/["\\]/g, "\\$&") + '"';
    let pageStyle = $("pageStyle");
    if (!pageStyle) { pageStyle = document.createElement("style"); pageStyle.id = "pageStyle"; document.head.appendChild(pageStyle); }
    pageStyle.textContent = "@media print { @page { size: " + (o.layout === "table" ? "landscape" : "portrait") + "; margin: 1.3cm 1.3cm 1.6cm;" +
      " @bottom-left { content: " + css("WA Math Standards · " + title) + "; font: 8pt system-ui, sans-serif; color: #666; }" +
      ' @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt system-ui, sans-serif; color: #666; } } }';
    document.body.classList.add("printing");
  }
  function clearPrintDoc() {
    document.body.classList.remove("printing");
    const ps = $("pageStyle"); if (ps) ps.textContent = "";
  }
  function canPrintDoc() { return view() === "standards" && current && current.length && !$("results").querySelector(".start"); }
  window.addEventListener("beforeprint", () => { if (canPrintDoc()) buildPrintDoc(); else clearPrintDoc(); });
  window.addEventListener("afterprint", clearPrintDoc);

  function openPrintOptions() {
    const dlg = $("printDlg");
    const o = printOpts();
    const f = dlg.querySelector("form");
    f.pdLayout.value = o.layout; f.pdSize.value = o.size;
    f.pdTags.checked = o.tags; f.pdSba.checked = o.sba; f.pdOld.checked = o.old;
    const sync = () => { f.pdTags.closest("label").querySelector(".pd-hint").textContent = f.pdLayout.value === "compact" ? "(not in Compact list)" : ""; };
    f.onchange = sync; sync();
    if (typeof dlg.showModal !== "function") { window.print(); return; }
    dlg.returnValue = "";
    dlg.showModal();
  }
  function setupPrintDialog() {
    const dlg = $("printDlg");
    if (!dlg) return;
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => {
      if (dlg.returnValue !== "print") return;
      const f = dlg.querySelector("form");
      const o = { layout: f.pdLayout.value, size: f.pdSize.value, tags: f.pdTags.checked, sba: f.pdSba.checked, old: f.pdOld.checked };
      try { localStorage.setItem("printOpts", JSON.stringify(o)); } catch (e) {}
      setTimeout(() => window.print(), 50);
    });
  }

  // ---------- Frozen header ----------
  // Keep the sticky search area just under the top bar, and know how tall both are.
  function setupStickyHead() {
    const root = document.documentElement.style;
    const bar = document.querySelector(".topbar");
    const head = $("stickyHead");
    const measure = () => {
      root.setProperty("--topbar-h", bar.offsetHeight + "px");
      root.setProperty("--head-h", head.offsetHeight + "px");
    };
    measure();
    if ("ResizeObserver" in window) { const ro = new ResizeObserver(measure); ro.observe(bar); ro.observe(head); }
    else window.addEventListener("resize", measure);
    const onScroll = () => head.classList.toggle("stuck", head.getBoundingClientRect().top <= bar.offsetHeight + 1 && window.scrollY > 0);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
  }

  // ---------- Start ----------
  async function init() {
    bind();
    setupStickyHead();
    setupPrintDialog();
    setupInstall();
    setupWelcome();
    showView();
    try {
      DATA = await fetch("data/standards.json").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
    } catch (e) {
      els.loading.textContent = "Couldn’t load the standards. Check your connection and reload.";
      return;
    }
    els.loading.remove();
    prepare();
    buildFilters();
    readHash();
    renderPractices();
    renderGlossary();
    $("sourceVersion").textContent = "(" + DATA.meta.version + ")";
    $("licenseText").textContent = DATA.meta.license;
    render();
    fetch("data/coherence.json").then((r) => r.json()).then((d) => { COH = d; render(); }).catch(() => {});
    fetch("data/sampleitems.json").then((r) => r.json()).then((d) => { SI = d; render(); if (view() === "sba") renderSbaView(); }).catch(() => {});
    fetch("data/sba.json").then((r) => r.json()).then((d) => { SBA = d; render(); if (view() === "sba") renderSbaView(); })
      .catch(() => { $("sbaView").innerHTML = '<p class="summary">Couldn’t load the claim distribution. Check your connection and reload.</p>'; });
  }

  init();
})();
