#!/usr/bin/env node
// Minimal CI check for paper2notes.
//
// When `notes/` does not exist yet (bare `main`), this is a no-op skip.
// Checks Book 5's three chapter indexes, Book 2's ten chapters, Book 4's
// eight chapters, Book 1's four chapters and Book 8's four chapters when
// present, plus in-repo relative links (href/src) that can be resolved on disk
// without a browser, plus shared assets (books link notes/css/notes.css,
// notes/js and notes/vendor and keep no copies, except the reviewed Book 6
// and Book 9 css/{notes,p2n}.css design sheets), plus lavish notes-refactor boards
// (before/after side-by-side and readable prose — enforced only on boards
// carrying the notes-refactor marker; see .agents/skills/paper2everything-lavish-board/SKILL.md),
// plus the deploy-commit footer (muted `deployed commit: <6-char> <subject>` per HTML),
// plus leak-check (notes must not reproduce protected question/answer text;
// see scripts/checks/leak-check.mjs),
// plus anchor ids / moves.json / pointer stores (see scripts/checks/anchor-lint.mjs),
// plus the DSE availability record: every published DSE section must be
// recorded in notes/dse/availability.json with a reason, and every published
// crop must be a question the papers really hold (see
// scripts/checks/dse-availability.mjs).

import { existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { join, dirname, resolve, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runLeakCheck } from "./leak-check.mjs";
import { lintAnchors } from "./anchor-lint.mjs";
import { checkAbsencePanels, checkPage, checkSnapshot, loadAvailability, loadSource, referenceCounts, checkDocumentedReferenceCounts } from "./dse-availability.mjs";
import { manifestPathSet, validateManifest } from "../build/fetch-public-crops.mjs";
import { layoutDir, loadPages } from "../build-books.mjs";
import { checkPublishedEdition, loadPassageEdition } from "../passage-registry.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../..");
const notesDir = join(repoRoot, "notes");
const book5Dir = join(notesDir, "book5");
const book8Dir = join(notesDir, "book8");

const errors = [];

function fail(message) {
  errors.push(message);
}

function isNonEmptyFile(path) {
  return existsSync(path) && statSync(path).isFile() && statSync(path).size > 0;
}

function findChapterDir(prefix) {
  if (!existsSync(book5Dir)) return null;
  const entries = readdirSync(book5Dir, { withFileTypes: true });
  const match = entries.find((e) => e.isDirectory() && e.name.startsWith(prefix));
  return match ? join(book5Dir, match.name) : null;
}

function checkBook5Structure() {
  const bookIndex = join(book5Dir, "index.html");
  if (!isNonEmptyFile(bookIndex)) {
    fail(`Missing or empty book5 index: ${relative(repoRoot, bookIndex)}`);
  }

  for (const prefix of ["ch01-", "ch02-", "ch03-"]) {
    const chapterDir = findChapterDir(prefix);
    if (!chapterDir) {
      fail(`Missing chapter directory matching "${prefix}*" under ${relative(repoRoot, book5Dir)}`);
      continue;
    }
    const chapterIndex = join(chapterDir, "index.html");
    if (!isNonEmptyFile(chapterIndex)) {
      fail(`Missing or empty chapter index: ${relative(repoRoot, chapterIndex)}`);
    }
  }
}

function checkBook2Structure() {
  const book2Dir = join(notesDir, "book2");
  if (!existsSync(book2Dir)) return;
  const bookIndex = join(book2Dir, "index.html");
  if (!isNonEmptyFile(bookIndex)) {
    fail(`Missing or empty book2 index: ${relative(repoRoot, bookIndex)}`);
  }
  const entries = readdirSync(book2Dir, { withFileTypes: true });
  const chapterDirs = entries.filter((e) => e.isDirectory() && e.name.startsWith("ch"));
  if (chapterDirs.length < 10) {
    fail(`Book2 should have 10 chapters, found ${chapterDirs.length} under ${relative(repoRoot, book2Dir)}`);
  }
  for (const entry of chapterDirs) {
    const chapterIndex = join(book2Dir, entry.name, "index.html");
    if (!isNonEmptyFile(chapterIndex)) {
      fail(`Missing or empty chapter index: ${relative(repoRoot, chapterIndex)}`);
    }
  }
}

