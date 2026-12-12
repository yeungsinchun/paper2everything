# Exam practice for Books 6–9

The [book compiler](../paper2notes/layout/README.md#source-and-output) builds both lesson quizzes and the question bank catalog from the same reviewed inputs.
Edit the inputs, not `paper2notes/notes/qb/data/electives.json` or the generated pages.

## Where to edit

- Edit and [validate Paper 2 topics and lesson routes](../paper2db/metadata/p2/README.md#validation) in `paper2db/metadata/p2/`. The renderer uses each primary topic's routes. It takes the union of reviewed related routes for cross-topic questions. It keeps uncertain and boundary notices, and leaves `2018-B-MC-2.8` unclassified in the bank only.
- Follow the [image delivery contract](public-crops-gcs.md) for Paper 2 scans. Both question sources use chapter names and routes from book navigation.
- `paper2notes/practice/electives.json` selects the reviewed publisher questions and their lessons. A question can serve multiple lessons. A lesson's `note` applies only to its publisher long questions. The [inventory checks](../paper2notes/scripts/elective-practice.test.mjs) count distinct questions separately from lesson placements.
- Git tracks approved publisher WebP files under `paper2notes/notes/practice/electives/crops/`. The builder verifies their hashes and rejects extra files under `practice/electives/`. Use the approved supplement without the intake footer, not the earlier source image. Do not import the remaining staging banks. Compare source hashes with `paper2db/metadata/qb-catalog/crop-sha256.json`.
- Only lessons use publisher multiple-choice keys. The bank omits those keys but links to reviewed publisher long-question answers. Keep incomplete-question notices separate from answer notices.
- `paper2notes/practice/verified-mc-keys.json` contains only existing Section B keys for 2012–2025. The builder assigns each approved key to its question. Lessons and the bank use that same key. All other Paper 2 MC items remain ungraded.
- `2015-B-LQ-structured` lacks the ground-state energy level in part (d)(iii). The verified `2023-B-MC-2.1` scan clips the bottom of option D. Both questions carry notices. Do not reconstruct missing content.

## Rebuild and check

Run `node paper2notes/scripts/build-books.mjs` after editing the sources. Check the generated files with `node paper2notes/scripts/build-books.mjs --check`. Run `node --test paper2notes/scripts/build-books.test.mjs paper2notes/scripts/elective-practice.test.mjs paper2notes/scripts/public-crops.test.mjs`.

For browser checks, place the pre-change copy under `.lavish/elective-practice/before/paper2notes/notes/`.
[Fetch the approved crops](public-crops-gcs.md#local-developer-preview) and make the Book 1 `_local/dse` paths resolve in both copies.
Serve the repository root on `127.0.0.1:18641`. Run `node paper2notes/scripts/check-elective-browser.mjs` with `chrome-devtools-axi` on PATH.
It checks both links on every elective chapter map, lesson navigation, grading, disclosures, bank filters, image decoding and Book 1 at both widths.
The export check inspects the question sheet before printing, not PDF pagination.
See the [optional loading checks](QUESTION_NOTES.md#behavioral-tests-and-limitations) for delayed modules and styles.
