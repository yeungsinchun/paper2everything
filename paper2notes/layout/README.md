# Book layout sources

## Source and output

The compiler uses Node.js built-ins only.
It reads `book.html`, `components/*.html`, `practice.html`, `books.json`, and `pages/book*/**/*.html`.
It also reads the public crop manifest and the list of deployed publisher banks.
It writes the same routes under `../notes/`, plus `notes/js/path-manifest.json` and `notes/js/practice-images.json`.
It does not write `book.html`, component files, or page sources.
The output contains complete HTML and works without JavaScript for navigation and notes.
The compiler never inserts or hides navigation at browser runtime.
The compiler inserts the generated-file notice only into generated pages.

Each page starts with JSON metadata inside a `page` comment.
The metadata names its title and page type.
The remaining comments delimit four raw HTML slots:

- `head`: book accents, optional chapter styles, KaTeX styles, and page-specific styles.
- `content`: the unchanged contents of the main page, including lesson-local subsections and idea links.
- `scripts`: scripts after the main page, in their original order.
- `trailing`: existing comments after the document.

## Editable components

Each editable file starts with `<!-- source: <name>. Edit this file. The compiler does not generate this file. -->`.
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
It does not scan lesson text, so braces in a lesson stay literal.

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
Question bank stays reachable from the landing page card.
All books links to the landing page, and chapter ancestors link to their chapter index.
The Book segment is the menu trigger on every page type, including when it is the current page.
Its label is Book N, with no extra word and no down arrow.
The menu lists every real book index route from `books.json`, including the current book.
Complete chapters, including Book 2 chapters, end at the chapter level.
Sections and summaries are leaves, and no chapter or section sibling menu exists.
At 560px and below, the trail shows its first and last segments.
The ellipsis disclosure keeps every hidden ancestor route and every book index reachable without JavaScript.
The path nav keeps overflow visible, so the Book 6 mobile head slot cannot clip the menus.

A fzf-like path picker opens from the mobile ellipsis or with Cmd+/ on macOS and Ctrl+/ on Windows.
It starts inside the current chapter, lets a reader choose an ancestor to widen the scope or a child to narrow it, and searches within the chosen scope.
The picker reads the generated `notes/js/path-manifest.json` inventory, so it can only offer routes the compiler derived from real published pages.
It never renumbers sections or adds a page level; the existing path-only trail remains the no-JavaScript fallback.

Book 5 Chapter 1 keeps its book-local section numbers, 1.1–1.3, in kickers, map cards, and chain links.
The trail leaf repeats the section number each page's kicker displays, so it matches the section card a reader clicked.
The compiler rejects a section page whose kicker does not show `Section N.N`.
Route filenames stay unchanged.

Book 6 and Book 9 keep their own `notes.css` and `p2n.css` design sheets, which their `head` slots load.
Every other book loads the shared `notes/css/notes.css`; every one of them except Book 3 also loads its own `book.css`.
The compiler preserves the existing deployment footer value when rebuilding a generated file.
The arrangement and component files own shared markup outside the main page.

## Inventory of generation and publication paths