function checkBook8Structure() {
  if (!existsSync(book8Dir)) return;
  const bookIndex = join(book8Dir, "index.html");
  if (!isNonEmptyFile(bookIndex)) {
    fail(`Missing or empty book8 index: ${relative(repoRoot, bookIndex)}`);
  }
  const chapters = {
    "ch01-lighting": ["1-1.html", "1-2.html", "1-3.html"],
    "ch02-cooking-and-air-conditioning": ["2-1.html", "2-2.html"],
    "ch03-buildings-and-transportation": ["3-1.html", "3-2.html"],
    "ch04-different-sources-of-energy": ["4-1.html", "4-2.html", "4-3.html"],
  };
  for (const [name, sections] of Object.entries(chapters)) {
    const chapterDir = join(book8Dir, name);
    const chapterIndex = join(chapterDir, "index.html");
    if (!isNonEmptyFile(chapterIndex)) {
      fail(`Missing or empty chapter index: ${relative(repoRoot, chapterIndex)}`);
    }
    for (const page of [...sections, "summary.html"]) {
      const path = join(chapterDir, page);
      if (!isNonEmptyFile(path)) fail(`Missing or empty Book 8 page: ${relative(repoRoot, path)}`);
    }
  }
  const landing = readFileSync(join(notesDir, "index.html"), "utf8");
  if (!landing.includes('href="book8/index.html"')) {
    fail(`Book 8 is missing from the notes landing page: ${relative(repoRoot, join(notesDir, "index.html"))}`);
  }
}

function checkBook4Structure() {
  const book4Dir = join(notesDir, "book4");
  if (!existsSync(book4Dir)) return;
  const bookIndex = join(book4Dir, "index.html");
  if (!isNonEmptyFile(bookIndex)) {
    fail(`Missing or empty book4 index: ${relative(repoRoot, bookIndex)}`);
  }
  const entries = readdirSync(book4Dir, { withFileTypes: true });
  const chapterDirs = entries.filter((e) => e.isDirectory() && e.name.startsWith("ch"));
  if (chapterDirs.length < 8) {
    fail(`Book4 should have 8 chapters, found ${chapterDirs.length} under ${relative(repoRoot, book4Dir)}`);
  }
  for (const entry of chapterDirs) {
    const chapterIndex = join(book4Dir, entry.name, "index.html");
    if (!isNonEmptyFile(chapterIndex)) {
      fail(`Missing or empty chapter index: ${relative(repoRoot, chapterIndex)}`);
    }
  }
}

// Book 1 (Heat and Gases): four chapters in the Book 4/5 shape. Each chapter
// needs its map, every syllabus subsection page and a summary.
const BOOK1_CHAPTERS = {
  "ch01-": ["1-1.html", "1-2.html", "1-3.html", "1-4.html"],
  "ch02-": ["2-1.html", "2-2.html", "2-3.html", "2-4.html"],
  "ch03-": ["3-1.html", "3-2.html", "3-3.html"],
  "ch04-": ["4-1.html", "4-2.html", "4-3.html"],
};

function checkBook1Structure() {
  const book1Dir = join(notesDir, "book1");
  if (!existsSync(book1Dir)) return;
  const bookIndex = join(book1Dir, "index.html");
  if (!isNonEmptyFile(bookIndex)) {
    fail(`Missing or empty book1 index: ${relative(repoRoot, bookIndex)}`);
  }
  const entries = readdirSync(book1Dir, { withFileTypes: true });
  for (const [prefix, pages] of Object.entries(BOOK1_CHAPTERS)) {
    const match = entries.find((e) => e.isDirectory() && e.name.startsWith(prefix));
    if (!match) {
      fail(`Missing chapter directory matching "${prefix}*" under ${relative(repoRoot, book1Dir)}`);
      continue;
    }
    for (const page of ["index.html", ...pages, "summary.html"]) {
      const file = join(book1Dir, match.name, page);
      if (!isNonEmptyFile(file)) {
        fail(`Missing or empty Book 1 page: ${relative(repoRoot, file)}`);
        continue;
      }
      const contents = readFileSync(file, "utf8");
      if (contents.includes('class="p2n-context-nav"')) {
        fail(`Book 1 chapter route retains secondary page navigation: ${relative(repoRoot, file)}`);
      }
    }
  }
}

