# Elective exam practice

## Difference reproduced before implementation

I opened the production Book 1 reference and Book 8 Section 1.1 with chrome-devtools-axi.
Both pages use the section lesson format.

Reference: https://paper2notes-152505675251.asia-east2.run.app/book1/ch01-temperature-and-heat-transfer/1-1.html

- `section#mc-quiz.section-dse.lo-quiz[data-quiz="mc"]` contains two `.quiz-slide` articles.
- Their captions identify PP/1 MC and 2026/2 MC.
- `#mc-quiz-heading` says “Check the goals”.
- `#mc-quiz [data-quiz-choice]` matches eight buttons, four per question.
- `#mc-quiz .quiz-status` initially says “1 of 2”.
- `#mc-quiz [data-quiz-prev]` and `[data-quiz-next]` provide navigation.
- `section#lq-quiz[data-quiz="lq"]` contains one slide, 2013/2 LQ.
- `#lq-quiz-heading` says “Long questions”.
- `#lq-quiz .quiz-status` initially says “1 of 1”.
- Both sections show scans through `figure.dse-paper img`.
- Both headers link the section PDF and chapter PDF.

Elective comparison: https://paper2notes-152505675251.asia-east2.run.app/book8/ch01-lighting/1-1.html

- `section[data-quiz]` matches zero elements.
- `#mc-quiz` and `#lq-quiz` do not exist.
- No exam-practice scan, answer buttons, progress status, navigation, or question PDF links exist.
- The headings end at “Energy-saving devices”.
- The next-page link follows that lesson section.
- Inline concept checks exist, but they are not the reference page's exam-practice sections.

The landing page identifies Books 6–9 as electives.
The 15 existing “Check the goals” MC headings occur only in Books 1 and 5.
The resolved label decision renames those headings and uses “Multiple Choice” for the new elective sections.
The rename leaves unrelated goal labels alone.

## Implementation and source limits

All 41 elective lessons use the existing quiz surface.
The reviewed question-bank set contributes **82 MC placements and 40 LQ placements**.
Those placements represent **120 distinct QB questions: 82 MC and 38 LQ**.
Two LQ questions serve more than one related section.

The approved Atomic World set adds **128 MC and 16 LQ** to the question bank.
It covers English Paper 2 Section B from 2012–2026 and the sample.
Each set has eight MC and one LQ.
All 128 MC scans keep the printed A–D choices, including figures.
They omit only the separate response marks.
Book 7 shows all **128 MC and 16 LQ** from that set across its nine lessons.
The three cross-topic questions have multiple verified lesson placements, giving **131 MC and 17 LQ placements**.
The 2016 MC 2.2 links to Sections 1.2 and 3.1 for light and matter waves.
The 2025 LQ Q.2 links to Sections 1.2 and 2.3 for photoemission and hydrogen transitions.
Sample MC B7 links to Sections 1.2, 2.2 and 3.1 for photons, spectra and matter waves.
Both sources remain separate under Past papers and Question-bank sets in `/qb/`.
Each classified card links to its matching lessons.

**No section lacks both MC and LQ sources.**
**One section lacks an LQ source: Book 6 Section 1.2, Celestial bodies.**
That page renders a plain statement that no long-question source exists for this section yet.
It renders no LQ practice section, no empty deck, and no invented item.
Its MC deck works normally.
No other elective section is in that state.
The mapping notes below identify questions that also use material from another section.

Books 6, 8 and 9 use only the reviewed QB set.
This change does not publish other Paper 2 reviews.
Book 7 labels HKDSE and QB questions separately in each deck and in the question-sheet export.
The export includes both parts of the one split DSE question.

The [elective catalog](../paper2notes/notes/qb/data/electives.json) supplies shared crop paths and lesson mappings.
Do not add another DSE copy to the core Paper 1 stores.
The `atomic-world:mc` and `atomic-world:lq` slots expand inside the existing Book 7 decks at build time.
The local review record holds source and crop provenance outside the served tree.
I compared the 128 MC images, 17 LQ image parts and 14 schemes pixel by pixel with the accepted 170-page PDF.
The site restores the clipped baseline of option D for 2023 question 2.1 from its source page.
The 2015 LQ Q.2 scan omits the ground-state energy level in part (d)(iii).
The original question page was unavailable for this correction.
The question bank, lesson and question-sheet export mark the missing diagram content instead of reconstructing it.
The accepted PDF has SHA-256 `be86df2e3ce425d82973012c7d6705ce556af1fcdffb9ba10d220e509981462b`.
The original files, local PDFs and boards remain unchanged.

