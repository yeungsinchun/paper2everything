# Anchor ids

Rules are enforced by `scripts/checks/anchor-lint.mjs` (called from `scripts/checks/ci-check.mjs`).

- `ids.lock.json` — ids each page has published. A locked id that disappears fails CI unless renamed via `moves.json`. Refresh with `node paper2notes/scripts/checks/anchor-lint.mjs --write-lock` (additive; never drops ids).
- `moves.json` — `{"moves": [{"page": "book5/ch03-nuclear-energy/27-2.html", "from": "old-id", "to": "new-id"}]}`; `to` must exist on the page (chains are followed). A split that moves an id onto a new page cannot use this file. Remove that id from the old page’s lock entry and record it on the new page.

Always on, for every deployed page: answer-bearing blocks (`.check`, `.def`, `.eq`, `.worked`, `figure.fig`, `table.notes`, `section.idea`, `section.lo-quiz`, `.tf-item`, `[data-answer]`) must carry an id; ids must be unique per page and never positional (`eq-3`, `block7`, `42`) — name the block by what it teaches (`missing-mass-eq-1`).

In `paper2db/metadata/pointers/`, the anchor check sends `notes.json` to the [passage publisher](../../docs/QUESTION_NOTES.md#one-canonical-store-and-one-producer) for validation.
It checks every other JSON file independently against `paper2db.answer-pointer.v1`.
