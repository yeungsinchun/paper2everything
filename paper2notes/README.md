# paper2notes

Convert HKDSE Physics source material into HTML notes with diagrams and concept checks. Follow the [vision](../VISION.md#teach-what-the-question-tests) for what the notes teach.

## Sources (local, not committed)

| Path | Role |
|------|------|
| `active-physics/` | Active Physics textbooks (PDF) |
| `ch1.pdf`-`ch5.pdf` | HKDSE Physics Compulsory Part syllabus PDFs |
| `dse-classified/` | Classified HKDSE MC/LQ banks by syllabus section |
| `QB_501/` | Active Physics Book 5 Chapter 1 question bank |
| `QB_502/` | Active Physics Book 5 Chapter 2 question bank |
| `QB_503/` | Active Physics Book 5 Chapter 3 question bank |

## Notes

Published HTML notes live under `notes/`. Follow textbook order.

## Shared book layout

`layout/book.html` is editable source. It arranges the shared page. The compiler does not generate it.
`layout/components/` holds the editable shared components: `head`, `brand`, `navigation`, `header`, `main`, and `footer`.
`layout/books.json` supplies book labels and icons.
`layout/pages/book*/**/*.html` supplies each page's title, page type, and four explicit slots: `head`, `content`, `scripts`, and `trailing`.
`layout/contents.html` renders both book overviews and chapter maps from [JSON parameters](layout/README.md#book-and-chapter-contents) in `content` and the path-picker inventory.
For lessons, `head` retains book accents and chapter styles through existing stylesheet links.
The lesson `content` slot retains idea links, goals, figures and questions. The compiler adds the chapter downloads.
The `scripts` slot retains each page's scripts and their order.
No page source contains a document shell or secondary header navigation.
See the [layout guide](layout/README.md#source-and-output) for the elective practice marker and generated outputs.
Edit `layout/practice.html` for [in-book practice](layout/README.md#in-book-practice).

After editing a source, run:

```sh
node paper2notes/scripts/build-books.mjs
node --test paper2notes/scripts/build-books.test.mjs paper2notes/scripts/elective-practice.test.mjs paper2notes/scripts/passage-registry.test.mjs
node paper2notes/scripts/checks/ci-check.mjs
```

Run these commands from the repository root.
Commit the source, generated HTML and any updated JSON outputs together.
`build-books.mjs --check` rejects stale outputs and published book routes without sources. If a source change touches a registered passage, follow the [passage maintainer workflow](../docs/notes-editing.md#maintainer-workflow) before running the checks.
For the **Notes only** and **With answer key** downloads, [run the print build](print/README.md) after generating HTML. The Node compiler alone does not generate the files.
Serve `notes/` over HTTP for [practice and its question images](../docs/public-crops-gcs.md#local-developer-preview).
Both `deploy.sh` and the Docker build compile the layout before deployment.
The deploy workflow also responds to changes in layout sources and the compiler.
Deployment still owns commit-footer values; rebuilding preserves those values.

The migration covers 247 routes across Books 1–9. The compiler also builds a separate `qb/bookN.html` category browser for each book.
Book 2 chapter indexes are contents pages. Each card opens a section page.
Other books keep their existing maps, section pages, summaries, and lesson-local subsections.
`layout/migration-contract.json` records the starting routes, lesson hashes, script hashes, anchors, and lesson links from `36d17fac`.
The preservation tests ignore empty-line whitespace and whitespace at slot boundaries.
Update the corresponding contract entries when intentionally changing lesson content after this migration.
The tests edit an isolated component copy, rebuild every route, and verify propagation without changing page sources.
Representative screenshots do not establish complete route coverage.

See `layout/README.md` for generation paths, validation coverage, and existing exceptions.

## Shared assets

The [design system](design-system/readme.md) governs presentation in shared layouts, components, and motion. Production serves KaTeX and three.js from `notes/vendor/`. Asset URLs in design-system examples do not set production hosting requirements.

Link shared styles, scripts, and vendored libraries unless the [layout guide](layout/README.md#existing-validation-exceptions) lists an exception. That guide also records the limits of `scripts/checks/ci-check.mjs`.

| Shared file (under `notes/`) | What it holds |
|---|---|
| `css/notes.css` | Design-system tokens, page frame, top bar and nav, sections, figures and stages, HUD labels, `.def` `.tip` `.eq` `.worked`, `table.notes`, concept checks, DSE quiz decks, chapter cards, traps, formula sheet, learning primitives (`.p2n-defs`, `.p2n-formula`, `.p2n-compare`, readouts, `.fig-frame`, `.scene-toolbar`), print and reduced-motion rules |
| `js/checks.js` | MC, true/false and Show answer checks; DSE decks (Prev/Next, A to D grading, PDF links); fallback notes print |
| `css/chapter-pdf.css` | Shared icon legend and direct downloads for the notes-only and final-key editions of each chapter |
| `js/book-practice*.mjs`, `css/book-practice.css`, `css/question-browser.css` | [Practice by category](../README.md#practice-by-category) on dedicated book pages and shared question bank controls |
| `js/question-notes.mjs`, `css/question-notes.css` | [Explain with notes](../docs/QUESTION_NOTES.md) on question cards and chapter slides. Follow the [preview steps](../README.md#quick-start). |
| `js/math.js` | KaTeX auto-render with `\(...\)`, `\[...\]` and `$$...$$` (a single `$` is not maths) |
| `js/scene-kit.js` | `window.P2NScene` three.js helpers: `stage`, `placeHud`, `projectXY`, `wavyArrow`, `ball`, `box`, `axes`, `curveLine` |
| `js/topic-wheel.js` | Mobile topic menu that keeps the original lesson links available without scripts |
| `js/path-picker.js`, `js/navigation*.mjs`, `css/navigation.css` | Shared [phone drawer and desktop navigation](../README.md#finding-a-destination), search and question filters. The picker loads `js/path-manifest.json` for all nine books. |
| `vendor/katex/`, `vendor/three/three.min.js` | Vendored KaTeX and three.js |

A book `book<N>/` adds only:

- `css/book.css`: the book's identity colour, plus rules only that book needs. Books 2 and 5 set two variables. Book 5 also offsets links to passages below the header. Book 4 also keeps its figure rules and a "Book 4 look" section where it still differs from the shared sheet.
- `js/quiz-data.js` for decks that use `window.P2N_QUIZ`. The header of `notes/js/checks.js` describes this format and the alternative for elective quizzes.
- Its own scene scripts (`js/diagrams3d.js` per book or per chapter) and optional chapter sheets (`ch<NN>-<slug>/css/notes.css`) for that chapter's figures only.

A lesson page (`notes/book<N>/ch<NN>-<slug>/<page>.html`) links them in this order:

```html
<link rel="stylesheet" href="../../css/notes.css">
<link rel="stylesheet" href="../css/book.css">
<link rel="stylesheet" href="css/notes.css">            <!-- optional chapter sheet -->
<link rel="stylesheet" href="../../vendor/katex/katex.min.css">
<link rel="stylesheet" href="../../css/chapter-pdf.css">
...
<script src="../../vendor/katex/katex.min.js"></script>
<script src="../../vendor/katex/auto-render.min.js"></script>
<script src="../../js/math.js"></script>
<script src="../js/quiz-data.js"></script>              <!-- if using P2N_QUIZ -->
<script src="../../js/checks.js"></script>
<script src="../../vendor/three/three.min.js"></script>  <!-- pages with three.js figures -->
<script src="../../js/scene-kit.js"></script>
<script src="js/diagrams3d.js"></script>
```

Follow the [design system](design-system/readme.md#visual-foundations) for book colours. Apply shared rules in the shared stylesheet rather than overriding them in one book.

For sections without prebuilt PDFs, see the `data-quiz-scan-export` contract in `notes/js/checks.js`.

## Question-bank usability audit

The local audit harness in `scripts/audit/` checks question-bank items against the notes pages. The in-page DSE decks are stripped from the notes bundle and audited as items instead (`--dse-section`). Banks and book layouts are listed in `scripts/audit/books.json`. It needs Node.js, `pi`, Google Chrome for figure capture, chapter pages under `notes/book2/`, `notes/book4/`, or `notes/book5/`, and item JSON at `../paper2db/qb-pdf/items/QB_*.json` (monorepo; also accepts `paper2db/qb-pdf/items/` for the standalone layout). Item images referenced by the JSON must be available at their paths. The repository contains a small `QB_501` fixture for a local harness run; it is not a substitute for the real bank.

```sh
node scripts/audit/run.mjs --bank QB_501 --fixture scripts/audit/fixtures/QB_501.json
node scripts/audit/report.mjs
```

Use `--bank QB_501` with the real item file, or `--all` when every bank's pages and item files are present. Narrow a run with `--items id,id`, `--page 25-1`, or `--dse-section 25.1|all`; `node scripts/audit/audit.mjs verify` checks results, mappings and bundles for consistency (non-passing results carry `pointer_candidates`, anchors that are real DOM ids). Results, bundles, mappings, and the HTML coverage board are written under gitignored `.audit/` (override the root with `P2E_AUDIT_ROOT`). Keep those local: they can contain question-bank material and cropped images.

## Hosting

See `deploy/cloudrun/README.md` for Cloud Run hosting and `../docs/ARCHITECTURE.md` (repo root) for the monorepo deploy path — the monorepo workflow is `.github/workflows/deploy-notes.yml` at the repo root (see `../docs/ARCHITECTURE.md` §6). Live site: https://paper2notes-152505675251.asia-east2.run.app/.

## Checks

The repository has no automated check workflows. Run `node scripts/checks/ci-check.mjs` by hand; see `../docs/ARCHITECTURE.md` §5 for the remaining deploy workflow.
