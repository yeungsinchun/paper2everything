# Inline explanations from notes

## Intent and actual behavior

Readers open corresponding notes without leaving the question screen.
Each rendered QB card, DSE card, and chapter DSE slide has an explanation control.
A mapped card's closed control reads **Explain with notes ▾**. Its open control reads **Hide notes ▴**.
The count under that control reads **1 linked passage** or **2 linked passages**.
An unmapped card keeps the control visible and disabled, with the label and title **No notes linked yet**.
That disabled state means no verified reference is mapped. It is not a claim that the notes lack the concept.
The shared chapter runtime adds the same control to each DSE slide.

Opening a mapped card shows **Notes explanation** beside **Close notes**.
The panel highlights only the active passage's recorded sentences.
When a question has more than one passage, chips name them, such as **1 · Nuclear fission**, and the line **Passage 1 of 2** names the active one.
Choosing a chip, or pressing an arrow key on a chip, replaces the active passage. Inactive passages are not shown and are not highlighted.
One passage hides the chips.
Each active passage links to its original, unique notes anchor in a new tab through **Open full notes ↗**.
A question can reference up to eight passages across different pages or sections.

At 900 pixels or wider, the open card splits into two equal columns: the question, footer, and control stay on the left, and the notes sit on the right.
Narrower screens stack the notes under the question.
The panel does not force a height or an inner scrollbar.
Close notes, Hide notes, and Escape close the panel and restore focus to the explanation control.
Each opening refreshes the count. If the mapping disappears, the panel reports **No notes linked yet** and clears the count.
Closing then disables the button and moves focus to its containing control.
The panel exposes its expanded state, region name, and loading status to assistive software.
While passages load, the open region reads **Checking linked notes…**. **Close notes** stays available.
If the notes service fails, the region reads **Notes could not load. Close notes and try again.**
Print styles hide the interaction and restore the normal QB card layout.
Existing question exports omit these panels.

The mechanism ships with two verified references: QB `PHY15033101` and DSE MC 2018 Q31.
Corpus coverage belongs to the separate coverage task.
This interface does not generate notes, infer mappings, or call a model.

## What a verified reference records

A reference is stored only after a direct review of the published question crop against the notes page:
the crop's question was compared with the highlighted notes sentences, and the notes anchor was opened to confirm the text.
The two stored references are the complete reviewed set.
Each `source` field names the crop file and its SHA-256, and points at the review below.
No mapping comes from a classification label, a chapter match, or a practice-slide placement.
A bulk pass built that way was rejected and removed, because some panels showed a passage from a different topic.
`tier: verified` therefore means that direct crop-to-notes comparison, not a worked solution of the question.
A reader still has to apply the definition to the numbers in the question.
One record cites two passages, because the DSE question contrasts the fission definition with the chain reaction.

## Sources and inventory

The deployed `/qb/` reads these tracked serving inputs:

- `paper2notes/notes/qb/data/dse_mc.json`: 573 records.
- `paper2notes/notes/qb/data/dse_lq.json`: 170 records.
- `paper2notes/notes/qb/data/qb_book5.json`: 246 records.

The page limits each filtered render to 400 DSE cards and 300 QB cards.
Its initial render contains 646 cards, not the complete source inventory.
These counts describe serving inputs, not verified explanation coverage.
The static chapter decks also consume the shared `notes/js/checks.js` runtime.

The live check used `https://paper2notes-152505675251.asia-east2.run.app/qb/` through `chrome-devtools-axi`.
Its deployed footer reported commit `5e525c`; it had no explanation buttons.
Local HTML footers retain older source metadata; they do not identify a new deployment.

## One canonical store and one producer

Authored teaching references live only in `paper2db/metadata/pointers/notes.json`.
Its `schema` field names the format `paper2db.notes-pointer.v1`.
The producer's `validate_store` function is the single owner of that format: field names, identities, tiers, ranges and size limits.
No separate schema document repeats those rules, so they cannot drift from the executable validator.
The existing answer-pointer schema and its QB/DSE stores remain unchanged.
Answer locations and suggested audit locations do not establish teaching references.

