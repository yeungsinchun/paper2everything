# Inline explanations from notes

## Intent and actual behavior

Readers open corresponding notes without leaving the question screen.
Both question grids support filtering and selection even if the explanation module or math files load late or fail.
Tap or click a question row’s header to see the scan and the notes control.
When the module loads, it adds one control to each current row and each row that later filters or pages display.
Chapter slides for past papers and publisher questions use the same optional module.
A mapped card's closed control reads **Explain with notes ▾**. Its open control reads **Hide notes ▴**.
The control shows the number of linked passages, for example **1 linked passage** or **2 linked passages**.
An unmapped card keeps the control visible and disabled, with the label and title **No notes linked yet**.
That disabled state means no verified reference is mapped. It is not a claim that the notes lack the concept.
If the initial lookup fails, **Explain with notes** stays available so the reader can retry.

Choosing **Explain with notes** shows **Notes explanation** beside **Close notes**.
The panel highlights only the active passage's recorded sentences.
When a question has more than one passage, chips name them, such as **1 · Nuclear fission**, and the line **Passage 1 of 2** names the active one.
Choosing a chip, or pressing an arrow key on a chip, replaces the active passage. Inactive passages are not shown and are not highlighted.
One passage hides the chips.
Each active passage links to its original, unique notes anchor in a new tab through **Open full notes ↗**.
A question can reference passages across different pages or sections.

At 900 pixels or wider, the open card or chapter slide splits into two equal columns.
The question and controls stay on the left. The notes appear on the right.
Narrower screens stack the notes under the question.
The panel does not force a height or an inner scrollbar.
Opening the panel moves focus to **Close notes** and lets the browser scroll it into view.
**Close notes**, **Hide notes**, and Escape return focus to the explanation control.
Escape also works after Shift+Tab moves focus back to **Hide notes**.
Each opening refreshes the count. If the mapping disappears, the panel reports **No notes linked yet** and clears the count.
Closing then disables the button and moves focus to its containing control.
The panel exposes its expanded state, region name, and loading status to assistive software.
While passages load, the open region reads **Checking linked notes…**. **Close notes** stays available.
If the index or chapter request fails, the panel reads **Notes could not load. Close notes and try again.**
Print styles hide the interaction and restore the normal QB card layout.
Existing question exports omit these panels.

