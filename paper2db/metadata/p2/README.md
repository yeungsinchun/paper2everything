# HKDSE Physics Paper 2 (E01–E04 / Sections A–D) classification metadata

Tracked, privacy-safe classification metadata for all four HKDSE Physics Paper 2 electives covering **2012–2026 and the Sample paper** (16 papers × 4 electives × 9 questions = **576 unique questions**: 512 MC + 64 LQ).

Paper 2 metadata lives under `paper2db/metadata/p2/`, completely separate from Paper 1 (`paper2db/metadata/{mc,lq}/`) and publisher question-bank metadata (`paper2db/metadata/qb/`).

## Files

| File | Elective | Paper 2 Section | Book | Questions | Verified crops | Marking schemes |
| --- | --- | --- | --- | ---: | ---: | --- |
| `index.json` | All | A–D | Books 6–9 | 576 (512 MC, 64 LQ) | 603 | E02 partial (14); E01/E03/E04 unverified |
| `e01_astronomy.json` | E01 | Section A | Book 6 | 144 (128 MC, 16 LQ) | 150 (146 question parts + 4 contexts) | Unverified (omitted) |
| `e02_atomic_world.json` | E02 | Section B | Book 7 | 144 (128 MC, 16 LQ) | 159 (145 question parts + 14 schemes) | Verified 2012–2025; 2026 & Sample missing |
| `e03_energy.json` | E03 | Section C | Book 8 | 144 (128 MC, 16 LQ) | 146 (146 question parts) | Unverified (omitted) |
| `e04_medical_physics.json` | E04 | Section D | Book 9 | 144 (128 MC, 16 LQ) | 148 (147 question parts + 1 context) | Unverified (omitted) |

## Preserved classification invariants

- **Identity keys:** Every question, context and scheme record carries `year`, `paper=2`, `lang="en"`, `section` (`A`–`D`), `elective` (`E01`–`E04`), `book` (`6`–`9`), `role` (`question`|`context`|`answer`) and the preserved source `id`. Question records also carry `type` (`mc`|`lq`), `number` and the normalized `YEAR-P2-section.item` `canonical_id`; the validator cross-checks `id`, `label`, `number` and `canonical_id` against each other.
- **Crop integrity without binary duplication:** Every question part, shared context, and verified scheme records the independently verified decoded RGB `image_rgb_sha256`, pixel `width` × `height`, and placement `bounds`. No binary image crops are committed here.
- **Question-level answer availability:** `scheme_available` is true only when the question links a verified answer record through `scheme_id`, so MC questions stay false unless a verified MC key exists. Year-level source evidence lives in `marking_schemes.verified_years`.
- **Explicit uncertainty, boundary, cross-topic, and unclassified preservation:**
  - **E01 (Astronomy):** 15 cross-topic questions (4 MC, 11 LQ), 1 explicit boundary placement (`2014-A-MC-1.8`), related-topic links on questions that draw on a second elective topic, and 4 shared contexts (`2012-A-context-318`, `2014-A-context-414`, `Sample-A-context-385`, `Sample-A-context-94`).
  - **E02 (Atomic World):** 3 cross-topic questions (2 MC, 1 LQ) and 1 preserved `unclassified` question (`2018-B-MC-2.8`) whose own `note` records why it stays unclassified.
  - **E03 (Energy):** 14 cross-topic questions (5 MC, 9 LQ) and 14 explicit `boundary` placements with alternate-topic rationale.
  - **E04 (Medical Physics):** 15 cross-topic questions (8 MC, 7 LQ), 2 explicit `uncertain` placements (`2018-D-MC-4.8`, `2019-D-MC-4.2`), related-topic links on questions that draw on a second elective topic, and 1 shared Sample tissue table (`Sample-D-context-94`).
- **Book 6–9 route alignment:** Every topic's `routes` list maps directly to verified lesson files under `paper2notes/layout/pages/book{6,7,8,9}/`. Cross-topic and unclassified groups keep `routes: []` so multi-concept items are not forced into a single lesson.
- **Private source boundary:** No local filesystem paths, private scan locations, external mirror URLs, or invented cloud bucket URIs appear in tracked metadata.

## Parked website & asset integration dependency

Live rendering of Paper 2 E01–E04 question images inside Books 6–9 and `/qb/` is **explicitly parked** in this branch and depends on:

1. **Main-owned GCS derived-asset delivery contract:** The cloud storage migration remains held; existing `paper2notes-site` hash-addressed buckets have verified `v1/sha256` keys for existing Paper 1 / QB assets, while the proposed published-only managed folder and live derived-asset fetch contract are not yet live on `main`.
2. **Elective UI branch coordination:** Book 6–9 lesson practice decks, elective catalog wiring, and `/qb/` elective views currently live on the separate Atomic World elective integration branch. Keeping this change scoped to `paper2db/metadata/p2/`, its validator, and its tests avoids duplicating Atomic World assets or conflicting with Books 6–9 layout pages prior to the live asset contract.

## Validation

```bash
python3 paper2db/scripts/validate_p2_classifications.py
PYTHONPATH=paper2db python3 -m unittest paper2db/tests/test_p2_classifications.py -v
```