The shared quiz script reads each verified key from its slide's `data-quiz-answer` attribute.
The QB corpus supplies QB keys.
The site uses **112 DSE MC keys and 14 LQ schemes** from 2012–2025.
The approved 2019 and 2020 schemes are included.
No verified scheme is available for 2026 or the sample.
Across those two sets, 16 MC questions are ungraded and two LQ questions show a missing-scheme notice.
LQ decks reveal the available scheme on request and never add MC answer buttons.
The new practice sections use their lesson topic instead of showing an invented learning-objective label, “LO 0”.

The reviewed mapping lives in `paper2notes/practice/electives.json`.
It records the source files, page numbers, keys, crop rectangles, and content hashes.
The source items live in `paper2db/qb-web-ui-staging/qb/items/QB_E*.json`.
The published scans live in `paper2notes/notes/practice/electives/crops/`.
I removed parser labels and white outer margins from the existing source images.
I saved each crop as WebP without changing its retained pixels.
Pixel comparison verifies all 158 published images against their recorded source rectangles.
Three scans split their parser headers across page breaks.
I checked all 120 question headers before removing them.
I changed no source corpus files and added no extraction or classification pipeline.

The QB slides and cards mark the missing diagram for `PHY16011121` and unreadable option C for `PHY16021122`.
Those two slides do not accept answers.
The `PHY18023106` answer shows the reviewed source supplement and notes three missing equations.
Three other QB schemes mark malformed symbols.
Two stems mark blank Chinese terms; the English is intact.

I rebuilt the generated pages from `paper2notes/layout/pages/`.
I updated the recorded page checks for the intended changes.
Those checks still cover every route, existing anchor, script, stylesheet, and lesson link.

## Counts on every affected page

These counts describe exam-practice questions, not inline concept checks.
Overview, map, and summary pages link to practice rather than containing question slides.

