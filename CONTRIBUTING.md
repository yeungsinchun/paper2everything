# Contributing

## UI pull requests

Any PR that changes `paper2notes` UI (HTML/CSS/JS, visuals, animations, stage) must load `.agents/skills/paper2everything-ui-screenshot/SKILL.md` before launch.
Before/after screenshots at **BOTH** laptop **1280×800** and mobile **390×844** for each changed visual (one before/after pair per size, same URL/scroll position/viewport per pair) are required in the PR body, attached via `gh --attach` (or browser drag-drop) so they render inline as `https://github.com/user-attachments/assets/...` URLs - one-size-only is incomplete and fails review (see the skill §3/§7). UI demo/walkthrough video, if any, must also be recorded at both sizes and attached inline via `gh --attach` unless the change is provably invisible at one size (see `.agents/skills/paper2everything-pr-video/SKILL.md` §5.1/§6). Use `chrome-devtools-axi` (or `lavish-axi` for Lavish boards) at both viewports.

## Crop pull requests

Any PR that adds, removes, or changes crops (question, figure, table or answer crops, DSE or QB) — including `paper2notes/assets/public-crops.manifest.json`, `paper2notes/notes/qb/crops/**`, `paper2notes/notes/dse/**`, or `paper2db` pipeline outputs (`tests/sections/**`, `intermediate/**`, `qb-web-ui-staging/**`) — must load `.agents/skills/paper2everything-crop-screenshot/SKILL.md` before launch.
Representative PNG screenshots (before/after grid or sample where a crop changed, sample of new crops where added, at readable resolution, uploaded as GitHub file attachments so they render inline) are required in the PR body — see the skill's checklist (section 7). PRs that include a video must also follow `.agents/skills/paper2everything-pr-video/SKILL.md` for inline video via attachment upload.

## Dev preview

Book pages are generated from `paper2notes/layout/`; rebuild after editing its sources (`paper2notes/layout/README.md` owns the generation contract).

Follow the [preview steps](README.md#quick-start) to build the pages and enable **Explain with notes**.
Open [Book 2, Chapter 1](http://localhost:8000/book2/ch01-position-and-displacement/) to check a chapter.

See `AGENTS.md` for the `paper2notes` / `paper2db` / `paper2mock` map and `paper2notes/README.md` for the audit harness.

## CI

```bash
node paper2notes/scripts/checks/ci-check.mjs
node paper2notes/scripts/checks/quiz-audit.mjs
```