See the [example reviews](#example-reviews) for the scope of the linked explanations.
This interface does not generate notes, infer mappings, or call a model.

## What a verified reference records

A reference is stored only after a direct review of the published question crop against the notes page:
the crop's question was compared with the highlighted notes sentences, and the notes anchor was opened to confirm the text.
Each `source` field names the crop file and its SHA-256 hash and points to the review below.
No mapping comes from a classification label, a chapter match, or a practice-slide placement.
A bulk pass built that way was rejected and removed, because some panels showed a passage from a different topic.
`tier: verified` therefore means that direct crop-to-notes comparison, not a worked solution of the question.
A reader still has to apply the definition to the numbers in the question.
One record cites two passages, because the DSE question contrasts the fission definition with the chain reaction.

## Sources and inventory

The [question bank script](../paper2notes/notes/qb/js/qb.js) loads both grids, including the [elective catalog](elective-exam-practice.md).
Each source pages through its own matches. Neither the visible rows nor the search totals measure verified explanation coverage.
Use the [reviewed references](../paper2db/metadata/pointers/notes.json) to identify linked questions.

## One canonical store and one producer

Authored teaching references live only in `paper2db/metadata/pointers/notes.json`.
Its `schema` field names the format `paper2db.notes-pointer.v1`.
The [publisher](../paper2notes/scripts/publish-notes-passages.py) defines the format and size limits in `validate_store`, `extract` and `check_ranges`.
The existing answer-pointer schema and its QB/DSE stores remain unchanged.
Answer locations and suggested audit locations do not establish teaching references.

Each question record contains `corpus`, `item_id`, and `passages`.
Publisher slides use the `PHY...` part of `qb-mc-PHY...` or `qb-lq-PHY...` to match bank cards.
Paper 2 identifiers do not match the current notes reference format. Lesson links never substitute for verified references.
Paper 1 identifiers use `dse-mc-<year>-<number>` or `dse-lq-<year>-q<number>`.
The UI normalizes older chapter LQ identifiers without the `q`.
Sample years `pp` and `sap` remain supported identities.

Each passage contains these fields:

- `page`: a relative book HTML path under `paper2notes/notes/`.
- `anchor`: an existing, unique DOM identifier inside `main`.
- `text_sha256`: SHA-256 of normalized plain text encoded as UTF-8.
- `highlights`: ordered, nonoverlapping sentence ranges with exact `quote` values.
- `source`: traceable evidence for conceptual correspondence.
- `tier`: only `verified`, after direct review.

Offsets use zero-based UTF-16 code units with exclusive ends.
Start a highlight at the beginning of the passage or after `.`, `!`, or `?` followed by a space.
End it with one of those marks before a space or the end of the passage.
A decimal point inside a number cannot separate sentences.

`paper2notes/scripts/publish-notes-passages.py` owns extraction and validation.
The coverage task must import this file through Python `importlib`.
The hyphenated filename cannot use a normal Python import statement.

Public producer functions:

- `extract(html: str, anchor: str) -> str`: normalized passage text.
- `text_hash(text: str) -> str`: lowercase SHA-256 of UTF-8 text.
- `utf16_slice(text: str, start: int, end: int) -> str`: strict UTF-16 slicing.
- `check_ranges(text: str, highlights: list[dict]) -> None`: validate sentence ranges.
- `validate_store(store: dict) -> None`: validate canonical structure and identities.
- `publish(store: dict, notes_root: pathlib.Path) -> dict`: build the serving projection.

The producer raises `ValueError` for malformed canonical structure.
It converts invalid passage targets into explicit rejected records during publication.
The publisher keeps review evidence in the authored store and excludes exception details from public records.
Rejected records carry only the page, anchor, hash, tier, and status.
Only available, verified passages contain excerpt text and highlights.

The [anchor check](../paper2notes/anchors/README.md) calls the publisher with `--check` for `notes.json`.
`--check` writes no projection and rejects stale, missing, or unsafe targets.
Both publication and `--check` reject any passage without a verified tier and review evidence.

## Extraction and browser checks

Extraction inserts spaces around block elements and collapses ECMAScript whitespace.
It excludes scripts, styles, templates, controls, canvases, SVG, navigation, summaries, and explicitly hidden content.
It also excludes question decks, concept checks, visual labels, and `.tag` chips such as "Definition".
An anchor inside an excluded ancestor cannot supply a passage.
The browser mirrors these rules against an inert parsed document.

The browser fetches the projection and current source with cache bypass and bounded requests.
Cards and slides with recognized identifiers share one index request per render. A later filter with recognized identifiers starts a new request, even if an earlier request is still pending.
The browser counts and displays only verified mappings. It checks paths, anchor uniqueness, current text, hashes, and sentence ranges before rendering.
It renders text nodes and `mark` elements, never source HTML.
When available, the [shared math script](../paper2notes/notes/js/math.js) typesets passages with the same KaTeX settings as the chapter.
If the math files fail to load, readers still see the passage as text.
Typesetting runs on the generated nodes; the checked text and hashes stay the published strings.
An outdated request cannot reopen or replace a closed panel.

Malformed HTML can produce different trees in Python and the browser.
The browser rejects a reference when its extracted text differs from the published text.
Tests cover this conservative rejection, rather than assuming parser equivalence for malformed HTML.

The panel distinguishes a disabled unmapped control, unavailable services, stale passages, and unsafe references.
A rejected passage shows no excerpt. Its chip stays in place when the question has multiple passages.
For example, selecting a rejected second passage shows **Passage 2 could not be verified.**
If verification rejects the only passage, the panel reads **This notes reference could not be verified.**
These states do not assert that the corresponding concept is absent from the notes.

## Serving and local preview

The generated projection is `paper2notes/notes/question-notes/passages.json`.
Its schema identifier is `paper2notes.question-notes.v1`.
Git ignores this output; it is not another authored store.

Follow the [quick start](../README.md#quick-start) to build pages, generate the index and serve the notes.
Regenerate the index after changing reviewed references or their source pages.

Validate references without writing serving data:

```sh
python3 paper2notes/scripts/publish-notes-passages.py --check
```

The publisher also accepts `--store`, `--notes-root`, and `--out`.
Use those options for isolated fixtures instead of modifying the canonical store.
Follow the [local crop setup](public-crops-gcs.md#local-developer-preview) to display question images on cards and slides.

See the [Cloud Run guide](../paper2notes/deploy/cloudrun/README.md) for production publication and JavaScript module serving.

## Example reviews

These examples show how to compare a published question image with a teaching passage.
Neither review represents human sign-off or a full solution.
See the [reviewed references](../paper2db/metadata/pointers/notes.json) for the exact crops and hashes.

### QB PHY15033101

The crop shows a plutonium nucleus producing krypton and xenon nuclei.
Part (a)(ii) asks whether the reaction is fission or fusion.
`book5/ch03-nuclear-energy/27-1.html#fission-def-1` defines fission as a heavy nucleus splitting into lighter nuclei.
The highlighted definition supports that distinction directly.
The surrounding neutron-bombardment sentence supplies relevant context.
This passage does not solve conservation calculations, mass comparison, or power-generation advantages and disadvantages.

### DSE MC 2018 Q31

The crop asks which listed nuclear reactions can support a chain reaction.
It contrasts a fusion reaction with neutron-induced uranium and plutonium fission reactions.
`fission-def-1` supplies the fission distinction.
`chain-def-1` explains how neutrons emitted by one fission trigger subsequent fissions.
Both anchors exist in the same 27.1 page, in different teaching sections.
The two highlighted sentences explain the relevant mechanism without importing an answer crop.
They do not claim to replace the complete question or official marking scheme.

## Behavioral tests and limitations

Run producer, browser-independent consumer, and validator integration tests:

```sh
python3 -m unittest discover -s paper2notes/scripts -p 'test_publish_notes_passages.py' -v
node --test paper2notes/scripts/question-notes.test.mjs paper2notes/scripts/question-notes-lint.test.mjs
```

Run `python3 paper2notes/scripts/question-notes-loading.browser.py` with `chrome-devtools-axi` on PATH.
Its local server delays the explanation module, its stylesheet or math files while the browser filters and selects questions in both grids.
The test checks current and refiltered cards after the server returns the files or reports a failure.
It also checks both Book 6 Chapter 4 links at desktop and phone widths with browser scroll anchoring off.
Each destination heading must stay visible when the module or stylesheet loads late or fails.

Serve the repository root to run the other browser tests through `chrome-devtools-axi`:

```sh
python3 paper2notes/scripts/publish-notes-passages.py
python3 -m http.server 8768 --bind 127.0.0.1
```

Run these commands in a second terminal from the repository root:

```sh
chrome-devtools-axi open http://127.0.0.1:8768/paper2notes/notes/qb/
chrome-devtools-axi eval 'async () => (await import("/paper2notes/scripts/question-notes.browser.mjs")).run()'
chrome-devtools-axi open http://127.0.0.1:8768/paper2notes/notes/book5/ch03-nuclear-energy/27-1.html
chrome-devtools-axi eval 'async () => (await import("/paper2notes/scripts/question-notes-chapter.browser.mjs")).run()'
node paper2notes/scripts/question-notes-focus.browser.mjs http://127.0.0.1:8768
```

`test_reviewed_references_resolve_against_real_notes` publishes the whole canonical store and requires every passage to be available,
so a stale hash or a moved anchor in any mapped record fails the unit suite.
The QB browser test opens the reviewed examples using the generated index.
It also substitutes responses to check filtering by review status, changed mappings, request failures, text safety and math rendering.
The chapter test checks grading, navigation, focus, and export behavior.
To check print visibility, open an explanation on each page (`qb/` and `book5/ch03-nuclear-energy/27-1.html`).
In Chrome DevTools, select **Rendering → Emulate CSS media type → print**.
Run `await import('/paper2notes/scripts/question-notes-chapter.browser.mjs').then(m => m.checkPrint())` in the console on each page.
The check requires print media and reports the number of hidden controls.
The focus test checks that **Close notes** stays visible on mobile cards and slides, then presses Shift+Tab and Escape.
It checks chip activation with Enter, Space, click, and all arrow directions, followed by Escape and restored toggle focus.
These tests are not a full-corpus correspondence audit or a screen-reader certification.
They do not verify physical printer output.

These commands do not exercise the Docker build stage.
The deploy workflow runs that stage; `paper2notes/deploy/cloudrun/README.md` owns the build.
No repository workflow runs the tests above, so run them deliberately.

`quiz-audit.mjs` may still report pre-existing failures unrelated to this feature.
Compare a run against the base commit before attributing a finding to the question-to-notes change.