| Path | Existing role | Integration |
| --- | --- | --- |
| `notes/book*/**/*.html` | Static student pages, previously authored with copied shells | Generated output for every published book route |
| `notes/js/path-manifest.json` | Generated path-picker inventory (one node per book, chapter, section, and summary) | Compiler derives it from real routes; the picker reads it at runtime |
| `notes/js/practice-images.json` | Generated list of public question images | The compiler matches images by source and question, not staging flags |
| `scripts/build-books.mjs` | New authoritative compiler | Reads the arrangement, shared components, and explicit page slots |
| `scripts/checks/ci-check.mjs` | Links, shared assets, anchors, protected text, publication checks | Adds output freshness and layout regression tests |
| `deploy/cloudrun/deploy.sh` | Footer injection, Docker build, Cloud Run publication | Compiles book sources before footer injection |
| `deploy/cloudrun/Dockerfile` | Static nginx image with footer fallback and DSE aliases | Compiles sources in a Node stage, then copies static output |
| `.github/workflows/deploy-notes.yml` | Main-branch publication | Also triggers for layout sources and compiler changes |
| `scripts/build/inject-commit-footer.mjs` | Deployment metadata | Keeps ownership of footer values after compilation |
| `scripts/build/sync-dse.sh` | Mirrors question assets into local-only paths | Does not generate book HTML; unchanged |
| `paper2db/pipeline` and staging scripts | Questions, crops, keys, and section data | Do not generate book HTML; unchanged |
| `scripts/audit/` | Reads notes and generates separate audit artifacts | Continues reading generated routes; unchanged |
| `notes/_source/` | Ignored intake material | Not a source for the public document shell |
| `notes/_source/book1-dse/build_snapshot.py` | Generates question crops, PDFs, and legacy Book 1 key data | Does not generate book HTML; unchanged and not run |
| `notes/index.html`, `notes/qb/`, `notes/dse/` | Non-book landing pages and question applications | Outside the book layout contract; unchanged |

The tracked intake script produces question assets and legacy key data, not document shells.
No tracked script generated the old book document shells.
The compiler therefore replaces the hand-authored source layer rather than adding a browser-time workaround.
The nginx deployment still serves static files at unchanged addresses.

## Coverage

| Book | Overview | Complete chapter | Chapter map | Section | Summary | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1 | 0 | 4 | 14 | 4 | 23 |
| 2 | 1 | 10 | 0 | 0 | 0 | 11 |
| 3 | 1 | 0 | 7 | 26 | 7 | 41 |
| 4 | 1 | 0 | 8 | 15 | 8 | 32 |
| 5 | 1 | 0 | 3 | 8 | 3 | 15 |
| 6 | 1 | 0 | 4 | 12 | 4 | 21 |
| 7 | 1 | 0 | 3 | 9 | 3 | 16 |
| 8 | 1 | 0 | 4 | 10 | 4 | 19 |
| 9 | 1 | 0 | 3 | 10 | 3 | 17 |
| **Total** | **9** | **10** | **36** | **104** | **36** | **195** |

The regression tests resolve every stylesheet and script in the generated routes, so a page that points at a missing asset fails.
They also check that every page with an export button loads the shared `js/checks.js`.
They rebuild Book 6 and Book 9 lesson pages with their own design sheets and check every stylesheet resolves.
They enumerate actual routes rather than relying on this table.
They verify source/output parity and one component edit reaching every route.
They compare lesson bytes, script bytes, anchor IDs, and lesson links against the migration contract.
The byte comparisons ignore only empty-line whitespace and whitespace at slot boundaries.
Book 2 keeps its existing complete chapter structure.
Lesson-local subsections remain inside the `content` slot; they are not separate routes.

Browser review uses one representative for every existing book/page-type pair.
That means 34 representative routes, each captured before and after at 1280×800 and 390×844.
This visual sample does not prove complete visual or interaction coverage.
The route-level tests cover all 195 published book routes.

## In-book practice

`practice.html` owns the shared practice section for all nine book overviews.
The compiler adds a shortcut under the book title and places practice below the chapter cards.
Only overviews load `css/book-practice.css` and `js/book-practice.mjs`.
The path navigation, lesson decks and existing `/qb/` selection controls stay independent.

The book list marks the current book beside the categories and results.
The categories name Multiple choice, Short questions, Long questions and Reading questions.
DSE cards identify the year, practice paper or sample paper.
Choosing a DSE topic or paper limits results to DSE.
Search matches words literally in category, source, chapter, paper and topic labels. It ignores case and does not correct typos.

`notes/js/book-practice-data.mjs` maps the two sources independently:

