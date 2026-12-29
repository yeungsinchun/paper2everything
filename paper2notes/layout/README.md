# Book layout sources

## Source and output

The compiler uses Node.js built-ins only.
It reads `book.html`, `components/*.html`, `contents.html`, `practice.html`, `books.json`, and `pages/book*/**/*.html`.
It also reads `assets/public-crops.manifest.json` and `notes/qb/data/qb_deployed.json` under `paper2notes/`.
Rebuild after changing any of these inputs. The compiler never writes to `layout/`.
See the [inventory](#inventory-of-generation-and-publication-paths) for the generated HTML and JSON files.
The output contains complete HTML and works without JavaScript for navigation and notes.
Native topic links remain in the HTML. On small screens `js/topic-wheel.js` adds a one-handed alternative before hiding the inline strip.
The compiler inserts the generated-file notice only into generated pages.

Each page starts with JSON metadata inside a `page` comment.
The metadata names its title and page type.
The remaining comments delimit four slots. For lessons, these are HTML:

- `head`: book accents, optional chapter styles, KaTeX styles, and page-specific styles.
- `content`: the main page, including lesson-local subsections and idea links.
- `scripts`: scripts after the main page, in their original order.
- `trailing`: existing comments after the document.

In `content`, the compiler adds `open` to `<details>` elements with the `worked` class unless they already have it.
Worked examples start expanded. Students can use the summary to collapse and reopen each example without JavaScript.
Other `<details>` elements, including nested figure notes and marking schemes, keep their own initial state.
The compiler inserts elective quizzes afterward, so their answers stay closed.
Worked-example titles keep the case you write, so symbols and units stay correct.
Box labels (`class="tag"`) appear in capitals. Wrap each physics symbol in one with `<span class="sym">` to keep its case, as in `Fission vs <span class="sym">α</span>-decay`.
With the notes served locally and open in the browser, run `chrome-devtools-axi run < paper2notes/scripts/symbol-case.browser.mjs` to check titles and labels in every book.
Keep every figure label clear of lines, arrows, frames and other labels. After you change a figure, run `chrome-devtools-axi run < paper2notes/scripts/figure-labels.browser.mjs` the same way. One run measures all nine books at laptop and phone width.
Lesson tables (`table.notes`) share one phone rule in `notes/css/p2n-shell.css`: columns narrow to their longest word, and a table that still does not fit scrolls inside its own frame. Do not set column widths or change the `display` of table rows in a chapter sheet. To check every book at 390px, run `chrome-devtools-axi run < paper2notes/scripts/phone-tables.browser.mjs` the same way.

In each Book 6–9 section, put exactly one `<!-- elective-practice -->` marker in `content`.
The compiler replaces it with both practice quizzes and adds chapter filters to the question bank links on each elective map.
Keep the marker out of all other pages. See [elective practice](../../docs/elective-exam-practice.md) for the reviewed inputs and checks.

## Book and chapter contents

Edit `contents.html` once to change the nine book overviews and 46 chapter maps. Those pages use `notes/css/book-layout.css`.
Book 2 chapter indexes are maps. Each card opens a section page. The chapter goals stay at the start of the first section.

For an `overview` or `map`, leave `head` and `scripts` empty. Write JSON in `content`:

- Set `heading` and optionally `context` (such as a syllabus number) or `note`. Only a chapter map can include an `intro`; the book overview goes straight to the chapter cards.
- Key `entries` by the existing relative destination, for example `ch01-a-cosmic-journey/index.html` or `1-1.html`.
  Each entry has a `title` and optional `description`. Overview entries also require `icon` and can include a `tag` such as `Extension`.
- Include `summary.html` with title `Summary` on every map. The compiler rejects a map without it and puts the Summary card last. Use plain text, escaping TeX backslashes for JSON. The compiler loads KaTeX only for math.

The same inventory that powers the path picker supplies the order, links and displayed numbers. Missing or extra destinations fail the build.
`contentsTile` renders each entry. Overviews put the two PDF icons on each chapter. The final **Practice** tile links to that book’s [Question Bank](#in-book-practice) without adding a chapter number, downloads or a lesson route.
Maps put the downloads beside the chapter title, not on individual sections. Their grid keeps the `chapter-sections` anchor.

## Editable components

The arrangement, shared components, `contents.html` and `practice.html` each start with `<!-- source: <name>. Edit this file. The compiler does not generate this file. -->`.
`book.html` arranges the document. Edit it to move a component or a page slot.
The compiler requires exactly these six component files and rejects any other file in `components/`.
The arrangement must start with `<!DOCTYPE html>`, and every editable file must end with a newline.
Edit a component file to change that component's markup.
Edit `pages/` to change one page's title, type, or slots.
Edit `books.json` to change a book label or icon.
Do not edit generated pages under `notes/book*/`.

| Component | File | What a contributor edits |
| --- | --- | --- |
| Arrangement | `layout/book.html` | Document order: head, header, main, scripts slot, footer, path-picker script, trailing slot |
| Head | `layout/components/head.html` | Charset, viewport, title element, and the page `head` slot position |
| Header | `layout/components/header.html` | Header landmark and the order of brand and navigation |
| Brand | `layout/components/brand.html` | Book home link, icon, and label markup |
| Navigation | `layout/components/navigation.html` | Primary navigation element. The link list is a resolved value |
| Main | `layout/components/main.html` | Main landmark and the page `content` slot position |
| Footer | `layout/components/footer.html` | Deployment footer markup and its position in the body |

Page files identify themselves with the opening `<!-- page` metadata block.
That block is source metadata, not a generated-file notice.

## Placeholder resolution

The compiler resolves component placeholders before value placeholders.
It walks `{{component:name}}` from left to right, then into each component.
A missing name, a cycle, or a placeholder that is not a lowercase component name is an error.
It then replaces `{{name}}` values in the composed page.
It does not look for placeholders in lesson text, so braces in a lesson stay literal.

| Placeholder | Resolved value | Edit location |
| --- | --- | --- |
| `{{component:head}}` | `components/head.html` | That component file |
| `{{component:header}}` | `components/header.html` | That component file |
| `{{component:brand}}` | `components/brand.html` | That component file |
| `{{component:navigation}}` | `components/navigation.html` | That component file |
| `{{component:main}}` | `components/main.html` | That component file |
| `{{component:footer}}` | `components/footer.html` | That component file |
| `{{title}}` | Escaped page title | Page metadata in `layout/pages/` |
| `{{head}}` | Page head slot | The same page file. This is not the head component |
| `{{content}}` | Page content slot | The same page file |
| `{{scripts}}` | Page scripts slot | The same page file |
| `{{trailing}}` | Page trailing slot | The same page file |
| `{{book}}` | Book id from the route | The route path |
| `{{label}}` | Escaped book label | `layout/books.json` |
| `{{icon}}` | Escaped book icon name | `layout/books.json` |
| `{{home}}` | Relative link to the book index | Computed from the route |
| `{{root}}` | Relative prefix to the notes root | Computed from the route |
| `{{navigation}}` | Path trail and the book index menu | Compiler derives ancestors from real routes. `books.json` supplies menu labels |
| `{{pathPicker}}` | Path-picker script tag (shared `js/path-picker.js`, generated `js/path-manifest.json`, current route) | Compiler derives the inventory from real routes. `books.json` supplies book labels |
| `{{mainClass}}` | Class for the page type | Page type in page metadata. Class strings live in `scripts/build-books.mjs` |
| `{{deployCommit}}` | Preserved footer commit, or `local` | Deployment footer injection, not lesson sources |
| `{{deploySubject}}` | Preserved footer subject markup, or empty | Deployment footer injection, not lesson sources |

`books.json` supplies book labels and icons.
The compiler calculates relative links from the output route.
The compiler maps page types to the existing classes for overviews, complete chapters, maps, sections, and summaries.
A page cannot supply its own header or secondary chapter row.
No book has a switch for secondary navigation.

The top bar shows an inline chevron trail in place of the flat book links.
The current page is bold text, not a link.
The trail is path-only: it has no separate Books control and no Question bank control.
The landing page opens the multi-book question bank. Each book’s **Practice** tile opens that book’s categories.
All books links to the landing page, and chapter ancestors link to their chapter index.
On wide screens the Book segment is the menu trigger on each book page, including when it is the current page.
Its label is Book N, with no extra word and no down arrow.
The menu lists every real book index route from `books.json`, including the current book.
A chapter index is a contents page. Its cards open that chapter’s section pages, and the trail and path picker continue to those pages.
Sections and summaries are leaves, and no chapter or section sibling menu exists.
At 560px and below, the middle of the trail shows the book and, for lessons, its chapter in one disclosure.
This control keeps every ancestor route and book index reachable without JavaScript.
The path nav keeps overflow visible, so the Book 6 mobile head slot cannot clip the menus.

A fzf-like path picker opens from the mobile book and chapter path or with Cmd+/ on macOS and Ctrl+/ on Windows.
It starts inside the current chapter, lets a reader choose an ancestor to widen the scope or a child to narrow it, and searches within the chosen scope.
The picker reads the generated `notes/js/path-manifest.json` inventory, so it can only offer routes the compiler derived from real published pages.
It never renumbers sections or adds a page level; the existing path-only trail remains the no-JavaScript fallback.

Book 5 Chapter 1 keeps its book-local section numbers, 1.1–1.3, in kickers, map cards, and chain links.
The trail leaf repeats the section number each page's kicker displays, so it matches the section card a reader clicked.
The compiler rejects a section page whose kicker does not show `Section N.N`.
Route filenames stay unchanged.

For lessons, Book 6 and Book 9 keep their own `notes.css` and `p2n.css` design sheets in the `head` slots.
Other books’ lessons load the shared `notes/css/notes.css`; every one of them except Book 3 also loads its own `book.css`.
Those sheets give the `.hud-label` words on a moving figure dark ink and a white backing. Book 4 leaves out the backing, so its labels sit on the white drawing. A chapter sheet that changes the ink or the backing must keep the two readable together. After such a change, serve the notes locally, open them in the browser and run `chrome-devtools-axi run < paper2notes/scripts/label-contrast.browser.mjs`. One run reads every book at laptop and phone width.

Five sheets style exam-trap titles (`.trap h3`): `notes/css/notes.css`, `book.css` in Books 4 and 8, and `p2n.css` in Books 6 and 9. Change all five together. With the notes served locally and open in the browser, run `chrome-devtools-axi run < paper2notes/scripts/trap-titles.browser.mjs` to check every summary at laptop and phone widths.

The compiler preserves the existing deployment footer value when rebuilding a generated file.
The arrangement and component files own shared markup outside the main page.

## Inventory of generation and publication paths

| Path | Existing role | Integration |
| --- | --- | --- |
| `notes/book*/**/*.html` | Static student pages, previously authored with copied shells | Generated output for every published book route |
| `notes/js/path-manifest.json` | Generated path-picker inventory (one node per book, chapter, section, and summary) | Compiler derives it from real routes; the picker reads it at runtime |
| `notes/qb/bookN.html` | One Question Bank per book | Generated from `practice.html`, the shared shell and book metadata, outside the lesson manifest |
| `notes/js/practice-images.json` | Generated list of public question images and approved publisher answer scans | The compiler matches images by source and question, not staging flags |
| `notes/qb/data/electives.json` | Generated catalog for both question bank grids | `scripts/render-elective-practice.mjs` uses the same selections and navigation as the lesson quizzes |
| `scripts/build-books.mjs` | Book compiler | Generates pages and all three JSON files together. `--check` rejects stale outputs |
| `scripts/checks/ci-check.mjs` | Links, shared assets, anchors, protected text, publication checks | Adds output freshness and layout regression tests |
| `deploy/cloudrun/deploy.sh` | Footer injection, Docker build, Cloud Run publication | Compiles book sources before footer injection |
| `deploy/cloudrun/Dockerfile` | Static nginx image with footer fallback and DSE aliases | Compiles pages before [publishing linked passages](../deploy/cloudrun/README.md) |
| `.github/workflows/deploy-notes.yml` | Main-branch publication | Also triggers for layout sources and compiler changes |
| `scripts/build/inject-commit-footer.mjs` | Deployment metadata | Keeps ownership of footer values after compilation |
| `scripts/build/sync-dse.sh` | Mirrors question assets into local-only paths | Does not generate book HTML; unchanged |
| `paper2db/pipeline` and staging scripts | Questions, crops, keys, and section data | Do not generate book HTML; unchanged |
| `scripts/audit/` | Reads notes and generates separate audit artifacts | Continues reading generated routes; unchanged |
| `notes/_source/` | Ignored intake material | Not a source for the public document shell |
| `notes/_source/book1-dse/build_snapshot.py` | Generates question crops, PDFs, and Book 1 `js/quiz-data.js` data | Does not generate book HTML; unchanged by the layout compiler |
| `notes/index.html`, `notes/qb/index.html`, `notes/dse/` | Landing page, question bank and DSE assets | The compiler does not write these paths. [Practice](#in-book-practice) reads public data and images from `qb/` and `dse/`. |

The tracked intake script produces question assets and Book 1 quiz data, not document shells.
No tracked script generated the old book document shells.
The compiler therefore replaces the hand-authored source layer rather than adding a browser-time workaround.
The nginx deployment still serves static files at unchanged addresses.

## Coverage

| Book | Overview | Complete chapter | Chapter map | Section | Summary | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 0 | 4 | 14 | 4 | 23 |
| 2 | 1 | 0 | 10 | 42 | 10 | 63 |
| 3 | 1 | 0 | 7 | 26 | 7 | 41 |
| 4 | 1 | 0 | 8 | 15 | 8 | 32 |
| 5 | 1 | 0 | 3 | 8 | 3 | 15 |
| 6 | 1 | 0 | 4 | 12 | 4 | 21 |
| 7 | 1 | 0 | 3 | 9 | 3 | 16 |
| 8 | 1 | 0 | 4 | 10 | 4 | 19 |
| 9 | 1 | 0 | 3 | 10 | 3 | 17 |
| **Total** | **9** | **0** | **46** | **146** | **46** | **247** |

The regression tests resolve every stylesheet and script in the generated routes, so a page that points at a missing asset fails.
The original `data-notes-export` slot marks the lesson tool row. Those pages still load `js/checks.js` for concept checks, not for chapter downloads.
They rebuild Book 6 and Book 9 lesson pages with their own design sheets and check every stylesheet resolves.
They enumerate actual routes rather than relying on this table.
They verify source/output parity and one component edit reaching every route.
They check lesson bytes, script bytes, and links in the source against the migration contract.
For contents pages, they check parameter hashes and the compiled links and scripts, which are not present in the source slots.
They check anchor IDs in the generated pages against that same contract.
Overviews contain a link to [practice](#in-book-practice), not its filter IDs or scripts.
Every book route loads `css/chapter-pdf.css`. The compiler replaces the old single-page print button with two native links to the [chapter editions](../print/README.md).
On overviews, the plain page downloads notes only and the checked page adds a final key. Both sit beside the chapter link, which still sets the tile height.
Maps, sections and summaries show two chapter PDF icons. On chapter maps, both icons share the title row at the upper right, including on phones. The edition name appears next to the control on hover or keyboard focus, and the accessible name still names the chapter and edition. The links work without JavaScript once the PDFs are built.
Use `node --test paper2notes/scripts/chapter-pdf.test.mjs` to check the edition targets across all routes.
With the [print build’s Python packages and Chromium](../print/README.md#local-build), run `python paper2notes/scripts/chapter-pdf-hover.browser.py` to check the painted bounds at both widths. The hovered edition takes precedence over a keyboard-focused one, even on another chapter card.
Run `chrome-devtools-axi run < paper2notes/scripts/chapter-pdf.browser.mjs` at 1280×800 and 390×844 on an overview, a chapter map and a lesson.
The overview check measures icon placement and checks the Question Bank destination. On phones, the map check keeps the icons beside the title, and the lesson check opens and closes the topic fan and verifies its links.
At 620px or below, tap the bottom-right list button, hover or use Enter. Choose a labelled topic to move to its section. Escape closes the fan.

### Powers in lessons

Set powers with KaTeX in formulas, or use raised characters or `<sup>` in short inline notation. For plain-text labels and canvas readouts, use superscript characters such as `10⁻⁶` rather than a caret. With the local notes site open, run `chrome-devtools-axi run < paper2notes/scripts/lesson-powers.browser.mjs` to audit lesson and summary text and exercise the sound-intensity ladder and orbital-period answer.

### Quick-check explanations

Use ordinary paragraphs for short answers, an ordered list for a sequence or a `table.reason-table` with column headers and row headings to compare cases.
Keep these inside the hidden `.model` or `.explain`, never in the prompt. For longer plain explanations the compiler splits sentences outside math and inline markup. It groups consecutive bold option labels like `<b>A</b>` and `<b>C</b>` into a comparison table.
For lesson multiple-choice checks, **Answer first** keeps every untried choice available after a miss. On success it shows the checked choice and its explanation. **Other choices** pairs alternatives with labelled corrections from the `Option` table, including shared corrections. **Retry** closes the solution and restores the choices. Do not repeat an option letter in a separate result banner.

Use `data-summary` on the check for a short plain-text reason when the detailed solution lives behind **Show answer** or a single static SVG figure. In the solved view, **Show working** opens the original model. For a static figure with a summary, the figure button opens the full paragraph and chart together. Animated figures keep their live controls at the linked lesson anchor.

Longer calculations keep the step controls and **Show all**. The keyed edition prints the full authored steps and tables without controls or the web-only summary. The notes-only edition never loads the answer file.
Run `chrome-devtools-axi run < paper2notes/scripts/check-reasoning.browser.mjs` against a local site at both viewport sizes to check step navigation, figures, comparisons and retries.

### Lesson preservation

The ID comparison excludes generated elective quizzes. `scripts/elective-practice.test.mjs` checks their question IDs and order separately.
The byte comparisons ignore only empty-line whitespace and whitespace at slot boundaries.
Book 2 chapter indexes are contents pages. Each former idea is a section page in that chapter directory, and the goals stay on the first section and repeat in the summary.
Each former Book 2 `quiz.html` address redirects to that chapter’s `summary.html` in `deploy/cloudrun/nginx.conf`.
Lesson-local subsections remain inside a section’s `content` slot; they are not separate routes.

Browser review uses one representative for every existing book/page-type pair.
That means 35 representative routes, each captured before and after at 1280×800 and 390×844.
This visual sample does not prove complete visual or interaction coverage.
The route-level tests cover all 247 published book routes.

## In-book practice

Edit `practice.html` for the shared [Practice by category](../../README.md#practice-by-category) view at `notes/qb/book1.html` through `notes/qb/book9.html`.
The compiler resolves `{{book}}`, `{{label}}`, `{{icon}}`, `{{practiceBooks}}` and `{{bankLinks}}` in this file.
`{{practiceBooks}}` groups the numbered book destinations into Core and Electives and marks the current book.
`{{bankLinks}}` scopes the bank to the book, with separate past-paper and publisher counts for electives.
Existing overview bookmarks ending in `#practice` redirect to the matching page and retain `?source=qb`.
Only the nine Question Bank category pages load `css/book-practice.css` and `js/book-practice.mjs`.
The bank and practice share `css/question-browser.css` and `js/book-practice-controls.mjs` for filters, paging and trimming publisher scans to their `practice_rows`.
The path navigation, lesson decks and `/qb/` selection controls stay independent.

[`book-practice-data.mjs`](../notes/js/book-practice-data.mjs) defines the category and source labels and the `BOOK_PRACTICE` mapping.
It maps publisher labels and DSE sections independently. Publisher labels E1–E4 do not identify DSE sections.
Its `chapterTitles` names each publisher chapter in the bank’s chapter list and on practice cards, without a book number. A publisher chapter can cover several lessons or use a different chapter number.
DSE questions appear once per relevant book, including books matching a secondary topic.
Books 6–9 retain their Paper 2 links and separate [elective lesson quizzes](../../docs/elective-exam-practice.md).
The category browser does not import those quizzes or their publisher images.

See [local preview](../../docs/public-crops-gcs.md#local-developer-preview) for offline builds and how to fetch elective images.

The browser reads publisher metadata from `notes/qb/data/qb_full_index.json`, not the full questions or solutions.
For books with DSE sections it also reads `dse_mc.json`, `dse_lq.json` and `dse_sections.json` from the same directory.
The compiler selects images from the [approved public assets](../../docs/public-crops-gcs.md#storage-coverage-vs-approved-public-website-build) for `notes/js/practice-images.json`. Every approved publisher question and answer scan carries manifest `practice_rows` display bounds, which also qualify answer scans for **Check answer**.
All 46 publisher banks are deployed. Book 2 `PHY12031101` and `PHY12103109` are withheld until their incomplete source diagrams are restored. Browsers keep a scan for seven days, so a scan that replaces a published one gets a `?v=<sha256>` address; its manifest entry names the old file in `replaces_sha256`. For DSE, the compiler prefers question-bank images and uses lesson images when needed.
Category pages follow the protected-text rules even when images fail to load. They do not show item IDs or fall back to catalog previews, worked-answer text or commentary.
For Paper 1 multiple choice, `dse_mc.json` reserves `correctOption` and `percentage` for official results from 2012–2025.
The question bank reads those fields and ignores `derivedOption`. Keep `correctOption` null when no official key exists.
For papers without official keys, `derivedOption` requires agreement between the answer store and an existing public lesson quiz.
Only the category browser uses this field for [answer labels](../../README.md#practice-by-category) on cards with question images.
The nginx configuration serves `.mjs` files as JavaScript.

Run `node --test paper2notes/scripts/book-practice.test.mjs paper2notes/scripts/build-books.test.mjs paper2notes/scripts/chapter-presentation.test.mjs`.
Run `node --test --test-name-pattern='nginx serves both practice modules' paper2notes/scripts/public-crops.test.mjs` for module delivery.
The tests check source identity, book mappings, published paths, filters and lesson preservation.

Run `chrome-devtools-axi run < paper2notes/scripts/question-bank.browser.mjs` at both viewport sizes, as below, to check the question bank’s totals, chapter list, paging and publisher scans for all nine books.
Run `NOTES_URL=http://127.0.0.1:8000 python3 paper2notes/scripts/question-bank-toggle.browser.py` with Playwright and Chromium to check that each row’s header opens and closes it by mouse, touch and keyboard, in both sources of all nine books. It needs no images.

For answer labels, [serve the notes locally with the approved images](../../docs/public-crops-gcs.md#local-developer-preview).
Run these commands from the repository root to check the question bank and Book 1:

```sh
chrome-devtools-axi open http://127.0.0.1:8000/
chrome-devtools-axi emulate --viewport 1280x800x1
chrome-devtools-axi run < paper2notes/scripts/book-practice-answers.browser.mjs
chrome-devtools-axi emulate --viewport 390x844x1,mobile,touch
chrome-devtools-axi run < paper2notes/scripts/book-practice-answers.browser.mjs
```

## Work the original layout migration left out

The original layout migration excluded audit reports, mock exams, answer corrections, question-bank tooling and crop generation.
See [pull request #108](https://github.com/yeungsinchun/paper2everything/pull/108) for that separate work.

## Existing validation exceptions

The merged stack deleted the Book 6 and Book 9 copies of shared assets but left 13 pages pointing at them.
This migration repoints those pages at `../../js/checks.js`, `../../js/math.js`, and `../../vendor/katex/…`.
Only the `head` and `scripts` slots change; lesson content is untouched.
These 13 routes therefore differ from the merged stack output, and the migration contract records their new script hashes, links, and stylesheets.
The merged stack also deleted the Book 6 and Book 9 design sheets whose figure and stage rules those pages used.
This migration restores `notes/book6/css/{notes,p2n}.css` and `notes/book9/css/{notes,p2n}.css` and points those pages at them.
Those pages load `p2n-shell.css`, the book `notes.css`, the book `p2n.css`, and the shared KaTeX where the page has maths.
The four sheets are a deliberate exception to the shared-asset rule, and `ci-check.mjs` recognizes only those four book-level sheets and Book 6 or Book 9 links to them.
The Book 6 and Book 9 `book.css` files are gone because those pages no longer load them.
The two book `p2n.css` sheets also carry the shared `details.worked` summary and `worked-body` rules, because the migrated lesson markup uses that disclosure.
Book 1 loads the shared `notes/js/checks.js` alongside `notes/book1/js/quiz-data.js` (updated by `notes/_source/book1-dse/build_snapshot.py`) and keeps no per-book `checks.js` copy.
The quiz audit passes with no page problems and no disagreements between shipped quiz keys and the answer store.
The pull request records the exact validation results and browser coverage separately.
Browser comparison also finds existing mobile autoscaling on Book 5's first chapter summary.
Its layout viewport becomes 442×957 CSS pixels on the 390×844 device viewport, before and after this change.
The PNG captures still contain exactly 390×844 pixels.
The browser checks compare behavior at both widths and find no changed behavior.
The browser checks also fetch and parse all 247 routes without navigation or anchor failures.
The original migration checks intercepted the browser print call. The [print build](../print/README.md) now verifies the actual chapter PDFs separately.