function checkContentsStyles() {
  const sheet = join(notesDir, "css", "book-layout.css");
  if (!isNonEmptyFile(sheet) || !readFileSync(sheet, "utf8").includes("font: 600 0.833333rem/1.45 var(--font-body)")) {
    fail("Book and chapter descriptions must use the shared prose typography");
  }
  const routes = JSON.parse(readFileSync(join(notesDir, "js/path-manifest.json"), "utf8"));
  const parents = new Set(routes.map(node => node.parent));
  for (const { id, route, kind } of routes) {
    if (kind !== "book" && !(kind === "chapter" && parents.has(id))) continue;
    const file = join(notesDir, route);
    const href = relative(dirname(file), sheet).split(sep).join("/");
    if (!isNonEmptyFile(file) || !readFileSync(file, "utf8").includes(`href="${href}"`)) {
      fail(`Contents must load the shared book layout: ${route}`);
    }
  }
}

function walkHtmlFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkHtmlFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".html")) {
      out.push(full);
    }
  }
  return out;
}

// Matches href="..." / src="..." (single or double quoted), but not
// lookalike attributes like data-src or data-gm-src.
const LINK_ATTR_RE = /(?<![\w-])(?:href|src)\s*=\s*("([^"]*)"|'([^']*)')/g;

function isSkippableLink(url) {
  if (!url) return true;
  if (url.startsWith("#")) return true; // in-page anchor
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return true; // scheme e.g. http:, mailto:, data:, tel:, javascript:
  if (url.startsWith("//")) return true; // protocol-relative
  return false;
}

// `notes/**/_local/` holds reference images (e.g. DSE past-paper crops)
// that are intentionally kept out of git (see .gitignore). Links into a
// `_local/` directory can never resolve in-repo, so they are not
// treated as broken links here.
function isKnownLocalOnly(withoutFragment) {
  return withoutFragment.split("/").includes("_local");
}

function checkRelativeLinks() {
  if (!existsSync(notesDir)) return;
  const monorepoRoot = resolve(repoRoot, "..");
  const manifestPaths = manifestPathSet(monorepoRoot);
  const htmlFiles = walkHtmlFiles(notesDir);
  // A clean source tree has no compiled editions. Once the directory exists,
  // check actual files like any other link rather than masking partial builds.
  const downloads = join(notesDir, "chapters");
  const planned = new Set();
  const routes = join(notesDir, "js/path-manifest.json");
  if (!existsSync(downloads) && existsSync(routes)) {
    for (const node of JSON.parse(readFileSync(routes, "utf8"))) {
      if (node.kind !== "chapter") continue;
      const name = node.id.replace("/", "-");
      planned.add(join(downloads, `${name}.pdf`));
      planned.add(join(downloads, `${name}-with-key.pdf`));
    }
  }

  for (const file of htmlFiles) {
    const contents = readFileSync(file, "utf8");
    let match;
    while ((match = LINK_ATTR_RE.exec(contents)) !== null) {
      const raw = match[2] !== undefined ? match[2] : match[3];
      if (isSkippableLink(raw)) continue;

      // Strip query string and fragment before resolving to a filesystem path.
      const withoutFragment = raw.split("#")[0].split("?")[0];
      if (!withoutFragment) continue; // pure fragment/query link on this attribute value
      if (isKnownLocalOnly(withoutFragment)) continue;

      const target = resolve(dirname(file), decodeURIComponent(withoutFragment));
      const repoRel = relative(monorepoRoot, target).split(sep).join("/");
      if (!existsSync(target) && !planned.has(target) && !(manifestPaths && manifestPaths.has(repoRel))) {
        fail(`Broken relative link in ${relative(repoRoot, file)}: "${raw}"`);
      }
    }
  }
}

