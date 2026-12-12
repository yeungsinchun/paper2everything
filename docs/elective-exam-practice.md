# Exam practice for Books 6–9

## Reproduction

On the live Book 1 lesson `book1/ch01-temperature-and-heat-transfer/1-1.html`, `#mc-quiz` showed two questions. Its `#mc-quiz-heading` read “Check the goals”. `#lq-quiz` showed one question. Both sections used `.section-dse.lo-quiz`, progress and navigation. On `book7/ch02-atomic-models-and-spectra/2-1.html`, neither selector matched. The chapter index linked only the three lessons and summary.

## Where to edit

- Edit reviewed Paper 2 topics and lesson routes in `paper2db/metadata/p2/`. Run `python3 paper2db/scripts/validate_p2_classifications.py`. The renderer uses each primary topic's routes. It takes the union of reviewed related routes for cross-topic questions. It keeps uncertain and boundary notices, and leaves `2018-B-MC-2.8` unclassified in the bank only.
- Use the [public crop manifest](public-crops-gcs.md) for the 584 question parts and five shared contexts. `paper2Delivery` joins each source ID and part to the verified metadata. Both question sources use chapter names and routes from book navigation. Lesson exports include shared information and all split parts, never answers.
- The reviewed QB subset in `paper2notes/practice/electives.json` contains 82 MC and 38 long questions. Two long questions each serve two lessons. The builder checks all 159 reviewed WebP files, including 38 answers and one supplement. Use the approved supplement without the intake footer, not the earlier source image. Do not import the remaining staging banks. Compare source hashes with `paper2db/metadata/qb-catalog/crop-sha256.json`.
- `paper2notes/practice/verified-mc-keys.json` contains only existing Section B keys for 2012–2025. The builder assigns each approved key to its question. Lessons and the bank use that same key. All other Paper 2 MC items remain ungraded. The build excludes all 14 private scheme images. Reviewed QB disclosures and incomplete-question warnings remain separate.
- `2015-B-LQ-structured` lacks the ground-state energy level in part (d)(iii). The verified `2023-B-MC-2.1` scan clips the bottom of option D. Both questions carry notices. Do not reconstruct missing content.

## Rebuild and check

Run `node paper2notes/scripts/build-books.mjs` after editing the sources. It generates the catalog and the 41 lesson pages together. Run `node --test paper2notes/scripts/build-books.test.mjs paper2notes/scripts/elective-practice.test.mjs paper2notes/scripts/public-crops.test.mjs`.

For browser checks, materialize the approved crops and make the Book 1 `_local/dse` paths resolve in both copies. Place the comparison copy under `.lavish/elective-practice/before/paper2notes/notes/`. Serve the repository root locally on `127.0.0.1:18641`. Run `node paper2notes/scripts/check-elective-browser.mjs`. It checks all 14 chapter links, lesson navigation, grading, disclosures, bank filters, image decoding and Book 1 at both widths. The export check inspects the question sheet before printing, not PDF pagination.
