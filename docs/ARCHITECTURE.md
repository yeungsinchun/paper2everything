# [paper2everything] Architecture

This document maps the monorepo as the code implements it: its components, the
build and sync scripts, what is tracked or generated, every data flow, and which
way each subproject depends on the others. It closes with the design smells found
while mapping (section [Design findings](#design-findings)). It records them; it
does not fix them.

A visual version of the same map is a Lavish board built locally at
`.lavish/architecture-board/index.html` (open it with
`lavish-axi .lavish/architecture-board/index.html`). `.lavish/` is gitignored, so
the board is a local review artifact and is never committed.

## One-paragraph summary

Three subprojects share one git repository. **paper2notes reads paper2db's DSE data**.
See §2 for the published snapshot and the difference between Paper 1 and Paper 2 in local previews.
The notes build also reads [reviewed question references](QUESTION_NOTES.md) from paper2db.
The reverse dependency is the leak guard: `paper2db/scripts/leak_fingerprints.py`
reads paper2notes' committed publication mirrors (`paper2notes/notes/qb/data/`)
and writes the tracked `paper2notes/scripts/checks/leak/fingerprints.v1.json.gz` that
`paper2notes/scripts/checks/leak-check.mjs` consumes. This makes paper2notes and paper2db mutually dependent. The local crop
sync still relies on an undeclared filesystem layout.
Notes checks read the tracked QB/DSE catalog for MC answer keys. The leak fingerprint generator reads the same catalog for protected text. Neither check needs local staging crops. See [local crop staging](../paper2db/README.md#local-crop-staging) for the catalog update and fetch commands.
The publication guard checks crop classifications and availability as described in §2.

## Components

| Component | Language / runtime | Entry point | Output |
|---|---|---|---|
| `paper2db/` | Python 3 (PyMuPDF, Pillow, OCR, optional LLM API) | `./paper2db/pipeline` (12 stages, `--list-stages`) | MC/LQ crops per year and per syllabus section, section PDFs, answer keys, `dse-item.v1` records, audit JSON, review HTML |
| `paper2db/scripts/convert-qb-to-pdf.sh` | Bash + LibreOffice | run by hand | `paper2db/qb-pdf/` PDFs from `paper2db/qb/` DOCX |
| `paper2notes/layout/` | Editable book arrangement, shared components, book identities, and page slots | `node paper2notes/scripts/build-books.mjs` | [Book pages and generated JSON files](../paper2notes/layout/README.md#inventory-of-generation-and-publication-paths) |
| `paper2notes/notes/` | Static HTML/CSS/JS (vendored three.js, KaTeX) | [Serve the notes over HTTP](../README.md#quick-start) | the student site (landing `/`, Books 1–9, `/qb/`) |
| `paper2notes/editor/` | Node, Google Identity Services, private Firestore | [Separate editor service](../paper2notes/editor/README.md), disabled by default | private proposals and review, released-only history and the checked-release interface |
| `paper2notes/notes/dse/` | Static file tree (PNG + PDF) + tracked `availability.json` | GCS-backed via `paper2notes/assets/public-crops.manifest.json` (`fetch-public-crops.mjs`) | Single physical `notes/dse/` tree fetched at build time; `nginx.conf` rewrites `/_local/dse/*` and `/book<N>/_local/dse/*` to `/dse/*` |
| `paper2notes/scripts/checks/quiz-audit.mjs` | Node | run by hand | pass/fail for quiz keys, DSE availability and crop paths, plus answer-store agreement |
| `paper2notes/scripts/checks/quiz-store-audit.mjs` | Node | imported by `quiz-audit.mjs`; runnable on its own | pass/fail for published DSE crops and MC keys backed by `paper2db/metadata/qb-catalog/dse-mc/index.json` |
| `paper2notes/scripts/build/sync-dse.sh` | Bash (+ inline Python for placeholders) | run by hand from the repo root | `paper2notes/notes/_local/dse/` and `paper2notes/notes/book{2,4,5}/_local/dse/` (local dev) |
| `paper2notes/scripts/checks/ci-check.mjs` | Node and [Python for the anchor check](../README.md#prerequisites) | run by hand | pass/fail; check inventory in the script header, DSE publication contract in §2, anchor rules in `paper2notes/anchors/README.md` |
| `paper2notes/scripts/checks/leak-check.mjs` | Node | imported by `ci-check.mjs`; runnable on its own | L1–L4 protected-text findings, minus `scripts/checks/leak/baseline.json` allowances; level definitions in the script header |
| `paper2db/scripts/leak_fingerprints.py` | Python 3 | run by hand with `--check` | writes the tracked `paper2notes/scripts/checks/leak/fingerprints.v1.json.gz` (salted 8-grams + numsets) from `metadata/qb-catalog/` and `paper2notes/notes/qb/data/` |
| `paper2notes/deploy/cloudrun/` | Docker, nginx, gcloud | `deploy.sh` (inject `deploy-commit-footer` + build/push/roll out), `provision.sh` (one-time GCP setup), `Dockerfile` `ARG GIT_COMMIT` fallback | Cloud Run service `paper2notes` in `asia-east2` (every deployed HTML carries muted `deployed commit: <6-char>` footer; see `paper2notes/deploy/cloudrun/README.md`) |
| `paper2mock/` | [Reserved project directory](#4-paper2mock) | — | — |

## Data-dependency diagram

Solid arrows are automated steps (a script or workflow moves the data). Dashed
arrows are manual or agent-driven steps (a person or agent reads one artifact and
writes another). Boxes marked **tracked** are in git; **gitignored** boxes exist
only on a machine that generated them; **manifest-backed** boxes are fetched from
GCS during the build and verified against the tracked manifest.

```mermaid
flowchart LR
  subgraph DB["paper2db"]
    direction TB
    PAPER["paper/{mc,lq,ans,performance}/<br/>HKDSE PDFs (<b>gitignored, private GCS</b>)<br/>+ performance.md (<b>tracked</b>)"]
    HAND["scripts/overrides_*.json<br/>scripts/answer_key_overrides.json<br/>tests/reconstructed/lq/*/starts.json<br/>tests/reconstructed/lq/*/ans_starts.json<br/><b>tracked, hand-tuned</b>"]
    META["metadata/{mc,lq}/llm_classifications.json<br/><b>tracked</b> (paid LLM decisions)"]
    PIPE(["./pipeline<br/>mc-anchors → mc-split → lq-pages → lq-crops → lq-answers<br/>→ keys → classify-mc → lq-performance → classify-lq<br/>→ section-pdfs → dse-items → lavish"])
    INTER["intermediate/mc/&lt;year&gt;/<br/><b>gitignored</b>"]
    RECON["tests/reconstructed/{mc,lq}/&lt;year&gt;/<br/><b>gitignored</b> (except starts.json, ans_starts.json)"]
    SECT["tests/sections/{mc,lq}/&lt;NN_Book&gt;/&lt;NN_Section&gt;/<br/>YYYY_qN.png · YYYY-qN.png · combined.pdf<br/><b>gitignored</b>"]
    DBLAV[".lavish/ review HTML<br/><b>gitignored</b>"]
    LEGACY["classified/ · output/<br/>legacy layout, <b>gitignored</b>"]
    QB["qb/ QB DOCX<br/><b>gitignored</b>"]
    QBPDF["qb-pdf/<br/><b>gitignored</b>"]
    QBSH(["scripts/convert-qb-to-pdf.sh"])
    STAGE(["DSE and QB staging scripts"])
    CATALOG["metadata/qb-catalog/<br/><b>tracked</b> indexes, bank records and crop fingerprints"]
    P2["metadata/p2/ · reviewed classifications"]
    REFS["metadata/pointers/notes.json<br/><b>tracked</b> reviewed references"]
    STAGING["qb-web-ui-staging/<br/><b>gitignored</b> local crops and metadata"]
    FETCH(["scripts/fetch_staging_crops.py"])
    GEN(["scripts/leak_fingerprints.py<br/>salted 8-grams + numsets"])
  end

  subgraph NOTES["paper2notes"]
    direction TB
    LOCALSRC["active-physics/ · ch1-5.pdf · dse-classified/<br/>textbooks, syllabus<br/><b>gitignored</b>"]
    SRC["notes/_source/&lt;book-ch&gt;/<br/>ocr.md · outline.md · problems.md<br/><b>tracked</b>"]
    PRACTICE["practice/ · selections and keys"]
    PUBLISHER["notes/practice/electives/crops/ · publisher WebPs"]
    DELIVERY(["Paper 2 manifest and classification checks"])
    BANK["notes/qb/data/electives.json"]
    PUB["notes/dse/{mc,lq,p2}/<br/>curated snapshot (see §2)<br/><b>manifest-backed, fetched from GCS</b>"]
    SYNC(["scripts/build/sync-dse.sh<br/>local dev only"])
    LOCAL["notes/_local/dse/{mc,lq}/&lt;NN&gt;/<br/><b>gitignored</b>, local sync output"]
    BOOKLOCAL["notes/book{2,4,5}/_local/dse/<br/>3 mirrors, <b>gitignored</b>"]
    LAYOUT["layout/<br/>editable book sources<br/><b>tracked</b>"]
    OVERVIEW["Public crop manifest and list of deployed publisher banks<br/><b>tracked</b>"]
    BUILD(["scripts/build-books.mjs"])
    HTML["notes/ index.html · book1–9<br/>generated book HTML, CSS, vendored JS<br/><b>tracked</b>"]
    PUBLISH(["scripts/publish-notes-passages.py"])
    PASSAGES["notes/question-notes/passages.json<br/><b>gitignored</b> generated index"]
    LEAK["scripts/checks/leak/fingerprints.v1.json.gz · baseline.json<br/><b>tracked</b>"]
    LCK(["scripts/checks/leak-check.mjs"])
    CICHECK(["scripts/checks/ci-check.mjs"])
    QUIZ(["scripts/checks/quiz-store-audit.mjs"])
  end

  subgraph DEPLOY["Cloud Run (paper2notes-site)"]
    direction TB
    DOCKER(["deploy/cloudrun/deploy.sh (+ inject-commit-footer)<br/>Dockerfile + root .dockerignore + ARG GIT_COMMIT fallback"])
    IMG["nginx image<br/>notes/ (+ deploy-commit-footer) + one /dse tree · minus _source"]
    RUN["Cloud Run service<br/>asia-east2"]
  end

  PAPER --> PIPE
  HAND --> PIPE
  META <--> PIPE
  PIPE --> INTER
  PIPE --> RECON
  PIPE --> SECT
  PIPE --> DBLAV
  QB --> QBSH --> QBPDF
  RECON --> STAGE
  SECT --> STAGE
  QBPDF --> STAGE
  STAGE --> CATALOG
  STAGE --> STAGING
  CATALOG --> FETCH
  PRIVATE["Private derived GCS bucket"] --> FETCH --> STAGING

  SECT --> SYNC
  SECT -. "curated snapshot" .-> PUB
  LEGACY -. "also read; overwrites" .-> SYNC
  LOCALSRC -. "fallback snapshot" .-> SYNC
  SYNC --> LOCAL --> BOOKLOCAL
  PUB -- "verify manifest; nginx /_local/dse→/dse rewrite" --> DOCKER
  BOOKLOCAL -. "img src ../_local/dse/..." .-> HTML

  QBPDF -. "agent OCR / intake" .-> SRC
  LOCALSRC -. "agent OCR / intake" .-> SRC
  SECT -. "problem selection" .-> SRC
  SRC -. "book authoring" .-> LAYOUT
  P2 --> DELIVERY --> BUILD
  PRIVATE -- "approved Paper 2 images" --> PUB
  PRIVATE -- "approved publisher images" --> PUBLISHER --> DOCKER
  DELIVERY -- "verified paths" --> PUB
  PRACTICE --> BUILD --> BANK --> DOCKER
  LAYOUT --> BUILD
  OVERVIEW --> BUILD
  BUILD -- "book pages, navigation and practice image paths" --> HTML
  REFS --> PUBLISH
  HTML --> PUBLISH
  PUBLISH -- "--check via anchor-lint" --> CICHECK
  PUBLISH -- "Python build stage" --> PASSAGES --> IMG

  CATALOG --> GEN
  CATALOG --> QUIZ
  HTML -. "notes/qb/data mirrors" .-> GEN
  GEN -- "writes" --> LEAK --> LCK
  HTML --> CICHECK
  LCK --> CICHECK
  HTML --> DOCKER --> IMG --> RUN
```

### Dependency directions between subprojects

| From → To | Kind | Where |
|---|---|---|
| paper2notes → paper2db | **Build-time data** (filesystem read of generated crops) | `paper2notes/scripts/build/sync-dse.sh` (`P2DB="$ROOT/../paper2db"`) |
| paper2notes → paper2db | [Elective practice](elective-exam-practice.md) | The book compiler and crop fetcher read the same Paper 2 classifications. |
| paper2notes → paper2db | [Reviewed notes references](QUESTION_NOTES.md) | The anchor check and image build use the same passage publisher. |
| paper2notes → paper2db | Authoring provenance (docs only, agent-driven) | `paper2notes/notes/_source/*/problems.md` cite `paper2db/qb-pdf/` and `paper2db/classified/mc/` |
| paper2db → paper2notes | **Build-time code** (reads published mirrors, writes tracked fingerprints) | `paper2db/scripts/leak_fingerprints.py` (`DATA_DIR = paper2notes/notes/qb/data`, `OUT = paper2notes/scripts/checks/leak/fingerprints.v1.json.gz`); consumed by `paper2notes/scripts/checks/leak-check.mjs` |
| paper2db → paper2notes | Comment only (not code) | `paper2db/scripts/convert-qb-to-pdf.sh` header mentions the paper2notes intake contract |
| Cloud Run → paper2notes | Deploy input | `paper2notes/deploy/cloudrun/Dockerfile` copies `paper2notes/notes/` |

The crop edge runs paper2notes → paper2db while the leak edge runs paper2db →
paper2notes, so the two subprojects are mutually dependent.
The notes and audit scripts check the leak edge and published DSE availability; see §2 for the crop guard.

## Tracked versus generated data

| Path | Status | Why it matters |
|---|---|---|
| `paper2db/paper/**` (63 PDFs gitignored; 14 `performance/*.md` tracked) | manifest-backed (PDFs gitignored); performance `.md` tracked | Pipeline source. Original PDFs live in private `p2e-originals-152505675251` and restore via `paper2db/scripts/fetch_private_originals.py` using `paper2db/metadata/private-originals.manifest.json`. |
| `paper2db/metadata/{mc,lq}/llm_classifications.json` | tracked | Paid, nondeterministic LLM decisions. Deliberately tracked. |
| `paper2db/metadata/p2/` | tracked | [Reviewed Paper 2 classifications](../paper2db/metadata/p2/README.md). The notes build reads these independently of `./pipeline`. |
| `paper2db/scripts/overrides_*.json`, `answer_key_overrides.json` | tracked | Hand-tuned inputs. |
| `paper2db/tests/reconstructed/lq/*/starts.json`, `paper2db/tests/reconstructed/lq/*/ans_starts.json` | tracked | Hand-tuned inputs stored inside a generated output tree. |
| `paper2db/intermediate/`, `tests/reconstructed/**` (rest), `tests/sections/`, `.lavish/` | gitignored | Pipeline output. `tests/sections/` is the product paper2notes consumes. |
| `paper2db/classified/`, `paper2db/output/` | gitignored | Pre-move legacy layout. `sync-dse.sh` still reads it. |
| `paper2db/qb/`, `paper2db/qb-pdf/` | gitignored | The documented "canonical" QB DOCX source is not in git. |
| `paper2db/metadata/qb-catalog/`, `paper2db/qb-web-ui-staging/` | catalog tracked; local staging gitignored | See the [catalog and local crop staging contract](../paper2db/README.md#local-crop-staging). |
| `paper2notes/layout/**` | tracked | Editable book arrangement, shared components, identities, and page slots. The compiler does not generate these files. |
| `paper2notes/layout/editable-passages.json` | tracked; compiler only | [Reviewed passage bindings](notes-editing.md) and move history. The v1 exporter projects public tokens and anchors without private selectors. Editing and public history are not enabled by the compiler. |
| `paper2notes/notes/**` (HTML, CSS, JS, vendored libs) | tracked | The site. Book HTML is generated from `layout/`; other pages remain directly authored. |
| `paper2notes/assets/public-crops.manifest.json` | tracked | [Approved website images and PDFs](public-crops-gcs.md). |
| `paper2notes/notes/practice/electives/crops/` | manifest-backed (gitignored) | See [delivery of reviewed publisher WebPs](public-crops-gcs.md#storage-coverage-vs-approved-public-website-build). |
| `paper2notes/practice/` | tracked | [Reviewed elective inputs](elective-exam-practice.md). The compiler also writes the tracked `notes/qb/data/electives.json` catalog. |
| `paper2notes/notes/dse/**` (`availability.json` tracked; `mc/`, `lq/` and `p2/` binaries gitignored) | manifest-backed | Curated DSE publication snapshot; binaries are fetched and hash-verified from GCS by `fetch-public-crops.mjs` into one physical `notes/dse/` tree and mapped to `/_local/dse/*` and `/book<N>/_local/dse/*` by `nginx.conf`. |
| `paper2notes/notes/qb/crops/**` | manifest-backed (gitignored) | Published `/qb/` WebP/PNG crops fetched and hash-verified from GCS by `fetch-public-crops.mjs` before `docker build`. |
| `paper2notes/scripts/checks/leak/fingerprints.v1.json.gz`, `scripts/checks/leak/baseline.json` | tracked | Leak-guard data: salted 8-grams and numsets generated by `paper2db/scripts/leak_fingerprints.py` (`--check` by hand), plus the hand-pinned baseline allowances read by `leak-check.mjs`. |
| `paper2notes/notes/_source/**` (Markdown tracked; 54 Book 5 `images/*.png` gitignored) | tracked (Markdown); manifest-backed (Book 5 PNGs) | OCR intake for authoring. Excluded from the image. Book 5 source PNGs restore from private `p2e-originals-152505675251` via `paper2db/scripts/fetch_private_originals.py`. |
| `paper2notes/notes/_local/`, `notes/**/_local/` | gitignored | Local development sync output only; never copied into the image (`**/_local/` is excluded from the build context). The image serves the same URLs from the single `notes/dse/` tree through the `nginx.conf` rewrite. |
| `paper2notes/.lavish/**` (~3.8 MB PNG + HTML), `b2_home.png`, `hello_test.png` | gitignored | Review boards and stray screen captures. Removed from git; boards are rebuilt locally under `.lavish/` (see `.agents/skills/paper2everything-lavish-board/SKILL.md`). |
| `paper2notes/active-physics/`, `ch1-5.pdf`, `dse-classified/`, `QB_50x/` | gitignored | Local textbooks and banks. |

## Flows in detail

### 1. DSE banks: paper2db pipeline

`./paper2db/pipeline` reads `paper/{mc,lq,ans}/*.pdf` and
`paper/performance/*.md`, plus the tracked hand-tuned inputs, and runs the
stages listed in the diagram. Classification (`classify-mc`, `classify-lq`)
replays the tracked `metadata/*/llm_classifications.json` by default, calls the
LLM backend only for years missing from that metadata, and falls back to the
keyword classifiers when no API key is set or the LLM call errors. `section-pdfs` writes
`tests/sections/{mc,lq}/<NN_Book>/<NN_Section>/` with PNG crops named
`YYYY_qN.png` (MC) or `YYYY-qN.png` / `YYYY-qN-ans.png` (LQ) and a
`combined.pdf`. `dse-items` then joins crops, classifications, MC keys, LQ
candidate performance and answer pointers into `paper2db.dse-item.v1` records
under `tests/sections/items/`. The section taxonomy is the `SECTIONS` list in
`paper2db/scripts/classify_mc_llm.py` (imported by the LQ classifiers) and a
second copy in `paper2db/scripts/classify_mc_sections.py`.

### 2. DSE crops: paper2db → paper2notes (published snapshot + local sync)

Paper 2 lessons and bank cards reference `notes/dse/p2/` directly. Use the [crop fetcher](public-crops-gcs.md#local-developer-preview) even for local previews.
Neither `sync-dse.sh` nor the Paper 1 availability record supplies those images.

Paper 1 snapshot (deployed): `paper2notes/notes/dse/{mc,lq}/<NN>/` is a
curated set of PNG crops and `combined.pdf` exports beside `availability.json`.
Only `availability.json` and `paper2notes/assets/public-crops.manifest.json` are tracked.
`fetch-public-crops.mjs` materializes the binaries from GCS and verifies each one against the manifest.
`docs/public-crops-gcs.md` owns that delivery contract.
The snapshot copies crops from the paper2db output (`tests/sections/`).
`availability.json` owns the section inventory.
Run `paper2db/scripts/check_lq_crop_orientation.py` before publishing LQ crops; its docstring owns the checks and command options.
The record covers each published section and question kind (`mc` or `lq`), plus any declared source absences.
Each entry states whether it holds real crops, placeholders, or no source questions, with a reason.
Book 1 codes 01–04 group questions by textbook chapter, so `book1Sections` exempts those groups from global category comparisons while still checking question identity and paper range.
`paper2notes/scripts/checks/dse-availability.mjs` reads that record, the tracked public-crops manifest (`docs/public-crops-gcs.md`), and tracked paper2db inputs.
Both `ci-check.mjs` and `quiz-audit.mjs` check the snapshot, page references, and absence statements.
A `data-lq-none` statement requires a `none-in-source` entry whose reason names source evidence.
The guard also rejects a placeholder slide when its record says `none-in-source`.
No current page states an absence; the guard awaits its first use.
There is no automated regression suite for this script.
`paper2notes/deploy/cloudrun/Dockerfile` ships the manifest-verified `notes/dse/`
tree once, and `nginx.conf` rewrites `/_local/dse/*` and
`/book<N>/_local/dse/*` to `/dse/*`, so production serves `_local/dse/…` without
duplicating files or running the pipeline.

Local preview (`sync-dse.sh`, developer machine): `paper2notes/scripts/build/sync-dse.sh`:

1. Resolves paper2db as `paper2notes/../paper2db`.
2. For each source that exists, in order `tests/sections/{mc,lq}`, then legacy
   `classified/{mc,lq}`, finds every PNG, derives a section number from
   the nearest folder named `^[0-9]{1,2}_`, and copies it flat into
   `notes/_local/dse/{mc,lq}/<NN>/`. PDFs, JSON and CSV follow the same rule.
3. Only when neither paper2db source exists, falls back to the materialized
   `notes/dse/{mc,lq}/` tree, then to `paper2notes/dse-classified/`.
4. If no PNG was found, writes six 1×1 placeholder PNGs for Book 5 through
   inline Python that uses CWD-relative paths.
5. Creates 0-byte `combined.pdf` files for sections 20–27 where none exist.
6. Mirrors the whole `notes/_local/dse/` into each of `notes/book2/`,
   `notes/book4/` and `notes/book5/` `_local/dse/` with `rsync -a` (no
   `--delete`).

Pages then load crops by relative path: Book 1 chapter pages use
`../../_local/dse/{mc,lq}/<NN>/<file>`, which resolves to `notes/_local/dse/`.
Sections in Books 3–5 use either `../../_local/dse/` or `../_local/dse/` for practice materials.
Chapter notes use `/chapters/` instead of these topic bundles. 490 distinct `_local` references are used (Book 1: 108 = 78 PNG + 30
PDFs, Book 3: 242 = 195 PNG + 47 PDFs, Book 4: 53 = 53 PNG + 0 PDFs, Book 5:
87 = 71 PNG + 16 PDFs). The standalone run of
`paper2notes/scripts/checks/dse-availability.mjs` reports references the snapshot does
not hold as `dse-crop-not-published`.
### 3. QB banks: DOCX → PDF → notes intake

`paper2db/scripts/convert-qb-to-pdf.sh` converts `paper2db/qb/**/*.docx` into
`paper2db/qb-pdf/` with LibreOffice (or, without LibreOffice, copies any PDFs
already in `qb/`). It is not a pipeline stage and nothing in paper2db reads its
output. The only consumer is the manual/agent intake that writes
`paper2notes/notes/_source/<book-ch>/{ocr,problems}.md`. The script header
promises a Tesseract OCR step that the script does not run.

### 4. paper2mock

The directory remains for possible future work after removal of its F.1 maths
content. Follow the [vision](../VISION.md#write-new-papers-that-fit-the-exam) for exam placement.

### 5. Automated workflows

The only root workflow is `.github/workflows/deploy-notes.yml`. It publishes
`paper2notes` to Cloud Run when its configured paths change on `main`.
The notes check, quiz audits, leak checks and paper2db scripts remain runnable
by hand. The repository has no automated test workflows.

### 6. Cloud Run deploy

`paper2notes/deploy/cloudrun/deploy.sh` compiles all book routes from `paper2notes/layout/` before injecting the current commit footer.
The editable arrangement and component files own the document, primary navigation, page frame, and footer markup.
The compiler inserts the generated-file notice only into generated book pages.
Book identities and page slots supply titles, links, accents, notes, and scripts.
Book 2 chapter indexes are contents pages. Each card opens a section page.
`paper2notes/scripts/checks/ci-check.mjs` checks source/output agreement and runs the layout regression tests.
See `paper2notes/layout/README.md` for the generation inventory and route coverage.

The deploy script builds the Dockerfile with the repository root as context.
The Dockerfile also compiles book sources in a Node stage, so direct image builds use the authoritative layout.
A Python stage publishes verified passages from those compiled pages. See the [build inputs](../paper2notes/deploy/cloudrun/README.md) for `.dockerignore` rules.
A separate [print stage](../paper2notes/print/README.md) reads the same generated lessons and produces two static PDFs per chapter. It does not use the database pipeline or the practice decks.
The final nginx image contains static files, not the compiler, layout sources, manifest, or verifier.
The Dockerfile retains footer injection through `ARG GIT_COMMIT` and verifies the materialized crops against the manifest before nginx serves `_local/dse/…` from the single `dse/` tree through the `nginx.conf` rewrite.

The deploy script pushes to `asia-east2-docker.pkg.dev/paper2notes-site/paper2notes/site` and updates Cloud Run.
It checks `/`, `/book2/`, `/book4/`, `/book5/`, `/qb/`, both editions of Book 2 Chapter 1, shared CSS, script, KaTeX, and three.js addresses, plus representative `/dse/`, `/_local/dse/`, `/book<N>/_local/dse/`, and `/qb/crops/` crops.
nginx serves static files on port 8080 with `absolute_redirect off`.
`provision.sh` still owns the cloud resources and authentication setup.
`paper2notes/deploy/cloudrun/README.md` and `paper2notes/scripts/build/inject-commit-footer.mjs` own deployment-footer details.

### 7. Disabled notes editor

The separate editor service has no route in the static nginx deployment. Git remains authoritative for lesson wording and the build still produces static pages and both PDF editions. The service owns private session, proposal, review and moderation records in Firestore. A fixed live manifest and a separate trusted release identity are required before its public API exposes history. See the [passage contract](notes-editing.md) and [operator guide](../paper2notes/editor/README.md). Production activation is separate.

## Design findings

Severity reflects impact on the monorepo's purpose (a working notes site backed
by paper2db banks), not effort. "Verified" means checked against the code or a
read-only probe on 2026-09-27; everything else is labelled as inference.

### High

**A3. The notes ↔ db interface is an undeclared filesystem layout.**
`sync-dse.sh` walks paper2db's internal output tree
(`tests/sections/{mc,lq}/<NN_Book>/<NN_Section>/`) through a hardcoded
`$ROOT/../paper2db`, and derives section numbers by regex on folder names. Book
folders (`05_Radioactivity_and_Nuclear_Energy`) match the same `^NN_` pattern as
sections (`05_Motion`), so a file sitting at book level would be filed under
the wrong section. Notes HTML hardcodes `_local` references; §2 owns their checked counts.
Crops use two naming schemes (`YYYY_qN.png` for MC, `YYYY-qN.png` for LQ), alongside `combined.pdf` exports.
The availability record belongs to paper2notes; paper2db owns no publication manifest or export stage.

**A4. Local sync remains unchecked.** The availability guard described in §2 checks published crop classifications and page contracts.
The general link check still skips `_local/` links (`isKnownLocalOnly`), and no workflow runs the crop pipeline or local sync.
Changes to generated folder names can therefore break local sync without failing the publication guard.

### Medium

**A5. Several competing sources of truth feed one sync.** `sync-dse.sh` reads
`tests/sections/`, then legacy `classified/` (which, when present, overwrites
fresh crops, because `cp -n ... || cp ...` falls through to a plain `cp` when
the target exists; verified on macOS `/bin/cp`), then — only when neither
paper2db source exists — the GCS-materialized `notes/dse/` tree, then a local
`paper2notes/dse-classified/` snapshot. Root-level JSON/CSV use
`cp -n ... || true`, so an updated `answer_keys.json` never replaces an old one.
`rsync -a` without `--delete` never prunes crops that paper2db dropped.
Placeholders (1×1 PNGs, 0-byte `combined.pdf` for sections 20–27) look like
real data, and the Python placeholder writer uses CWD-relative paths, so running
the script from anywhere but the repo root writes them to the wrong place.

**A6. Four copies of every crop.** The sync writes `notes/_local/dse/`, which no
page references, and mirrors all of it into each book's `_local/dse/`, so Book 2
holds Book 5's crops and so on.

**A7. The syllabus-section taxonomy has no single owner.** `SECTIONS` is defined
twice in paper2db (`classify_mc_llm.py`, `classify_mc_sections.py`). The notes
repeat section numbers in `_local` references (counts in §2), `sync-dse.sh` hardcodes placeholder sections
20–27, and the landing page hardcodes "paper2db §25–27".

**A8. QB banks sit in paper2db but belong to nobody.** The "canonical"
`paper2db/qb/` and its output `qb-pdf/` are gitignored, so the canonical source
is not versioned. The converter is outside `./pipeline`; its only consumer is
paper2notes intake. `_source/*/problems.md` cite `paper2db/classified/mc/...`
(48 references), a legacy layout the current pipeline no longer writes.

**A9. Product output lives under `tests/`, and tracked inputs live inside
generated trees.** `tests/sections/` is the bank that notes consume, and
hand-tuned `tests/reconstructed/lq/*/starts.json` and
`tests/reconstructed/lq/*/ans_starts.json` are tracked inside an
otherwise-generated directory, held in place by chains of `!` negations in two
`.gitignore` files.

### Low

**A1. Production now serves crops via a published snapshot (resolved at 361de93).**
Previously pages referencing `../_local/dse/...` had no production path because
`_local/` is gitignored and `**/_local/` is excluded from context (verified
404 for `/book5/_local/dse/mc/25/2022_q31.png` while the page returned 200).
At `361de93` a curated snapshot at `paper2notes/notes/dse/` (82 files: 66 PNG
+ 16 `combined.pdf` for §05–12, 20–27) is committed, so the image serves DSE
decks and “Export Ch.N PDF” links. Those binaries are now GCS-backed and
hash-verified at build time, and `nginx.conf` maps `_local/dse/…` requests onto
the single `dse/` tree. The decision to publish was the open question. The guard
in §2 now checks the publication record and page contracts.
Local sync still relies on the layout described in A3/A4.

**A2. The monorepo now deploys the site (resolved at cutover 47b7788).** Since `47b7788` `deploy-notes.yml` authenticates via Workload Identity Federation (`google-github-actions/auth` with `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_DEPLOYER_SERVICE_ACCOUNT`) and runs `paper2notes/deploy/cloudrun/deploy.sh` to the same Cloud Run service `asia-east2/paper2notes` (`paper2notes-site`), keeping the public URL `https://paper2notes-152505675251.asia-east2.run.app/`. The previous probe evidence (empty `gh secret list`, live `302`/`404` pre-monorepo build) is outdated. `provision.sh` still documents the WIF provider scope.

**A10. Inconsistent policy on checked-in generated artifacts (partly resolved).**
`.lavish/` is gitignored everywhere now, and the review boards and stray screen
captures that used to be tracked under `paper2notes/.lavish/` are gone from git.
The ~283 MB of source PDFs and the Book 5 source PNGs are no longer tracked:
they are gitignored and restored from the private bucket
`p2e-originals-152505675251` with `paper2db/scripts/fetch_private_originals.py`.
Git does not use LFS.

**A11. Vendored code was copied per chapter (resolved).** Books now link one
shared copy each of `notes/css/notes.css`, `notes/js/checks.js`, `math.js`,
`scene-kit.js`, `notes/vendor/katex/` and `notes/vendor/three/three.min.js`
(previously 21 `three.min.js` copies, 11 `checks.js`, 3 KaTeX trees). A book
keeps only `css/book.css`, `js/quiz-data.js` and its own scene scripts;
`ci-check.mjs` flags a book that copies a shared file when run by hand. Book 6
and Book 9 are the exception: they keep their own `notes.css` and `p2n.css`
design sheets, recorded in `paper2notes/layout/README.md`. Figure renderers stay per
book (Books 2 and 4) or per chapter (Book 5, on the shared scene kit).

**A12. Dead or duplicated config left from the merge.** Nested
`.github/workflows/` in paper2notes are copies that GitHub does not run.
`paper2notes/.dockerignore` is unused (the root one applies).
A root `.no-mistakes.yaml` declares `no_ci: true`: the repository has no
pull-request checks. The tool honors that declaration only from the trusted
default branch, and it never waives a registered check.
`paper2db/.no-mistakes.yaml` stays as the nested override. Three
`.gitignore` files overlap. Both `deploy.sh` and the Dockerfile require the monorepo context.

**A13. No automated checks remain.** The repository has no automated check or
test workflows. paper2db outputs can still be built by hand.

**A14. Developer docs leak into the student site, and docs drift.** The public
landing page `paper2notes/notes/index.html` explains the paper2db pipeline and
gitignored paths, against `paper2notes/AGENTS.md`'s rule that student pages do
not show provenance. `paper2notes/README.md` now points to `../docs/ARCHITECTURE.md` §5/6 and `deploy-notes.yml` at the repo root (previously `deploy.yml`/`ci.yml`); the QB tables there still list `QB_50x/` inside paper2notes while the canonical QB is `paper2db/qb/`.

### What is sound

- The links between paper2notes and paper2db use tracked inputs: the
  production crops follow a tracked SHA-256 manifest fetched from GCS, and the leak fingerprints can be checked with
  `leak_fingerprints.py --check`.
- DSE crops ship to production from the manifest-verified `notes/dse/` snapshot,
  so decks render without a local `sync-dse.sh`.
- Paid LLM classification results are tracked as inputs, so rebuilding does not
  re-bill or re-randomise classification.
- The Cloud Run design (runtime SA with no roles, deployer limited to
  `run.developer` + registry writer, keyless WIF) is least-privilege.

## Recommendations (not implemented here)

1. DSE crops now ship via the manifest-verified `paper2notes/notes/dse/`
   snapshot fetched during the image build (A1 resolved at 361de93; GCS delivery
   contract in `docs/public-crops-gcs.md`). Follow-up is to keep the manifest in
   sync with HTML references and paper2db reclassifications (see
   recommendation 2).
2. Give paper2db an explicit export: an `export` stage writing a flat
   `dist/dse/{mc,lq}/<NN>/` plus a manifest (section, year, question, file), and
   have notes reference manifest keys. Replace `sync-dse.sh`'s multi-source
   search with that one input, and add a manual check that every notes reference
   exists in the manifest (A3–A6).
3. Move the `SECTIONS` taxonomy to one module (or JSON) that both paper2db
   and the notes check read (A7).
4. Monorepo deploy now live at cutover `47b7788` via WIF to `asia-east2/paper2notes`; retire the standalone `paper2notes` deploy when ready (A2 resolved).
5. Review and remove unused nested workflow files and `.dockerignore` (A12).
6. Decide QB ownership: either version the DOCX (LFS) with the converter as a
   pipeline stage, or move QB handling to paper2notes intake (A8).
7. Done: vendored libraries live at `notes/vendor/` and one notes stylesheet
   serves every book (A11). Next: move Book 4 off its "Book 4 look" overrides and
   Books 2 and 4 scene scripts onto `notes/js/scene-kit.js`.