Each question record contains `corpus`, `item_id`, and `passages`.
QB identifiers retain their canonical `PHY...` value.
DSE identifiers use `dse-mc-<year>-<number>` or `dse-lq-<year>-q<number>`.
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
Passages have at most 12,000 UTF-16 code units.
Each passage has one to 32 highlights.
The conservative sentence policy accepts complete sentences ending in `.`, `!`, or `?`.
It rejects ambiguous mathematical or quoted boundaries rather than guessing.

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

The existing anchor validator calls the same producer with `--check` for `notes.json`.
It continues to validate other pointer files against the answer-pointer contract.
`--check` writes no projection and rejects stale, missing, or unsafe targets.
Both publication and `--check` reject any passage without a verified tier and review evidence.
No second normalizer or authored mapping store exists.

## Extraction and browser checks

Extraction inserts spaces around block elements and collapses ECMAScript whitespace.
It excludes scripts, styles, templates, controls, canvases, SVG, navigation, summaries, and explicitly hidden content.
It also excludes question decks, concept checks, visual labels, and `.tag` chips such as "Definition".
An anchor inside an excluded ancestor cannot supply a passage.
The browser mirrors these rules against an inert parsed document.

The browser fetches the projection and current source with cache bypass and bounded requests.
Cards and slides rendered together share one index request. Each later filter starts a new request, even if an earlier request is still pending.
The browser counts and displays only verified mappings. It checks paths, anchor uniqueness, current text, hashes, and sentence ranges before rendering.
It renders text nodes and `mark` elements, never source HTML.
Passages are then typeset with the notes' own KaTeX auto-render settings, so `\(...\)` and `\[...\]` appear as they do on the notes page.
Typesetting runs on the generated nodes; the checked text and hashes stay the published strings.
An outdated request cannot reopen or replace a closed panel.

Malformed HTML can produce different trees in Python and the browser.
The browser rejects a reference when its extracted text differs from the published text.
Tests cover this conservative rejection, rather than assuming parser equivalence for malformed HTML.

The panel distinguishes a disabled unmapped control, unavailable services, stale passages, and unsafe references.
A rejected passage shows no excerpt. In a multi-passage record its chip stays in place and the active view reads **Passage 2 could not be verified.**
A record whose only passage fails reads **This notes reference could not be verified.**
These states do not assert that the corresponding concept is absent from the notes.

## Serving and local preview

The generated projection is `paper2notes/notes/question-notes/passages.json`.
Its schema identifier is `paper2notes.question-notes.v1`.
Git ignores this output; it is not another authored store.

Generate it before starting a local preview:

```sh
python3 paper2notes/scripts/publish-notes-passages.py
python3 -m http.server --directory paper2notes/notes 8000
```

Validate references without writing serving data:

```sh
python3 paper2notes/scripts/publish-notes-passages.py --check
```

The publisher also accepts `--store`, `--notes-root`, and `--out`.
Use those options for isolated fixtures instead of modifying the canonical store.
Chapter previews also require the existing local DSE crop setup described in project guidance.

The Cloud Run image generates the projection in a Python build stage, and the final image carries the generated JSON rather than the canonical store or Python tooling.
`paper2notes/deploy/cloudrun/README.md` owns the build context, the `.mjs` MIME type, the deploy workflow triggers and the build command.

## Example reviews

The two references below are the whole store.
Each was reviewed against the published question crop in full detail, and each is the model for any later reference.
Neither is a human sign-off or a full-question solution.
Each canonical `source` field names the crop and its SHA-256; the passage record names the notes block.
The notes hashes independently detect changes to every referenced teaching passage.

### QB PHY15033101

The crop shows a plutonium nucleus producing krypton and xenon nuclei.
Part (a)(ii) asks whether the reaction is fission or fusion.
`book5/ch03-nuclear-energy/27-1.html#fission-def-1` defines fission as a heavy nucleus splitting into lighter nuclei.
The highlighted definition supports that distinction directly.
The surrounding neutron-bombardment sentence supplies relevant context.
This passage does not solve conservation calculations, mass comparison, or power-generation advantages and disadvantages.