// The Cloud Run service moved from asia-east1 to asia-east2 and the old
// asia-east1 service was deleted, so any *.run.app URL pointing at the old
// region serves Google's generic "Error: Page not found" page for every
// path (including /, /book5/ and /book5/index.html), which looks like a
// missing route in the container. Guard against reintroducing the stale
// host: every region-scoped *.run.app URL in the deploy docs/config must
// use the Deploy workflow's GCP_REGION, and the deploy scripts' region
// defaults must agree with it.
//
// Monorepo adaptation of paper2notes PR 14 (chore: ignore .lavish and guard
// deploy region): workflow lives at .github/workflows/deploy-notes.yml at
// the monorepo root; site docs live in README.md (root), paper2notes/README.md,
// and paper2notes/deploy/cloudrun/* .
const REGION_SCOPED_RUN_APP_RE = /[A-Za-z0-9-]+\.(asia-[a-z]+\d+)\.run\.app/g;

function checkSiteRegionConsistency() {
  const monorepoRoot = resolve(repoRoot, "..");
  const isMonorepo = existsSync(join(monorepoRoot, "paper2notes/notes/book5"));
  const workflowFile = isMonorepo
    ? join(monorepoRoot, ".github/workflows/deploy-notes.yml")
    : join(repoRoot, ".github/workflows/deploy.yml");
  if (!existsSync(workflowFile)) {
    fail(`Cannot determine deploy region: ${isMonorepo ? ".github/workflows/deploy-notes.yml" : ".github/workflows/deploy.yml"} is missing`);
    return;
  }
  const workflow = readFileSync(workflowFile, "utf8");
  const regionMatch = workflow.match(/GCP_REGION:\s*([a-z0-9-]+)/);
  if (!regionMatch) {
    fail(`Cannot determine deploy region: GCP_REGION not found in ${isMonorepo ? ".github/workflows/deploy-notes.yml" : ".github/workflows/deploy.yml"}`);
    return;
  }
  const region = regionMatch[1];

  const scriptFiles = ["deploy/cloudrun/deploy.sh", "deploy/cloudrun/provision.sh"];
  for (const rel of scriptFiles) {
    const file = join(repoRoot, rel);
    if (!existsSync(file)) continue;
    const contents = readFileSync(file, "utf8");
    const defMatch = contents.match(/\$\{GCP_REGION:-([a-z0-9-]+)\}/);
    if (defMatch && defMatch[1] !== region) {
      fail(`${rel} defaults to region "${defMatch[1]}" but the Deploy workflow uses "${region}"`);
    }
  }

  const siteUrlFiles = isMonorepo
    ? [
        join(monorepoRoot, "README.md"),
        join(repoRoot, "README.md"),
        join(repoRoot, "deploy/cloudrun/README.md"),
        join(repoRoot, "deploy/cloudrun/deploy.sh"),
        join(repoRoot, "deploy/cloudrun/provision.sh"),
        workflowFile,
      ]
    : [
        join(repoRoot, "README.md"),
        join(repoRoot, "deploy/cloudrun/README.md"),
        join(repoRoot, "deploy/cloudrun/deploy.sh"),
        join(repoRoot, "deploy/cloudrun/provision.sh"),
        workflowFile,
      ];
  for (const file of siteUrlFiles) {
    if (!existsSync(file)) continue;
    const contents = readFileSync(file, "utf8");
    let match;
    REGION_SCOPED_RUN_APP_RE.lastIndex = 0;
    while ((match = REGION_SCOPED_RUN_APP_RE.exec(contents)) !== null) {
      if (match[1] !== region) {
        const rel = isMonorepo ? relative(monorepoRoot, file) : relative(repoRoot, file);
        fail(`${rel} references a *.run.app URL in region "${match[1]}" but the Deploy workflow uses "${region}" (stale region hosts serve a generic not-found page for every path)`);
      }
    }
  }
}

