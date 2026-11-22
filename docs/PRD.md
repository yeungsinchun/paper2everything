# paper2everything: Product Requirements Document

Status: consolidated from the six PRD parts (PRs #71 to #76), verified against `main`. Items not built yet are marked **(planned)**. The [vision](../VISION.md) sets product direction. Where a requirement and the code disagree, the requirement is the target and the code is the gap to close; gaps are listed in section 12.

Reader: designers, maintainers and agents. This document is self-contained. Deeper design analysis is in [ARCHITECTURE.md](ARCHITECTURE.md); the repo map and commands are in the root [README](../README.md).

## 1. Product summary

paper2everything turns Hong Kong secondary-school source material (HKDSE Physics past papers, question-bank DOCX files and textbook chapters) into study artifacts that students and teachers use directly. It is one monorepo with three subproject directories. The `paper2mock/` directory remains for possible future work, but its F.1 maths content was removed pending a decision about HKDSE Physics relevance. The only data dependency connects `paper2notes` to `paper2db`.

| Subproject | What it is | Audience-facing output |
|---|---|---|
| `paper2notes/` | Visual, interactive HKDSE Physics notes (Books 1–5 core, Books 6–9 electives), static HTML with three.js diagrams, KaTeX maths and self-check questions | Public site on Cloud Run: landing `/`, book indexes, chapter notes, DSE question decks, question-bank UI at `/qb` |
| `paper2db/` | Pipeline that splits HKDSE Paper 1A (MC) and 1B (LQ) PDFs into per-question crops, classifies each to a syllabus section, pairs answers and candidate-performance notes, and ingests the QB DOCX banks | Per-section MC and LQ banks, section PDFs, whole-paper reconstructions, QB item data |
| `paper2mock/` | Reserved for possible future work; F.1 maths content was removed pending a HKDSE Physics decision | None |

Live site: https://paper2notes-152505675251.asia-east2.run.app/

## 2. Goals and non-goals

### Goals

1. **Topic-addressable past-paper practice.** A student revising one syllabus section reaches every relevant DSE question from any year without hunting through whole papers.
2. **Visual, self-checking physics notes.** Motion, fields and decay are shown as interactive or animated diagrams, with checks that give immediate feedback.
3. **Notes tied to exam reality.** Each chapter links the concept to the real DSE and question-bank items that test it. Measurable form: every in-scope question should be solvable from what the notes teach (section 7.4).
4. **Reproducible, auditable pipeline.** Generated artifacts rebuild from tracked source PDFs, hand-tuned overrides and recorded classification decisions.
5. **Static, cheap, dependency-light delivery.** No runtime build and no backend for the student site. `paper2notes/scripts/build-books.mjs` compiles book pages to static HTML ahead of time, so the site runs locally with `python3 -m http.server` and in production behind nginx on Cloud Run.

### Non-goals

- Not a general-purpose learning management system.
- Not a replacement for the HKEAA or the textbook publisher. The pipeline derives crops from published papers; the user is responsible for appropriate use of the source material.
- Not a generic PDF-to-anything converter. The pipeline is tuned to HKDSE Physics layouts.
- No native app, no CDN-hosted dependency, no per-chapter visual themes.

## 3. Users and use cases

### 3.1 Users

| User | Situation | Needs |
|---|---|---|
| HKDSE Physics student (S4 to S6) | Learns a chapter, then drills exam questions. Mostly on a phone (390px) between other things, and on a laptop (1280px) at a desk | Visual explanations, self-checks, all past DSE questions for the topic, marking-scheme answers |
| Physics teacher or tutor | Prepares lessons, worksheets, homework | Topic-filtered banks, printable section PDFs, diagrams to project |
| Content maintainer (internal) | Ingests new papers, QB DOCX or chapters | One pipeline command, review gates for uncertain steps, overrides that survive rebuilds |
| Contributor or agent (internal) | Changes notes UI, visuals or pipeline | CI that validates structure, links and the deployed-commit footer; screenshot-evidence rules for UI PRs |

### 3.2 Value

- **Students:** explanation, interactive diagram and real exam questions for a topic in one place, with no sign-up.
- **Teachers:** topic-indexed banks across years plus printable PDFs, replacing cut-and-paste from scanned papers.
- **Maintainers:** the costly, nondeterministic LLM classification step is tracked (`metadata/*/llm_classifications.json`) and replayable; hand fixes live in tracked override files; every crop is regenerable from `paper/`.

Versus a plain past-paper archive: questions are cut per item, labelled by section and linked from the notes that teach the concept. Versus a plain notes site: diagrams are interactive and chapters end in exam-style practice.

### 3.3 Use cases

| ID | Actor and trigger | Flow | Outcome |
|---|---|---|---|
| UC-1 Learn a chapter visually | Student studying, for example, Book 5 ch. 25 | Open `/book5/`, pick a chapter, step through sections, use the diagrams and inline checks | Understands the concept and sees at once whether answers are right |
| UC-2 Practise DSE questions on one topic | Student who finished a chapter | Open the chapter's DSE deck (for example Book 5 25.1) or `/qb`, filter by topic, work MC and LQ items on real crops, compare with answers | Topic-targeted practice across years |
| UC-3 Build a revision set | Teacher preparing homework | Take the section PDF (`combined.pdf`) from the pipeline, or pick items in `/qb` | Printable single-topic worksheet |
| UC-4 Use a diagram in teaching | Teacher, for example on projectile motion | Open the Book 2 chapter and project the interactive diagram | Manipulable visual instead of a static figure |
| UC-5 Ingest a new exam year | Maintainer, new HKDSE paper released | Add PDFs under `paper/{mc,lq,ans}/`, run `./paper2db/pipeline --years <year>`, resolve review gates, commit tracked inputs | Year appears in every section bank and can be published in `notes/dse/` |
| UC-6 Add or revise a chapter | Contributor or agent | Stage intake under `notes/_source/<book-ch>/`, build with the visual-html-notes conventions, run `ci-check.mjs`, open a UI PR with screenshots at both sizes | Chapter ships on the next deploy |
| UC-7 Publish | Maintainer, after merge to `main` | Deploy to Cloud Run, which injects `deploy-commit-footer` in every HTML page | Live site shows its source commit |

### 3.4 Current scope

- Notes: Books 1–9 publish 195 book routes; per-book page coverage is in `paper2notes/layout/README.md`.
- DSE banks: 27 syllabus sections, MC and LQ; tracked published snapshot ships in the image; see [the publication contract](ARCHITECTURE.md#2-dse-crops-paper2db--paper2notes-published-snapshot--local-sync).
- QB: 46 banks, 169 DOCX, 3,847 items (1,881 in scope), surfaced in `/qb` with topic filters and real crops.
- The F.1 maths content formerly in `paper2mock/` was removed pending a decision about its place in an HKDSE Physics project.

## 4. Content model (paper2notes)

paper2notes turns source material into static HTML that prioritises visual diagrams, keeps prose minimal and includes concept checks. It is a read-only consumer of `paper2db`. `paper2notes/scripts/build-books.mjs` compiles the shared book layout into the published book pages. Preview still opens those generated pages directly.

### 4.1 Hierarchy

```
layout/book.html, layout/components/  editable arrangement and shared document components
layout/books.json                     book identities: label and icon
layout/pages/book<N>/**/*.html        one source file per route: title, page type, head/content/scripts/trailing slots
notes/index.html                      landing: Books 1–9 with inline SVG icons, no redirect
notes/book<N>/index.html              book map: chapter cards and coverage
notes/book<N>/ch<NN>-<slug>/          one chapter
    index.html                        chapter map (Book 2: the whole chapter)
    <sec>.html                        one page per syllabus subsection (Book 4 and 5, e.g. 25-1.html)
    summary.html                      chapter summary (Book 4 and 5)
    css/notes.css, js/                chapter overrides (that chapter's figures only)
notes/book<N>/css/book.css            thin book sheet: --tone / --tone-soft and book-only rules
notes/book<N>/js/                     quiz-data.js (DSE keys) and the book's own scene scripts
notes/css/notes.css                   shared sheet for every book except Books 6 and 9 (tokens, layout, blocks, checks, decks)
notes/js/                             shared checks.js, math.js, scene-kit.js, path-picker.js (plus generated path-manifest.json)
notes/vendor/{katex,three}/           shared vendored KaTeX and three.js
notes/qb/                             question-bank UI (index.html, crops/, data/)
notes/dse/{mc,lq}/<section>/          published DSE snapshot (tracked, from paper2db)
notes/_source/<book-ch>/              intake; never shown to students, not shipped in the image
```

| Book | Topic | Chapters | Shape |
|---|---|---|---|
| 2 | Force and motion | 10 | One long page per chapter with a collapsible Learning objectives block (`details.lo-block`) |
| 4 | Electricity and Magnetism (§§20 to 24) | 8 | Map, per-subsection pages (`20-1.html`...), `summary.html` |
| 5 | Radioactivity and Nuclear Energy (§§25 to 27) | 3 | Same as Book 4 |

Books 1, 3 and 6–9 already use the Book 4 and 5 shape (map, per-subsection pages, summary). Section 6.8 sets that shape as the target for every book. Book 4 and 5 deliberately omit the syllabus-map block; prior knowledge assumed is force and motion only.

### 4.2 Intake

Each chapter is produced from `notes/_source/<book-ch>/` holding `ocr.md`, `outline.md`, `problems.md`, `images/` and `INDEX.md`, following textbook order. The sources (textbooks, syllabus PDFs, classified DSE banks, QB DOCX) are local and gitignored.

### 4.3 Subsection page anatomy (Book 4 and 5)

1. `header.topbar`: brand (`Book N · Ch.M` and section title) and nav (Map, each subsection, Summary); exactly one `aria-current="page"`.
2. `main`: "Export notes as PDF" button, `.kicker` (section number), `h1`, `.lede`.
3. A sequence of `section.idea` blocks headed `A`, `B`, ... (`.sec-num`), each leading with a visual `figure.fig`, then minimal prose.
4. Concept checks (`js/checks.js`).
5. End-of-section DSE decks: separate MC and LQ quizzes, one item at a time, plus "This section" and "Whole chapter" PDF links. DSE items are not shown as year chips on bullets and not dumped on `summary.html`.
6. `deploy-commit-footer` (injected at deploy, checked by `ci-check.mjs` when run by hand).

### 4.4 Prose building blocks

| Block | Markup | Use |
|---|---|---|
| Definition | `div.def > span.tag "Definition" + p` | Precise term or law, one per idea |
| Tip | `div.tip` | Exam hint or common mistake |
| Worked example | `.worked` | Short numeric example |
| Equation | `.eq` (KaTeX) | Display formulae; `\(...\)` and `\[...\]`, vendored per book, no CDN |
| Table | `table.notes` | Comparisons, for example radiation types |

### 4.5 Student-facing content rules

- Teaching prose omits intake, OCR, item IDs, "book cut" and textbook-order ledes. The public catalogue at `/qb/` shows item IDs and lets readers copy them. Provenance lives in `_source/` or HTML comments (author scratch text was removed in review passes #31 to #35; do not reintroduce it).
- Every figure has a caption, an `aria-label` on its canvas, and an adjacent check.
- Generated or local content (`notes/**/_local/`) never enters git.

## 5. Product stance

- **Quick digest first.** A student opens a page to recall one idea, not read a chapter. Every subsection must be skimmable top to bottom in one pass: the picture or table says it, the prose only labels it.
- **Visual first, prose last.** Order of preference for an idea: interactive or static figure, then table, then definition block, then short prose.
- **Phone and laptop are both first-class.** Neither is a degraded view.
- **No runtime build, no network dependency.** Book pages compile ahead of time into plain HTML; the browser loads vendored KaTeX and local three.js, with no runtime fetch that can leave a blank figure.

## 6. UI requirements

### 6.1 Viewports and layout

Review UI changes at **1280x800 (desktop)** and **390x844 (mobile)**. There is no tablet acceptance target; anything in between must not break. Wide content scrolls inside its own container, not at page level.

### 6.2 Shared design rules

The [design system](../paper2notes/design-system/readme.md) owns shared design rules, tokens and component patterns. The [shared assets](../paper2notes/README.md#shared-assets), including `paper2notes/notes/css/notes.css`, implement the design. Read the shipped CSS to understand current behavior, not to settle a design rule.

### 6.3 Figures and navigation

- Frame the apparatus so it fills the canvas without clipping.
- Give each `data-hud` key a position. Labels stay with their objects during motion and do not overlap.
- Generate each chapter navigation from one list, without duplicate entries. Only the current item gets `aria-current="page"`.

### 6.4 Text flow

- Keep quantities with their units and headings with their first block. Use separate blocks or list items instead of `<br>` in prose.
- Define every symbol next to its formula. If a long equation needs scrolling on a phone, split it into derivation lines.
- Keep tables readable at narrow widths by scrolling the table, not the page.
- Meet WCAG AA contrast for text and labels. Never rely on colour alone to convey meaning.

### 6.5 Interactivity

A teaching or assessment control helps students reason about a concept. Navigation and other controls that do not teach or assess a concept are not subject to that test.

**Stage (three.js and canvas)**

- Moving physics animates on entering the viewport and pauses off screen. Respect reduced motion in CSS and three.js, using a settled frame for scenes. Provide a readable static figure when WebGL is unavailable.
- Use a fixed camera unless depth matters to the concept. Keep fixed-camera canvases from trapping vertical scroll.
- Offer Replay for finite clips, not continuous motion.
- Give controls visible labels and keyboard operation. When a control changes a physical quantity, show its value.
- Give each figure a text alternative and a caption stating the takeaway. Do not rely on colour alone.

**Concept checks (`.check`)**

- Show one item at a time after the idea it tests. Each distractor reflects a real mix-up from the notes. Offer the answer on demand with a short reason for each distractor.
- Give immediate feedback in text without moving the surrounding content. Preserve the current answer on re-render and keep options keyboard-operable.

**DSE MC and LQ quizzes**

- Show one item at a time with Prev/Next and progress. Keep navigation within reach on phones.
- Keep the question and options legible without horizontal page scroll. Let students open the scan at full size.
- Reveal the answer and marking scheme on demand, with the student's choice and the correct one visible.
- Show the paper ID without truncating it. Link each deck from the idea it tests.

**Navigation and orientation**

- Every chapter page has prev/next subsection links, a way back to the book index, and a stable heading anchor per idea.
- Landing `/` lists the books directly without redirecting.
- The page works without `localStorage`, even if it uses local storage for the last page or quiz choices.

**`/qb` bank UI**

- Let readers filter by book, section and topic. Show active filters and result count, and let readers clear all filters in one action.
- Show readable crops, item IDs and topic tags. Let readers open crops at full size, search by item ID and copy their selection.
- Limit the initial render for large banks with paging or lazy loading.

### 6.6 Print and PDF

"Export notes as PDF" prints a one-to-two page revision sheet per subsection. Hide navigation, page tools, DSE sections and Replay. Keep each idea together and render moving figures in settled frames. Quiz decks link their own PDFs.

### 6.7 Usability lessons

The Book 2 fixes (#44 to #53) addressed off-centre apparatus, labels stacked in canvas corners and duplicate chapter highlights. Checks at both review sizes catch problems that a desktop-only review misses.

### 6.8 Quick-digest requirements

Each subsection starts with a summary of what students need to remember. Give each idea a stable anchor and make the current idea identifiable while scrolling.

Each chapter ends with or links to definitions and a formula sheet. Keep derivations, worked examples and mark schemes available on demand.

### 6.9 Acceptance checklist (per UI change)

Review the top of the page and the affected section at **1280x800** and **390x844**:

- [ ] Follow the linked design system for layout, typography, colour and component states.
- [ ] No horizontal page scroll at 390. Wide content scrolls only inside its own container.
- [ ] Figures and labels remain readable. Labels stay on their objects without overlap or clipping.
- [ ] Moving scenes animate, and finite clips can replay. Controls are labelled, reachable and keyboard-operable.
- [ ] Reduced motion and no-WebGL render a readable static state.
- [ ] The top bar highlights exactly the current chapter. Prev/next links work.
- [ ] Before/after screenshots at both sizes in the PR body; video for motion changes, both sizes unless provably invisible at one.
- [ ] `node paper2notes/scripts/checks/ci-check.mjs` passes, including `deploy-commit-footer` and anchor ids.

## 7. Data products

### 7.1 Classified DSE crops (`paper2db`)

Source PDFs live in `paper/{mc,lq,ans,performance}/`.

- **MC (Paper 1A):** `mc-anchors` (blue dots, human review of `intermediate/mc/<year>/anchor.pdf`), `mc-split` (per-question `qN.png`), `keys` (answer letters and correct-% into `tests/sections/mc/answer_keys.json`: OCR of ans PDFs, patched by `scripts/answer_key_overrides.json`, plus 3/3 unanimous or board-adjudicated keys from `metadata/derived_keys.json` for years with no ans PDF), `classify-mc`.
- **LQ (Paper 1B):** `lq-pages`, `lq-crops` (whole exam-page stack per question, `page_from` to `page_to` from `starts.json`; no within-page crop; trailing data and formula sheets excluded), `lq-answers` (marking-scheme crops, whole marking-scheme pages per question from per-year `tests/reconstructed/lq/<year>/ans_starts.json`), `lq-performance` (candidate-performance notes from `paper/performance/*.md`), `classify-lq`.
- **Both:** `section-pdfs` (per-section A4 `combined.pdf`, plus LQ `answers.pdf` and `performance.pdf`), then `dse-items` (join crops, classifications, MC keys, LQ candidate performance and answer pointers into `paper2db.dse-item.v1` records under `tests/sections/items/`), then `lavish` (quality audit and review HTML).

**Classification.** 27 syllabus sections across Books 1 to 5 (Heat and Gases, Force and Motion, Wave Motion, Ray Optics, Electricity and Magnetism, Radioactivity and Nuclear Energy). Each paper type has an LLM backend (`classify_*_llm.py`, needs `LLM_API_KEY`, `OPENAI_API_KEY` or `TOGETHER_API_KEY`, optional `LLM_BASE_URL`, `LLM_MODEL`) and a keyword fallback (`classify_mc_sections.py`, `classify_lq_keywords.py`). An LQ can belong to several sections; `apply_book5_listings()` lists every Book 5 section a radioactivity LQ tests, and section PDFs include non-primary listings. Decisions are tracked because they are paid and nondeterministic: `metadata/mc/llm_classifications.json` (573 MC items across 2012 to 2026 plus `pp` and `sap`) and `metadata/lq/llm_classifications.json`. `classify-mc` and `classify-lq` replay those decisions by default and call the LLM only for years missing from the metadata; a precomputed JSON can still be applied explicitly with `--from-json`.

**Hand-tuned tracked inputs:** `scripts/overrides_*.json` (MC anchor overrides for 2012, 2015, 2016, 2018, 2019, 2020 and the sample paper `sap`), `scripts/answer_key_overrides.json`, `tests/reconstructed/lq/<year>/ans_starts.json` (per-year hand-verified marking-scheme page map used when OCR orientation or label detection fails), `tests/reconstructed/lq/<year>/starts.json`. Quality bar: at most 5% of questions need manual tuning; `scripts/quality_audit.py --strict` writes `tests/sections/quality_audit.json` counting missing crops, missing classified copies, uncertain flags, tiny crops, incomplete years and override-tuned questions.

**Output.** `section-pdfs` writes `paper2db/tests/sections/{mc,lq}/<NN_Book>/<NN_Section>/` with PNG crops (`YYYY_qN.png` for MC; `YYYY-qN.png` and `YYYY-qN-ans.png` for LQ) and `combined.pdf`, plus CSVs, `answer_keys.json`, `quality_audit.json`. Everything is reproducible from `paper/` with `./pipeline --force --yes`.

### 7.2 Question bank (QB)

169 DOCX files, 46 banks, 3,847 items, of which 1,881 are in scope (Books 2, 4, 5: `QB_201` to `QB_210`, `QB_401` to `QB_408`, `QB_501` to `QB_503`, 21 banks). `metadata/qb/banks.json` is the source of truth for counts.

Four stages (pipeline stages 13 to 16) run when a DOCX tree exists (`$P2DB_QB_ROOT`, else `paper2db/qb/`): `qb-pdf` (LibreOffice, via `qb_manifest.py verify` and `qb_convert.py`), `qb-ocr` (`pdftoppm` and Tesseract), `qb-items` (`qb_items.py` to `qb-pdf/items/<bank>.json` and `crops/`), `qb-audit` (`qb_quality.py` to `qb-pdf/quality.json` and `.lavish/qb-review/index.html`). Run only this track with `./pipeline --only qb-pdf,qb-ocr,qb-items,qb-audit`; `--years` does not apply. Requires `soffice`, `pdftoppm`, `tesseract`.

Tracked inputs: `metadata/qb/banks.json` (census, validated by `scripts/qb_banks.py`) and `metadata/qb/source-manifest.json` (sha256 per DOCX, checked before conversion). DOCX, PDFs, OCR text, crops and review board are never committed.

**Item contract** (`schemas/qb-item.v2.json`, `paper2db.qb-item.v2`; v1 is legacy):

- identity: `id` (for example `PHY15011101`), `bank`, `book`, `chapter`, `seq`;
- classification: `type` (`mc | sq | lq | rq`), `level` (`easy | avg | dif`), `part` (`core | ext`), `marks`, `scope` (`in-scope | out-of-scope`);
- content: `stem` (`text` with Symbol glyphs mapped to Unicode and `[eq:N]` / `[fig:N]` placeholders, `ocr`, `equations`, `has_figure`, `equation_only`), `options` (A to D), `subparts`;
- `answer`: `status` (`present | from-pdf | missing | derived`), `key`, `worked`, `marking[]`, `source`;
- `images.stem[]` and `images.answer[]`;
- provenance: `sources[]` and `source_manifest`;
- `warnings[]` from a closed set: `variant_conflict`, `untagged_source`, `key_missing`, `crop_multi_page`, `zh_gloss`, `from_pdf_key`, `equation_heavy`.

Variants of one item code merge. Answer precedence: `_ans`/`_answer`/`_yes_ans` DOCX, then plain `_e` DOCX with answer blocks, then PDF text layer (`QB_202` MC), then missing.

**Quality gate** (`qb-audit` fails unless all hold): every real DOCX has a PDF (169); 3,847 unique items and 1,881 in scope, matching per-bank counts; every item has a stem crop; per-bank `answer.status == present` counts match the expected key-status table; LibreOffice versus Quartz PDF render check (page count within ±1, every Symbol-font glyph present in the PDF text layer with no Symbol private-use code points left). A local review board samples 5% of crops per bank.

### 7.3 Staging for the web UI

`paper2db/qb-web-ui-staging/` is the tracked, UI-ready snapshot. Only crops and metadata are committed; `.docx` and full PDFs never are (`.gitignore` excludes `*.pdf`).

| Snapshot | Contents | Counts |
|---|---|---|
| `qb/` | `items/<bank>.json`, `items/index.json`, palette-optimised `crops/*.png`, `manifest.json` (per-bank counts and sizes, warnings, tool versions, missing crops) | 3,847 items, 46 banks (generated 2026-09-29) |
| `dse-mc/` (`stage_dse_mc.py`) | `crops/<year>/qNN.png` and `.webp`, `index.json` (year, question, sections, reason, answer option and %, image paths, warnings), `sections.json`, `stats.json`, `manifest.json` | 537 items, 2012 to 2026 plus `pp` (36 for 2012, 2013 and `pp`, 33 otherwise); the classification file covers 573, and only `sap` is not staged |
| `dse-lq/` (`stage_lq_qb_web_ui.py`) | whole-page question PNGs `YYYY-qN.png`, answer crops `YYYY-qN-ans.png`, per-section copies, `candidate_performance.json`, `manifest.json`, `index.json`, `raw/` | 170 questions; 144 with answer crops (26 missing); 144 with performance notes (26 missing) |
| `book2-db/` (`build_book2_db.py`) | `book2.json` (every in-scope problem, one record each, MC vs LQ and by topic), `summary.json` (counts per topic, kind and source), `audit.json` (every integrity check with its failing ids) | 1,068 records: DSE 150 MC + 45 LQ, QB 502 MC + 371 written (`sq` 203, `rq` 13, `lq` 155) |

Missing data is flagged per item (`warnings`, `missing_flags`), never silently dropped. MC warnings: `missing_answer`, `missing_percentage`, `uncertain_classification`, `missing_crop`. Missing performance notes are expected for 2026, `pp`, and any question whose performance markdown has no Section B note.

For the published DSE snapshot and its availability guard, see [the publication contract](ARCHITECTURE.md#2-dse-crops-paper2db--paper2notes-published-snapshot--local-sync).

### 7.4 Answerability harness (`paper2notes/scripts/audit/`)

Question: for each in-scope QB item — and for each in-page DSE deck question, which is audited as an item rather than read as notes — can a student who has read **only** the relevant notes pages, plus a fixed allowlist of Force-and-Motion and maths prior knowledge, reach the marked answer? Output is a per-item verdict, a per-section coverage figure and a list of missing concepts to write into the notes; non-passing results carry `pointer_candidates` (DOM-id anchors where the notes could teach them).

The harness is local-only. Needs Node.js, the `pi` LLM CLI (`PI_BIN` overrides), Google Chrome for figure capture, the chapter pages and `paper2db/qb-pdf/items/<bank>.json`. Banks and book layouts are listed in `scripts/audit/books.json`. Outputs go to gitignored `.audit/` (override the root with `P2E_AUDIT_ROOT`); they contain QB stems and crops and must never be committed or pasted into `notes/` or a PR. Item ids are safe to cite.

Stages:

1. **Bundle** (`bundle.mjs`, `bank-pages.mjs`): extract student-visible content (every idea block, every figure with three frames for animated ones) into `notes.md` plus `fig-*.png` at DPR 2, with anchors such as `[§25-1.B #knockout]`, taken only from real page DOM ids and page-qualified (`[§book2/ch02.A #quiz]`, `[§25-1.lo #lo-heading]`; a figure without a DOM id gets no anchor). The `section-dse` decks are stripped: they are audited as items instead. A bank's "B" bundle is cumulative: all earlier chapters of the same book plus its own.
2. **Map** (`map.mjs`): one call per item maps it to a section id with `confidence` and `secondary` sections, without solving; banks map in parallel under one shared concurrency pool. Confidence below 0.6 falls back to all sections of the chapter. DSE deck items need no model call: the deck page is their section. `--items id,id` and `--page 25-1` restrict which items are (re)mapped; previously mapped items of the bank are kept in the mapping file.
3. **Solve** (`solve.mjs`): a stateless, tool-less process sees only the bundle, the PRIOR allowlist (`P-FM-01` to `18`, `P-MA-01` to `06`, `P-GIVEN`) and the stem image, never the answer. Each step cites exactly one source (`given`, `math:`, `prior:`, or `notes:<anchor>` with a verbatim quote of 25 words or fewer). Missing facts go in `missing[]`; `self_verdict` is `solved | partial | blocked`. Logarithms and exponentials are deliberately not in PRIOR, so Book 5 must teach them.
4. **Judge** (`judge.mjs`): a deterministic quote check (token coverage at least 0.9, prior ids exist); an LLM judge that sees the key and marking scheme and returns per-step `supported | unsupported | prior-leak`, per-point `earned | lost-knowledge | lost-reasoning | lost-arithmetic`, and `cause` in `ok | knowledge-gap | reasoning-error | item-defect | key-defect`; and a leakage check (8-gram and number-tuple overlap between stem and notes).
5. **Orchestrate** (`run.mjs`): two tiers per item, **S** (mapped section plus `summary.html`) and **B** (cumulative bank bundle), K samples per tier (default 3). A tier passes when at least `ceil(2K/3)` samples have `cause == ok`, a passing quote check, all steps supported, and a correct MC answer or all marking points earned. `--dse-section 25.1|all` loads the section's deck questions as `DSE_<section>` items (MC items get marks 1; LQ items carry no marks); an item whose deck image cannot be resolved is skipped with `missing_evidence` and counted as must-fix by coverage.
6. **Report** (`report.mjs`): `.audit/coverage.json` and a local coverage board `.audit/lavish/qb-audit/index.html`.

CLI: `node paper2notes/scripts/audit/audit.mjs <run|map|bundle|report|verify>`; `run` takes `[--bank QB_501 | --all | --dse-section 25.1|all] [--fixture <file>] [--items id,id] [--page 25-1] [--concurrency 8] [--k 3] [--regress]`, then `report` (`--coverage-only` skips the board). `--all` covers the 21 in-scope banks; `--items` and `--page` narrow which items are solved after mapping (the mapping file keeps the full inventory). `verify` checks the local artefacts for consistency: result verdicts and sections, mappings against the bank's pages, `pointer_candidates` whose anchors are real DOM ids, and bundles free of DSE decks and of anchors that are not DOM ids. The committed `fixtures/QB_501.json` is a small fixture, not a substitute for the real bank.

| Verdict | Condition |
|---|---|
| `pass` | tier S passes, no leakage |
| `pass-leaked` | tier S passes but stem and notes overlap heavily |
| `cross-ref` | only cumulative tier B passes: the knowledge exists but not in the mapped section |
| `gap` | a sample reports `knowledge-gap`; missing concepts are collected |
| `reasoning` | fails without a knowledge gap |
| `defect` | any tier-S sample judged `item-defect` or `key-defect` |
| `error` | execution failure in a tier; never cached |

**Completeness rule.** A bank or section is complete when every inventory item has a result and a `part`, at least 95% of `core` items are `pass`, `pass-leaked` or `cross-ref`, and there is no must-fix failure: any missing-evidence item, any failing item worth 4 or more marks that maps to a known section, any failed DSE long-question item (DSE LQ items carry no marks), or any missing concept cited by two or more failing core items. Overall completeness requires every bank complete.

**Reproducibility.** Results cache under `.audit/cache/` keyed on item, image and bundle sha, mapping, prompt sha, code sha, model, `pi` version and K; reused only if the key matches and the result is not `error`; `--regress` recomputes. The model is pinned in code (`meta/muse-spark-1.2-contributor`; solver thinking high, judge thinking max).

### 7.5 Interfaces

| Producer | Consumer | Contract |
|---|---|---|
| `paper2db` QB stages | harness, `/qb` UI | `paper2db.qb-item.v2`; `qb-pdf/items/<bank>.json`, `qb-web-ui-staging/qb/items/` |
| `paper2db` MC and LQ stages | `/qb` UI, notes DSE decks | `qb-web-ui-staging/dse-{mc,lq}/index.json`, `sections.json`; `paper2notes/notes/dse/` snapshot |
| notes HTML | harness | real DOM-id anchors read by `bundle.mjs`; `section-dse` decks stripped from bundles and parsed as items (`dse.mjs`); page layout per `books.json` — `notes/book2/chNN*/index.html` (chapter-index) or `notes/book*/chNN*/<n>-<n>.html` and `summary.html` — read by `bank-pages.mjs` |
| harness | maintainers | `.audit/coverage.json`, verdict per item id, missing concepts with LO ids |

## 8. Pipeline

Entry point `./paper2db/pipeline` (`--list-stages` prints all). Setup: Python venv, `pip install -r paper2db/requirements.txt`, `tesseract` on `PATH`.

Stages in order: past paper `mc-anchors`, `mc-split`, `lq-pages`, `lq-crops`, `lq-answers`, `keys`, `classify-mc`, `lq-performance`, `classify-lq`, `section-pdfs`, `dse-items`, `lavish` (12 stages); QB `qb-pdf`, `qb-ocr`, `qb-items`, `qb-audit` (4 stages, run when a QB DOCX tree exists).

| Flag | Effect |
|---|---|
| `--years 2025` | One past-paper year |
| `--from <stage>` | Resume mid-pipeline |
| `--only a,b` | Run only the named stages |
| `--force` | Rebuild even when outputs exist |
| `--yes` | Print review-gate paths without waiting for Enter |
| `--list-stages` | List stages and exit |

Review gates (MC anchors, optional LQ crops, uncertain classifications) pause for a human unless `--yes`.

**DSE wiring.** `paper2notes` is a read-only consumer of `paper2db`.

- Production: the tracked snapshot `paper2notes/notes/dse/{mc,lq}/<NN>/` is staged to `_local/dse/` (and each `book*/_local/dse/`) by the `Dockerfile`. HTML decks render in production without running the pipeline.
- Local preview: `./paper2db/pipeline --force --yes`, then `./paper2notes/scripts/build/sync-dse.sh`, then `python3 -m http.server --directory paper2notes/notes`. Pages reference `../_local/dse/...`.

**Automated tests.** The Python test modules and browser test scripts were removed. The `paper2db/tests/fixtures/` and `paper2db/tests/reconstructed/` directories remain pipeline data.

## 9. Repository structure and tracked versus generated

One repository, with paper2notes and paper2db mutually dependent (paper2notes reads paper2db DSE crops; `paper2db/scripts/leak_fingerprints.py` reads paper2notes' published mirrors and writes its fingerprints). `paper2mock/` remains reserved for possible future work after removal of its F.1 maths content. See [ARCHITECTURE dependency directions](ARCHITECTURE.md#dependency-directions-between-subprojects).

| Path | Purpose | Runtime |
|---|---|---|
| `paper2db/` | Past-paper crops, section banks, QB stages | Python 3 (PyMuPDF, Pillow, Tesseract, optional LLM API) |
| `paper2notes/` | Student site (`notes/`), manual check scripts, deploy scripts, Cloud Run config | Static HTML/CSS/JS (vendored three.js, KaTeX); Node for checks; Docker and nginx for hosting |
| `paper2mock/` | Reserved for possible future work; F.1 maths content removed pending an HKDSE Physics decision | — |
| `.github/workflows/` | `deploy-notes` | GitHub Actions Cloud Run deployment |
| `docs/` | `ARCHITECTURE.md`, this PRD, board notes | Markdown |
| `paper2notes/design-system/` | Shared design rules, tokens, components and UI kits | HTML, CSS, JS |

| Tracked (edit and commit) | Generated or local (never `git add`) |
|---|---|
| `paper2db/paper/**` source PDFs | `paper2db/intermediate/`, `paper2db/tests/sections/**`, `paper2db/tests/reconstructed/**` (except `lq/*/starts.json` and `lq/*/ans_starts.json`) |
| `paper2db/metadata/*/llm_classifications.json`, `metadata/qb/{banks,source-manifest}.json` | `paper2db/output/`, `paper2db/classified/` (legacy), `.lavish/` boards |
| `paper2db/scripts/overrides_*.json`, `answer_key_overrides.json`, `tests/reconstructed/lq/*/starts.json`, `tests/reconstructed/lq/*/ans_starts.json` | `paper2db/qb/`, `paper2db/qb-pdf/` (local inputs and outputs; the QB DOCX canonical location, but gitignored) |
| `paper2db/qb-web-ui-staging/` (crops and metadata only) | `paper2notes/notes/**/_local/` |
| `paper2notes/layout/`, `paper2notes/notes/` (generated book HTML included), the `dse/` snapshot and `_source/` | `.audit/` harness output |
| `paper2notes/scripts/checks/leak/` (`fingerprints.v1.json.gz` + `baseline.json`) | |

## 10. Checks and deploy

The repository has no automated check or test workflows. Notes checks, audits,
and pipeline scripts remain available to run by hand. See [Architecture §5](ARCHITECTURE.md#5-automated-workflows).

**Deploy.** `deploy-notes.yml` authenticates with Workload Identity Federation (secrets `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_DEPLOYER_SERVICE_ACCOUNT`; identifiers only, no keys), serialised by the `deploy-cloudrun` concurrency group in the `production` environment, then runs `paper2notes/deploy/cloudrun/deploy.sh`: compile the book layout with `scripts/build-books.mjs`, resolve the 6-char `HEAD`, inject the footer via `scripts/build/inject-commit-footer.mjs --commit <sha>`, build the Dockerfile with the repo root as context, push to Artifact Registry `asia-east2-docker.pkg.dev/paper2notes-site/paper2notes/site`, `gcloud run deploy` service `paper2notes` in `asia-east2` (project `paper2notes-site`), then check that `/`, `/book2/`, `/book4/`, `/book5/` return 200. The root `.dockerignore` admits `paper2notes/notes/`, `paper2notes/layout/`, `paper2notes/scripts/build-books.mjs` and `nginx.conf`, minus `_source/` and `**/_local/`. nginx serves static files on port 8080. One-time setup is `provision.sh`; deploy mechanics are owned by `paper2notes/deploy/cloudrun/README.md` and Architecture §6.

**UI PRs.** A PR that changes paper2notes HTML, CSS, JS, visuals, animations or stage loads `.agents/skills/paper2everything-ui-screenshot/SKILL.md` first and includes before/after screenshots at **both** 1280x800 and 390x844 (one pair per size, same URL, scroll and viewport, attached with `gh --attach` so they render inline; one size only is incomplete). A demo video, if any, is also recorded at both sizes unless provably invisible at one (`.agents/skills/paper2everything-pr-video/SKILL.md` §5.1 and §6).

The F.1 maths content formerly in `paper2mock/` was removed pending a decision about whether it belongs in this HKDSE Physics project. The project's own guidance remains for possible future work.

## 11. Success criteria and acceptance

1. Every DSE question in a covered year is reachable from at least one section bank; unclassified or low-confidence items are surfaced by audit output, not dropped.
2. Chapter pages pass `ci-check.mjs` when maintainers run it by hand.
3. Interactive feedback works for every authored problem under manual review.
4. The pipeline rebuilds all generated artifacts from tracked inputs on a clean checkout.
5. `./paper2db/pipeline --only qb-pdf,qb-ocr,qb-items,qb-audit` passes the section 7.2 gate with counts from `banks.json`; `qb-web-ui-staging/qb/manifest.json` reports 3,847 items and 46 banks and lists every missing crop.
6. DSE staging counts reconcile (537 MC for 2012 to 2026 plus `pp`, 170 LQ) with missing answers, notes and crops flagged per item.
7. A harness run on a bank yields one result per inventory item and `report.mjs` applies the section 7.4 completeness rule.
8. No QB stem, crop, DOCX, full PDF or `.audit/` output is tracked in git.
9. Every UI change meets the section 6.9 checklist at both sizes.

## 12. Known gaps

- **Limited automated layout checks.** `paper2notes/scripts/build-books.test.mjs` enforces one primary navigation and a single `aria-current` per page. Review figure framing, label placement and text flow by hand.
- **Book 4 look.** Books 2, 4 and 5 link one shared sheet (`notes/css/notes.css`), shared scripts and one vendored KaTeX and three.js. Book 4 still keeps a "Book 4 look" section in `book4/css/book.css` that preserves where it differed from Books 2 and 5 (top bar, check headings, Show answer, deck buttons, section numbers). Removing those rules moves Book 4 onto the shared look and is a visual change to review. Book 2 and Book 4 scene scripts do not use `js/scene-kit.js` yet.
- **Book 2 shape.** Book 2 is one long page per chapter; the quick-digest and anchor requirements (section 6.8) are the target and apply fully only to Book 4 and 5 style pages.
- **Unchecked DSE contract.** Nothing verifies that notes references exist in the snapshot or agree with paper2db classification; the snapshot is synced by hand. `ci-check.mjs` skips `_local/` links.
- **No automated checks.** The repository has no automated check or test workflows. Maintainers can run the notes check and pipeline tools by hand.
- **Dead config.** Nested `paper2notes/.github/workflows/` and `paper2notes/.dockerignore` are unused.
- **Harness scope.** Bank ids and bank-to-chapter mapping live in `scripts/audit/books.json`; the model id is hard-coded in the scripts; the harness requires a paid LLM, `pi` and Chrome. DSE deck questions are audited only on the `--dse-section` path, and DSE LQ items have no marking scheme in the harness when no tracked answer crop exists. QB items carry no section classification beyond `bank` and `chapter`, and the harness mapping is not written back to `paper2db`.
- **DSE staging coverage.** `dse-mc` stages 537 of 573 classified MC items (2012 to 2026 plus `pp`); only `sap` is not staged (mc-anchors cannot locate its question labels).
- **`/qb` UI** is described by requirements here but has no tracked automated test.

## 13. Risks and open questions

- **Source-material rights.** Past papers and QB documents are third-party. Publication scope (public versus local-only) needs an owner decision; the repo already keeps generated crops gitignored except the curated snapshot.
- **Classification accuracy.** LLM and keyword classification can mis-tag; review gates and overrides mitigate it but the coverage of manual review is open.
- **Syllabus scope.** The notes publish Books 1–9 (route coverage in `paper2notes/layout/README.md`); other subjects are undecided **(planned)**.
- **Learner state.** The live student notes site has no accounts or server-side progress.
- **F.1 maths content:** removed from `paper2mock/`. The [vision](../VISION.md#write-new-papers-that-fit-the-exam) sets the placement rule for a different exam context.
- **Lint:** add mechanical-rule lint to `ci-check.mjs` (every `data-hud` has a position rule, no `<br>` in prose, no fixed narrow prose widths)?
- **Dark mode:** should the student site offer it?