| Page under `paper2notes/notes/` | MC | LQ |
| --- | ---: | ---: |
| `book1/ch01-temperature-and-heat-transfer/1-1.html` | 2 | 1 |
| `book1/ch01-temperature-and-heat-transfer/1-2.html` | 2 | 0 |
| `book1/ch01-temperature-and-heat-transfer/1-3.html` | 4 | 1 |
| `book1/ch01-temperature-and-heat-transfer/1-4.html` | 3 | 1 |
| `book1/ch02-heat-capacity/2-1.html` | 1 | 2 |
| `book1/ch02-heat-capacity/2-2.html` | 3 | 2 |
| `book1/ch02-heat-capacity/2-3.html` | 7 | 4 |
| `book5/ch01-radiation-and-radioactivity/25-1.html` | 2 | 2 |
| `book5/ch01-radiation-and-radioactivity/25-2.html` | 9 | 8 |
| `book5/ch01-radiation-and-radioactivity/25-3.html` | 8 | 1 |
| `book5/ch02-rate-of-decay-and-uses-of-radionuclides/26-1.html` | 14 | 7 |
| `book5/ch02-rate-of-decay-and-uses-of-radionuclides/26-2.html` | 3 | 7 |
| `book5/ch02-rate-of-decay-and-uses-of-radionuclides/26-3.html` | 2 | 3 |
| `book5/ch03-nuclear-energy/27-1.html` | 5 | 3 |
| `book5/ch03-nuclear-energy/27-2.html` | 8 | 3 |
| `book6/ch01-a-cosmic-journey/1-1.html` | 2 | 1 |
| `book6/ch01-a-cosmic-journey/1-2.html` | 2 | 0 |
| `book6/ch01-a-cosmic-journey/index.html` | 0 | 0 |
| `book6/ch02-modelling-the-universe/2-1.html` | 2 | 1 |
| `book6/ch02-modelling-the-universe/2-2.html` | 2 | 1 |
| `book6/ch02-modelling-the-universe/2-3.html` | 2 | 1 |
| `book6/ch02-modelling-the-universe/index.html` | 0 | 0 |
| `book6/ch03-orbital-motions-under-gravity/3-1.html` | 2 | 1 |
| `book6/ch03-orbital-motions-under-gravity/3-2.html` | 2 | 1 |
| `book6/ch03-orbital-motions-under-gravity/3-3.html` | 2 | 1 |
| `book6/ch03-orbital-motions-under-gravity/3-4.html` | 2 | 1 |
| `book6/ch03-orbital-motions-under-gravity/index.html` | 0 | 0 |
| `book6/ch04-starlight-messengers-from-the-stars/4-1.html` | 2 | 1 |
| `book6/ch04-starlight-messengers-from-the-stars/4-2.html` | 2 | 1 |
| `book6/ch04-starlight-messengers-from-the-stars/4-3.html` | 2 | 1 |
| `book6/ch04-starlight-messengers-from-the-stars/index.html` | 0 | 0 |
| `book6/index.html` | 0 | 0 |
| `book7/ch01-photoelectric-effect/1-1.html` | 11 | 5 |
| `book7/ch01-photoelectric-effect/1-2.html` | 17 | 3 |
| `book7/ch01-photoelectric-effect/index.html` | 0 | 0 |
| `book7/ch02-atomic-models-and-spectra/2-1.html` | 18 | 1 |
| `book7/ch02-atomic-models-and-spectra/2-2.html` | 23 | 1 |
| `book7/ch02-atomic-models-and-spectra/2-3.html` | 20 | 10 |
| `book7/ch02-atomic-models-and-spectra/index.html` | 0 | 0 |
| `book7/ch03-nanotechnology/3-1.html` | 15 | 1 |
| `book7/ch03-nanotechnology/3-2.html` | 24 | 3 |
| `book7/ch03-nanotechnology/3-3.html` | 13 | 1 |
| `book7/ch03-nanotechnology/3-4.html` | 8 | 1 |
| `book7/ch03-nanotechnology/index.html` | 0 | 0 |
| `book7/ch03-nanotechnology/summary.html` | 0 | 0 |
| `book8/ch01-lighting/1-1.html` | 2 | 1 |
| `book8/ch01-lighting/1-2.html` | 2 | 1 |
| `book8/ch01-lighting/1-3.html` | 2 | 1 |
| `book8/ch02-cooking-and-air-conditioning/2-1.html` | 2 | 1 |
| `book8/ch02-cooking-and-air-conditioning/2-2.html` | 2 | 1 |
| `book8/ch03-buildings-and-transportation/3-1.html` | 2 | 1 |
| `book8/ch03-buildings-and-transportation/3-2.html` | 2 | 1 |
| `book8/ch04-different-sources-of-energy/4-1.html` | 2 | 1 |
| `book8/ch04-different-sources-of-energy/4-2.html` | 2 | 1 |
| `book8/ch04-different-sources-of-energy/4-3.html` | 2 | 1 |
| `book8/index.html` | 0 | 0 |
| `book9/ch01-vision-and-hearing/1-1.html` | 2 | 1 |
| `book9/ch01-vision-and-hearing/1-2.html` | 2 | 1 |
| `book9/ch01-vision-and-hearing/index.html` | 0 | 0 |
| `book9/ch02-non-ionizing-medical-imaging/2-1.html` | 2 | 1 |
| `book9/ch02-non-ionizing-medical-imaging/2-2.html` | 2 | 1 |
| `book9/ch02-non-ionizing-medical-imaging/2-3.html` | 2 | 1 |
| `book9/ch02-non-ionizing-medical-imaging/index.html` | 0 | 0 |
| `book9/ch03-ionizing-medical-imaging/3-1.html` | 2 | 1 |
| `book9/ch03-ionizing-medical-imaging/3-2.html` | 2 | 1 |
| `book9/ch03-ionizing-medical-imaging/3-3.html` | 2 | 1 |
| `book9/ch03-ionizing-medical-imaging/3-4.html` | 2 | 1 |
| `book9/ch03-ionizing-medical-imaging/3-5.html` | 2 | 1 |
| `book9/ch03-ionizing-medical-imaging/index.html` | 0 | 0 |
| `book9/index.html` | 0 | 0 |

Book 7's counts combine QB and DSE. Each lesson has 2 QB MC and 1 QB LQ.
The other lessons use QB only. All 41 elective lessons show **208 MC and 55 LQ placements** in total.

## Reviewed QB mappings

The item records supply the original bank, document, page numbers, and hashes for every identifier below.