function checkLavishBoards() {
  // Enforces .agents/skills/paper2everything-lavish-board/SKILL.md:
  // - every lavish board about refactoring notes HTML must render before/after
  //   side-by-side (left = before/main, right = after/branch) using iframes
  //   at both desktop (1280) and phone (390) widths
  // - no text may live in a narrow text box that renders unreadable —
  //   lavish container must use min-width >= 600px for prose, flex/grid wraps
  //   to full-width on small viewports, and long prose uses readable
  //   measures (>= 45ch).
  const lavishRoots = [];
  const monorepoRoot = resolve(repoRoot, "..");
  const isMonorepo = existsSync(join(monorepoRoot, "paper2notes/notes/book5"));
  if (isMonorepo) {
    lavishRoots.push(join(monorepoRoot, ".lavish"));
    lavishRoots.push(join(monorepoRoot, "paper2notes/.lavish"));
  } else {
    lavishRoots.push(join(repoRoot, ".lavish"));
    lavishRoots.push(join(repoRoot, "paper2notes/.lavish"));
  }
  const seen = new Set();
  const boards = [];
  for (const root of lavishRoots) {
    if (!existsSync(root)) continue;
    const stack = [root];
    while (stack.length) {
      const cur = stack.pop();
      for (const entry of readdirSync(cur, { withFileTypes: true })) {
        const full = join(cur, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.isFile() && entry.name.endsWith(".html")) {
          if (seen.has(full)) continue;
          seen.add(full);
          boards.push(full);
        }
      }
    }
  }
  for (const file of boards) {
    // Snapshots used as before sources for iframes (e.g. .lavish/**/before/paper2notes/...) are notes HTML, not boards.
    if (file.includes("/before/")) continue;
    const rel = isMonorepo ? relative(monorepoRoot, file) : relative(repoRoot, file);
    let contents;
    try { contents = readFileSync(file, "utf8"); } catch { continue; }
    const hasMarker = /lavish-board-kind["'\s>]*notes-refactor/.test(contents) || /notes-refactor-board/.test(contents);
    const hasIframeNotes = /<iframe[^>]*src=["'][^"']*notes\//i.test(contents);
    const looksLikeNotesRefactor = hasMarker || (/p2e-book5-ch27-migrate/i.test(file) || /p2e-.*migrate/i.test(contents)) || (hasIframeNotes && /book5\//i.test(contents));
    // Boards that are clearly notes-refactor but forgot the marker: fail on missing marker so the skill is discoverable.
    if (hasIframeNotes && /book5\/ch03/i.test(contents) && !hasMarker) {
      fail(`Lavish board ${rel}: missing marker <meta name="lavish-board-kind" content="notes-refactor"> or class "notes-refactor-board" required for notes-refactor boards (see .agents/skills/paper2everything-lavish-board/SKILL.md)`);
      continue;
    }
    if (!looksLikeNotesRefactor) continue;
    // (a) side-by-side
    const hasGrid = /before-after-grid|compare-grid|side-by-side/.test(contents);
    const iframeCount = (contents.match(/<iframe/gi) || []).length;
    const hasBefore = /Before/i.test(contents);
    const hasAfter = /After/i.test(contents);
    const hasDesktop = /1280/.test(contents);
    const hasPhone = /390/.test(contents);
    if (!hasGrid) {
      fail(`Lavish board ${rel}: missing side-by-side grid — expected class "before-after-grid" (or "compare-grid"/"side-by-side") for left=before / right=after layout`);
    }
    if (iframeCount < 2) {
      fail(`Lavish board ${rel}: expected >= 2 iframes with before/after src into notes/ — found ${iframeCount}`);
    } else if (!hasIframeNotes) {
      fail(`Lavish board ${rel}: iframes must src into paper2notes/notes/ (before = main, after = branch)`);
    }
    if (!hasBefore || !hasAfter) {
      fail(`Lavish board ${rel}: must label panes "Before — origin/main" and "After — this branch" (left/right)`);
    }
    if (!hasDesktop || !hasPhone) {
      fail(`Lavish board ${rel}: must render both desktop (1280) and phone (390) widths — missing ${!hasDesktop ? '1280' : ''}${!hasDesktop && !hasPhone ? ' and ' : ''}${!hasPhone ? '390' : ''} iframe/width`);
    }
    // (b) no narrow unreadable text boxes
    const hasReadableMeasure = /min-width\s*:\s*(600px|45ch)/i.test(contents) || /max-width\s*:\s*(65ch|48rem)/i.test(contents);
    const hasMinmax = /minmax\s*\(\s*0\s*,\s*1fr\s*\)/.test(contents);
    const hasWrapMedia = /@media\s*\([^)]*max-width\s*:\s*900px[^)]*\)[\s\S]*?grid-template-columns\s*:\s*1fr/.test(contents);
    const hasNarrowBox = /(\.frame|\.pane|\.card|\.prose|\.content|\.lavish-frame)[^\}]*max-width\s*:\s*(32|34|36|38)0px/i.test(contents) || /(\.frame|\.pane)[^\}]*width\s*:\s*3[0-9]{2}px/i.test(contents) || /grid-template-columns\s*:\s*repeat\s*\(\s*3/.test(contents) && !hasWrapMedia;
    if (hasNarrowBox) {
      fail(`Lavish board ${rel}: narrow text box detected — CSS uses max-width < 400px or 3-column grid without phone fallback. Prose containers must be >= 600px / 45ch and grids must use minmax(0,1fr) and collapse to 1fr on small viewports (see skill section 2)`);
    }
    if (!hasReadableMeasure) {
      fail(`Lavish board ${rel}: missing readable measure — add min-width: 600px (or 45ch) for prose and max-width: 65ch (or 48rem) for long paragraphs so text is not cramped`);
    }
    if (!hasMinmax) {
      fail(`Lavish board ${rel}: missing grid safeguard — use grid-template-columns: minmax(0,1fr) minmax(0,1fr) and min-width:0 on children so flex/grid does not overflow`);
    }
    if (!hasWrapMedia) {
      fail(`Lavish board ${rel}: missing responsive wrap — add @media (max-width: 900px) { .before-after-grid { grid-template-columns: 1fr; } } so panes are full-width on phones`);
    }
  }
}