Reviewed crop: `paper2notes/notes/qb/crops/qb/PHY15033101.webp`.
SHA-256: `1015506329aa0bbf94a76d2d04c1e3b3c8accbf89d01d353d121efb39efa2c83`.

### DSE MC 2018 Q31

The crop asks which listed nuclear reactions can support a chain reaction.
It contrasts a fusion reaction with neutron-induced uranium and plutonium fission reactions.
`fission-def-1` supplies the fission distinction.
`chain-def-1` explains how neutrons emitted by one fission trigger subsequent fissions.
Both anchors exist in the same 27.1 page, in different teaching sections.
The two highlighted sentences explain the relevant mechanism without importing an answer crop.
They do not claim to replace the complete question or official marking scheme.

Reviewed crop: `paper2notes/notes/qb/crops/dse-mc/2018_q31.webp`.
SHA-256: `87c179ddabbac237febd2a0483cd7fc99b1bb6b19fd9f12eb3c0aa0ac2f5725c`.

## Behavioral tests and limitations

Run producer, browser-independent consumer, and validator integration tests:

```sh
python3 -m unittest discover -s paper2notes/scripts -p 'test_publish_notes_passages.py' -v
node --test paper2notes/scripts/question-notes.test.mjs paper2notes/scripts/question-notes-lint.test.mjs
```

Run `python3 paper2notes/scripts/question-notes-loading.browser.py` with `chrome-devtools-axi` on PATH.
Its local server delays the explanation module or math files while the browser filters and selects questions in both grids.
The test checks current and refiltered cards after the server returns the files or reports a failure.

Serve the repository root to run the other browser tests through `chrome-devtools-axi`:

```sh
python3 paper2notes/scripts/publish-notes-passages.py
python3 -m http.server 8768 --bind 127.0.0.1
chrome-devtools-axi open http://127.0.0.1:8768/paper2notes/notes/qb/
chrome-devtools-axi eval 'async () => (await import("/paper2notes/scripts/question-notes.browser.mjs")).run()'
chrome-devtools-axi open http://127.0.0.1:8768/paper2notes/notes/book5/ch03-nuclear-energy/27-1.html
chrome-devtools-axi eval 'async () => (await import("/paper2notes/scripts/question-notes-chapter.browser.mjs")).run()'
node paper2notes/scripts/question-notes-focus.browser.mjs http://127.0.0.1:8768
```

`test_reviewed_references_resolve_against_real_notes` publishes the whole canonical store and requires every passage to be available,
so a stale hash or a moved anchor in any mapped record fails the unit suite.
The QB browser test uses the real serving projection for positive cases.
It substitutes page-local fetch responses only for negative and injection tests.
The chapter test checks grading, navigation, focus, and export behavior.
To check print visibility, open an explanation on each page (`qb/` and `book5/ch03-nuclear-energy/27-1.html`).
In Chrome DevTools, select **Rendering → Emulate CSS media type → print**.
Run `await import('/paper2notes/scripts/question-notes-chapter.browser.mjs').then(m => m.checkPrint())` in the console on each page.
The check requires print media and reports the number of hidden controls.
The focus test sends browser key presses on QB cards and chapter slides.
It checks chip activation with Enter, Space, click, and all arrow directions, followed by Escape and restored toggle focus.
These tests are not a full-corpus correspondence audit or a screen-reader certification.
They do not verify physical printer output.

These commands do not exercise the Docker build stage.
The deploy workflow runs that stage; `paper2notes/deploy/cloudrun/README.md` owns the build.
No repository workflow runs the tests above, so run them deliberately.

`ci-check.mjs` and `quiz-audit.mjs` report pre-existing failures unrelated to this feature.
Compare a run against the base commit before attributing a finding to the question-to-notes change.