| Notes book | Publisher labels | DSE sections in this view |
| --- | --- | --- |
| 1 | 1 | 1–4 |
| 2 | 2 | 5–12 |
| 3 | 3A, 3B | 13–19 |
| 4 | 4 | 20–24 |
| 5 | 5 | 25–27 |
| 6–9 | E1–E4 respectively | None |

DSE questions appear once per relevant book, including books matching a secondary topic.
Publisher labels E1–E4 do not identify DSE sections.

The overview uses `qb_full_index.json` for publisher metadata, not the full questions or solutions.
The compiler selects question images from `assets/public-crops.manifest.json` for `notes/js/practice-images.json`.
Only deployed publisher banks qualify. DSE cards use the public question bank or lesson images, including Book 5 sample papers.
Cards without images show an unavailable message. The overview does not display item IDs, previews, worked answers or commentary.
The DSE multiple-choice catalog follows the answer store for official papers through 2025.
For papers without official keys, it includes only matching options that existing public lesson decks already use.
The overview shows key metadata only for DSE multiple-choice questions with images.
The nginx configuration serves `.mjs` files as JavaScript.

Run `node --test paper2notes/scripts/book-practice.test.mjs paper2notes/scripts/build-books.test.mjs paper2notes/scripts/chapter-presentation.test.mjs`.
Run `node --test --test-name-pattern='nginx serves both practice modules' paper2notes/scripts/public-crops.test.mjs` for module delivery.
The tests check source identity, book mappings, published paths, filters and lesson preservation.

## Work the original layout migration left out

This branch changes the book layout only, so five pieces of related work stay out:

- Audit-gap brief work. It produces audit artifacts, so it is not layout work.
- Mock exams. They are separate content, not layout work.
- Answer corrections. They change question data, not the page layout.
- Question-bank harness changes. The question bank sits outside the book layout, so this branch leaves it alone.
- Generated question crops. They are pipeline output that the layout does not read.

That work lives on the separate open pull request https://github.com/yeungsinchun/paper2everything/pull/108.
This branch does not import it and does not change that pull request.

## Existing validation exceptions

The merged stack deleted the Book 6 and Book 9 copies of shared assets but left 13 pages pointing at them.
This migration repoints those pages at `../../js/checks.js`, `../../js/math.js`, and `../../vendor/katex/…`.
Only the `head` and `scripts` slots change; lesson content is untouched.
These 13 routes therefore differ from the merged stack output, and the migration contract records their new script hashes, links, and stylesheets.
The merged stack also deleted the Book 6 and Book 9 design sheets whose figure and stage rules those pages used.
This migration restores `notes/book6/css/{notes,p2n}.css` and `notes/book9/css/{notes,p2n}.css` and points those pages at them.
Those pages load `p2n-shell.css`, the book `notes.css`, the book `p2n.css`, and the shared KaTeX where the page has maths.
The four sheets are a deliberate exception to the shared-asset rule. The current `ci-check.mjs` flags those files and chapter links to the book copies of `notes.css`.
The Book 6 and Book 9 `book.css` files are gone because those pages no longer load them.
The two book `p2n.css` sheets also carry the shared `details.worked` summary and `worked-body` rules, because the migrated lesson markup uses that disclosure.
The site check also flags the copied `js/checks.js` that Book 1 keeps and `notes/_source/book1-dse/build_snapshot.py` reads.
The quiz audit reports no page problems and two disagreements between Book 1 quiz keys and the answer store.
The pull request records the exact validation results and browser coverage separately.
Browser comparison also finds existing mobile autoscaling on Book 5's first chapter summary.
Its layout viewport becomes 442×957 CSS pixels on the 390×844 device viewport, before and after this change.
The PNG captures still contain exactly 390×844 pixels.
The browser checks compare behavior at both widths and find no changed behavior.
The browser checks also fetch and parse all 195 routes without navigation or anchor failures.
Export checks intercept the print call and apply existing print CSS rules.
They do not test PDF pagination or every assistive-technology workflow.
Do not describe the existing site and quiz checks as passing.