function checkDeployFooter() {
  if (!existsSync(notesDir)) return;
  const htmlFiles = walkHtmlFiles(notesDir);
  // Only deployed notes: skip _source and _local (gitignored) and vendor-less html
  const deployed = htmlFiles.filter(f => !f.includes("/_source/") && !f.includes("/_local/") && !f.includes("/.lavish/"));
  const missing = [];
  for (const file of deployed) {
    const content = readFileSync(file, "utf8");
    if (!content.includes("deploy-commit-footer") || !content.includes("deployed commit:")) {
      missing.push(relative(repoRoot, file));
    } else {
      // also ensure commit looks like 6 hex chars (or "local")
      const m = content.match(/data-commit="([^"]+)"/);
      if (m) {
        const v = m[1];
        if (v !== "local" && !/^[0-9a-f]{6}$/i.test(v)) {
          fail(`Invalid deploy-commit footer in ${relative(repoRoot, file)}: data-commit="${v}" (expected 6 hex chars or "local")`);
        }
      }
      // inline code should also have commit
      const codeM = content.match(/deployed commit:\s*<code[^>]*>([^<]+)<\/code>/i);
      if (codeM) {
        const cv = codeM[1].trim();
        if (cv !== "local" && !/^[0-9a-f]{6}$/i.test(cv)) {
          fail(`Invalid deployed commit code in ${relative(repoRoot, file)}: "${cv}" (expected 6 hex chars or "local")`);
        }
      }
    }
  }
  if (missing.length) {
    // report first 10, then summary
    const preview = missing.slice(0, 10).join(", ");
    const more = missing.length > 10 ? ` and ${missing.length - 10} more` : "";
    fail(`Missing deploy-commit footer in ${missing.length} HTML file(s): ${preview}${more}. Run: node paper2notes/scripts/build/inject-commit-footer.mjs --commit $(git rev-parse HEAD | cut -c1-6) (see paper2notes/deploy/cloudrun/Dockerfile)`);
  }
}