| Lesson | MC source identifiers | LQ source identifiers | Scope note |
| --- | --- | --- | --- |
| `book6/ch01-a-cosmic-journey/1-1.html` | `PHY16011107`, `PHY16011111` | `PHY16033106` | The long question also uses stellar parallax from Section 4.1. Focus here on distance units in part (b). |
| `book6/ch01-a-cosmic-journey/1-2.html` | `PHY16011109`, `PHY16011116` | No source | No long-question source exists for this section yet. Multiple-choice practice is available above. |
| `book6/ch02-modelling-the-universe/2-1.html` | `PHY16011121`, `PHY16011123` | `PHY16013104` | Focus on apparent planetary motion in part (a). The remaining parts compare the models in Sections 2.2–2.3. |
| `book6/ch02-modelling-the-universe/2-2.html` | `PHY16011101`, `PHY16011124` | `PHY16013102` | The long question also uses Galileo’s observations from Section 2.3. |
| `book6/ch02-modelling-the-universe/2-3.html` | `PHY16011104`, `PHY16011126` | `PHY16013103` | — |
| `book6/ch03-orbital-motions-under-gravity/3-1.html` | `PHY16021108`, `PHY16021109` | `PHY16023113` | — |
| `book6/ch03-orbital-motions-under-gravity/3-2.html` | `PHY16021122`, `PHY16021130` | `PHY16023105` | — |
| `book6/ch03-orbital-motions-under-gravity/3-3.html` | `PHY16021118`, `PHY16021145` | `PHY16023109` | — |
| `book6/ch03-orbital-motions-under-gravity/3-4.html` | `PHY16021102`, `PHY16021134` | `PHY16023106` | — |
| `book6/ch04-starlight-messengers-from-the-stars/4-1.html` | `PHY16031105`, `PHY16031111` | `PHY16033106` | — |
| `book6/ch04-starlight-messengers-from-the-stars/4-2.html` | `PHY16031106`, `PHY16031117` | `PHY16033104` | — |
| `book6/ch04-starlight-messengers-from-the-stars/4-3.html` | `PHY16031101`, `PHY16031103` | `PHY16033108` | — |
| `book7/ch01-photoelectric-effect/1-1.html` | `PHY17011101`, `PHY17011121` | `PHY17013103` | — |
| `book7/ch01-photoelectric-effect/1-2.html` | `PHY17011120`, `PHY17011128` | `PHY17013110` | — |
| `book7/ch02-atomic-models-and-spectra/2-1.html` | `PHY17021101`, `PHY17021107` | `PHY17023103` | — |
| `book7/ch02-atomic-models-and-spectra/2-2.html` | `PHY17021111`, `PHY17021124` | `PHY17023117` | — |
| `book7/ch02-atomic-models-and-spectra/2-3.html` | `PHY17021109`, `PHY17021125` | `PHY17023107` | — |
| `book7/ch03-nanotechnology/3-1.html` | `PHY17021113`, `PHY17021130` | `PHY17033101` | The long question also applies matter waves to the microscopes in Section 3.2. |
| `book7/ch03-nanotechnology/3-2.html` | `PHY17031108`, `PHY17031114` | `PHY17033105` | — |
| `book7/ch03-nanotechnology/3-3.html` | `PHY17031112`, `PHY17031113` | `PHY17033103` | — |
| `book7/ch03-nanotechnology/3-4.html` | `PHY17031104`, `PHY17031117` | `PHY17033104` | — |
| `book8/ch01-lighting/1-1.html` | `PHY18011120`, `PHY18011124` | `PHY18013105` | The long question applies end-use efficiency in part (b). It also uses cooking methods from Section 2.1. |
| `book8/ch01-lighting/1-2.html` | `PHY18021101`, `PHY18021105` | `PHY18023104` | The long question also includes illumination calculations from Section 1.3. |
| `book8/ch01-lighting/1-3.html` | `PHY18021109`, `PHY18021113` | `PHY18023106` | — |
| `book8/ch02-cooking-and-air-conditioning/2-1.html` | `PHY18011101`, `PHY18011104` | `PHY18013103` | — |
| `book8/ch02-cooking-and-air-conditioning/2-2.html` | `PHY18011102`, `PHY18011107` | `PHY18013101` | — |
| `book8/ch03-buildings-and-transportation/3-1.html` | `PHY18031107`, `PHY18031113` | `PHY18033102` | — |
| `book8/ch03-buildings-and-transportation/3-2.html` | `PHY18031106`, `PHY18031110` | `PHY18033101` | — |
| `book8/ch04-different-sources-of-energy/4-1.html` | `PHY18041110`, `PHY18041111` | `PHY18043102` | Focus on electricity generation and energy conversion in part (a). Later parts extend to hydroelectric power in Section 4.2. |
| `book8/ch04-different-sources-of-energy/4-2.html` | `PHY18041101`, `PHY18041102` | `PHY18043103` | — |
| `book8/ch04-different-sources-of-energy/4-3.html` | `PHY18041114`, `PHY18041127` | `PHY18043105` | — |
| `book9/ch01-vision-and-hearing/1-1.html` | `PHY19011111`, `PHY19011112` | `PHY19013106` | — |
| `book9/ch01-vision-and-hearing/1-2.html` | `PHY19021111`, `PHY19021114` | `PHY19023104` | — |
| `book9/ch02-non-ionizing-medical-imaging/2-1.html` | `PHY19031116`, `PHY19031118` | `PHY19033112` | The long question compares X-ray and ultrasound imaging. Detailed methods follow in Sections 2.2 and 3.1. |
| `book9/ch02-non-ionizing-medical-imaging/2-2.html` | `PHY19021110`, `PHY19021123` | `PHY19023105` | — |
| `book9/ch02-non-ionizing-medical-imaging/2-3.html` | `PHY19011115`, `PHY19011119` | `PHY19013102` | — |
| `book9/ch03-ionizing-medical-imaging/3-1.html` | `PHY19031101`, `PHY19031110` | `PHY19033108` | — |
| `book9/ch03-ionizing-medical-imaging/3-2.html` | `PHY19031107`, `PHY19031117` | `PHY19033105` | — |
| `book9/ch03-ionizing-medical-imaging/3-3.html` | `PHY19031102`, `PHY19031109` | `PHY19033102` | — |
| `book9/ch03-ionizing-medical-imaging/3-4.html` | `PHY19031119`, `PHY19031135` | `PHY19033106` | — |
| `book9/ch03-ionizing-medical-imaging/3-5.html` | `PHY19031115`, `PHY19031122` | `PHY19033112` | — |