// Shared assets: every book links one copy in notes/css, notes/js and notes/vendor
// (paper2notes/README.md "Shared assets"). A book keeps only its content, a thin
// css/book.css, optional chapter sheets, js/quiz-data.js and its own scene scripts.
// Book 6 and Book 9 are reviewed design exceptions (paper2notes/layout/README.md):
// they keep and load their own css/notes.css and css/p2n.css sheets.
const SHARED_ASSETS = {
  "notes.css": "css/notes.css",
  "checks.js": "js/checks.js",
  "math.js": "js/math.js",
  "path-picker.js": "js/path-picker.js",
  "katex.min.css": "vendor/katex/katex.min.css",
  "katex.min.js": "vendor/katex/katex.min.js",
  "auto-render.min.js": "vendor/katex/auto-render.min.js",
  "three.min.js": "vendor/three/three.min.js",
};
const RETIRED_BOOK_SHEETS = new Set(["p2n.css", "p2n-tokens.css"]);
const BOOK_DESIGN_SHEET_EXCEPTIONS = new Map([
  ["book6", new Set(["css/notes.css", "css/p2n.css"])],
  ["book9", new Set(["css/notes.css", "css/p2n.css"])],
]);

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "_local") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

export function checkSharedAssets({ notesDir: targetNotesDir = notesDir, repoRoot: targetRepoRoot = repoRoot } = {}) {
  const problems = [];
  if (!existsSync(targetNotesDir)) return problems;
  const bookDirs = readdirSync(targetNotesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^book\d+$/.test(e.name))
    .map((e) => ({ name: e.name, dir: join(targetNotesDir, e.name) }));
  const howTo = "link the shared copy instead (see paper2notes/README.md, Shared assets)";
  for (const { name: bookName, dir: bookDir } of bookDirs) {
    const allowedBookSheets = BOOK_DESIGN_SHEET_EXCEPTIONS.get(bookName);
    const isAllowedBookSheet = (relPath) => Boolean(allowedBookSheets && allowedBookSheets.has(relPath));
    for (const file of walkFiles(bookDir)) {
      const rel = relative(bookDir, file).split(sep).join("/");
      const name = rel.split("/").pop();
      const isChapterSheet = /^[^/]+\/css\/notes\.css$/.test(rel);
      if (
        ((SHARED_ASSETS[name] && !isChapterSheet) || RETIRED_BOOK_SHEETS.has(name) || rel.split("/").includes("vendor")) &&
        !isAllowedBookSheet(rel)
      ) {
        problems.push(`Book copy of a shared asset: ${relative(targetRepoRoot, file).split(sep).join("/")}; ${howTo}`);
      }
      if (!name.endsWith(".html")) continue;
      const html = readFileSync(file, "utf8");
      const refs = [...html.matchAll(/<(?:link|script)\b[^>]*(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
      let sharedSheetAt = -1;
      refs.forEach((ref, i) => {
        if (isSkippableLink(ref)) return;
        const target = resolve(dirname(file), ref.split("?")[0]);
        const targetRelInBook = relative(bookDir, target).split(sep).join("/");
        const base = target.split(sep).pop();
        const want = SHARED_ASSETS[base];
        if (target === join(targetNotesDir, "css/notes.css")) sharedSheetAt = i;
        if (base === "book.css" && sharedSheetAt < 0) {
          problems.push(`${relative(targetRepoRoot, file).split(sep).join("/")} loads ${ref} without loading the shared notes/css/notes.css before it`);
        }
        if (isAllowedBookSheet(targetRelInBook)) return;
        if (RETIRED_BOOK_SHEETS.has(base)) {
          problems.push(`${relative(targetRepoRoot, file).split(sep).join("/")} loads retired book stylesheet "${ref}"; ${howTo}`);
          return;
        }
        if (!want) return;
        // Chapter-specific sheets live beside their chapter directory, never at book root.
        if (base === "notes.css" && dirname(file) !== bookDir && target === join(dirname(file), "css", "notes.css")) return;
        if (target !== join(targetNotesDir, want)) {
          problems.push(`${relative(targetRepoRoot, file).split(sep).join("/")} loads "${ref}", not the shared notes/${want}; ${howTo}`);
        }
      });
    }
  }
  return problems;
}

function checkLeaks() {
  const { errors: leaks } = runLeakCheck();
  for (const e of leaks) fail(`leak-check: ${e}`);
}

/* notes/dse/availability.json must match what notes/dse/ holds, what the
   source papers hold, and what each page shows or states, so a section with no
   published long question stays a recorded decision instead of drifting back
   into a silent gap. quiz-audit.mjs runs the same rules and prints them per
   page with the rest of the quiz contracts. */
function checkDseAvailability() {
  if (!existsSync(notesDir)) return;
  for (const p of checkSnapshot({ repoRoot }).problems) fail(`dse-availability: ${p.detail}`);

  const availability = { ...loadAvailability(repoRoot), repoRoot };
  const source = loadSource(repoRoot);
  for (const file of walkHtmlFiles(notesDir)) {
    if (file.includes("/_source/") || file.includes("/_local/") || file.includes("/.lavish/")) continue;
    const page = relative(repoRoot, file);
    const html = readFileSync(file, "utf8");
    for (const p of checkPage(html, { page, availability, source }).problems) {
      fail(`dse-availability: ${page}: ${p.detail}`);
    }
    for (const p of checkAbsencePanels(html, { page, availability }).problems) {
      fail(`dse-availability: ${page}: ${p.detail}`);
    }
  }

  /* docs/ARCHITECTURE.md quotes how many DSE references the pages load. Count
     them from the pages and refuse the quote when it drifts, so the number is
     never a hand-copied value again. */
  const doc = join(repoRoot, "..", "docs", "ARCHITECTURE.md");
  if (existsSync(doc)) {
    for (const p of checkDocumentedReferenceCounts(readFileSync(doc, "utf8"), referenceCounts(repoRoot))) {
      fail(`dse-availability: ${p.detail}`);
    }
  }
}

function checkPublicCropsManifest() {
  const monorepoRoot = resolve(repoRoot, "..");
  const result = validateManifest({ repoRoot: monorepoRoot });
  for (const e of result.errors) fail(`public-crops-manifest: ${e}`);
}

function main() {
  if (!existsSync(notesDir)) {
    console.log("ci-check: notes/ not found on this branch, skipping (nothing to check).");
    process.exit(0);
  }

  checkSiteRegionConsistency();
  checkLavishBoards();

  if (existsSync(book5Dir)) {
    checkBook5Structure();
  }

  checkBook1Structure();
  checkBook2Structure();
  checkBook4Structure();
  checkBook8Structure();
  checkContentsStyles();

  checkRelativeLinks();
  errors.push(...checkSharedAssets());
  checkDeployFooter();
  checkLeaks();
  checkPublicCropsManifest();
  checkDseAvailability();
  errors.push(...lintAnchors({ repoRoot }).errors);
  try {
    const { edition } = loadPassageEdition({ pages: loadPages(), layout: layoutDir,
      pointerStore: join(repoRoot, '../paper2db/metadata/pointers/notes.json') });
    checkPublishedEdition(edition, route => readFileSync(join(notesDir, route), 'utf8'));
  } catch (error) {
    fail(`editable passages: ${error.message}`);
  }

  if (errors.length > 0) {
    console.error(`ci-check: ${errors.length} problem(s) found:\n`);
    for (const message of errors) {
      console.error(`  - ${message}`);
    }
    process.exit(1);
  }

  console.log("ci-check: OK");
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