## Validation

- Build: `node paper2notes/scripts/build-books.mjs` passes for all 195 routes.
- Layout, chapter structure and catalog tests pass: `node --test paper2notes/scripts/build-books.test.mjs paper2notes/scripts/chapter-presentation.test.mjs paper2notes/scripts/path-picker.test.mjs`.
- Source-image comparison: all 158 published images exactly match their recorded source rectangles.
- Protected-text check: `node paper2notes/scripts/checks/leak-check.mjs` passes, with 1190 numeric-overlap warnings.
- Structural check: `node paper2notes/scripts/checks/ci-check.mjs` reports the same 34 shared asset issues as `origin/main`, in Books 1, 6 and 9.
- Quiz audit: `node paper2notes/scripts/checks/quiz-audit.mjs` reports zero page problems and two existing answer-store disagreements.
- The existing disagreements are `dse-mc-2013-1` (page key A, store B) and `dse-mc-2021-3` (page key A, store C).
- Browser driver: all 41 elective lessons pass at 1280×800 and 390×844.
- Browser checks cover image loading, grading, saved answers, navigation, LQ disclosures, and question-sheet export.
- The question-bank browser checks cover both source filters, full-size crop links, scheme links, lesson links, and separate selection counts.
- On the one gap page the browser checks also require the plain statement and the absence of an LQ deck.
- The layout tests require an LQ heading and deck only where the manifest lists LQ sources, and the gap statement where it lists none.
- Book 1 regression: question identifiers, counts, PDF links, navigation, and existing answer behavior match before and after.
- Book 1 still reports “Answer key not available for this paper” on the first practice item, before and after.

Run the browser driver with `node paper2notes/scripts/check-elective-browser.mjs`.
Serve the repository root on port 8641 first.
The driver uses chrome-devtools-axi at both required viewports: 1280×800 and 390×844.
It checks every elective page, grading, navigation, answer disclosures, images, and question-sheet export.
It also compares the Book 1 reference against its saved pre-change page.
Keep that snapshot under `.lavish/elective-practice/before/paper2notes/notes/`.
For this change, the pre-change revision is `dc66fb0c`.
Populate both copies' `_local/dse/{mc,lq}/01/` directories from the tracked DSE snapshot before checking Book 1 images.
The driver requires an empty `SUMMARY.failures` list and returns failure when any browser check fails.
Export checks inspect the generated question sheet and intercept the print call.
They do not verify PDF pagination.

The local before/after board includes every affected page at both widths.
Screenshots and the board remain outside git.
The pull request must attach the screenshots through the forge.
The capture tool may report a missing saved-path message after writing a valid PNG.
I verify the actual file and its exact viewport dimensions before accepting that capture.
