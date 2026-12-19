import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "books.json"), "utf8"));
const banks = config.banks;
const books = config.books;

export function allBanks() { return Object.keys(banks); }
export function bankSpec(bank) {
  const spec = banks[bank];
  if (!spec) throw new Error(`Unknown bank ${bank}`);
  return spec;
}

function chapterDirFor(repoRoot, bank) {
  const spec = bankSpec(bank);
  const root = path.join(repoRoot, "notes", spec.book);
  if (!fs.existsSync(root)) throw new Error(`Missing notes root for ${bank}: ${root}`);
  const chapterDir = fs.readdirSync(root).find(name => name.startsWith(spec.chapter) && fs.statSync(path.join(root, name)).isDirectory());
  if (!chapterDir) throw new Error(`Missing notes chapter for ${bank}: ${spec.book}/${spec.chapter}`);
  return path.join(root, chapterDir);
}

/** Lesson pages of a bank's chapter in reading order, including any summary. */
export function pagesForBank(repoRoot, bank) {
  const spec = bankSpec(bank);
  const dir = chapterDirFor(repoRoot, bank);
  const notes = path.join(repoRoot, "notes");
  const pages = books[spec.book]?.layout === "named-sections"
    ? JSON.parse(fs.readFileSync(path.join(notes, "js", "path-manifest.json"), "utf8"))
      .filter(node => node.parent === `${spec.book}/${path.basename(dir)}` && ["section", "summary"].includes(node.kind))
      .map(node => path.join(notes, node.route))
    : fs.readdirSync(dir).filter(name => /^(?:\d+-\d+|summary)\.html$/.test(name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(name => path.join(dir, name));
  if (!pages.some(p => path.basename(p) !== "summary.html")) throw new Error(`Missing section pages for ${bank}`);
  return pages;
}

/** Pages an item can be mapped to (no summary). */
export function sectionPagesForBank(repoRoot, bank) {
  return pagesForBank(repoRoot, bank).filter(p => path.basename(p) !== "summary.html");
}

/** Section identity used in mappings and results. */
export function sectionIdForPage(bank, page) {
  return sectionIdForPath(page);
}

/**
 * Page identity derived from the page path alone, so bundle.mjs (which has no
 * bank) and verify.mjs agree with every sectionIdForPage consumer. Qualify
 * named sections and summaries so repeated names do not collide in a bundle.
 */
export function sectionIdForPath(page) {
  const m = String(page).match(/notes\/(book\d+)\/(ch\d+[^/]*)\/([^/]+\.html)$/);
  if (!m) return path.basename(String(page), ".html");
  const book = m[1];
  const chapter = (m[2].match(/^ch\d+/) || [])[0] || m[2];
  const file = m[3];
  const base = path.basename(file, ".html");
  if (base === "summary") return `${book}/${chapter}-summary`;
  if (books[book]?.layout === "named-sections") {
    return base === "index" ? `${book}/${chapter}` : `${book}/${chapter}/${base}`;
  }
  return base;
}

export function cumulativePagesForBank(repoRoot, bank) {
  const spec = bankSpec(bank);
  const peers = Object.entries(banks).filter(([, value]) => value.book === spec.book && value.chapter <= spec.chapter).sort((a, b) => a[1].chapter.localeCompare(b[1].chapter));
  return peers.flatMap(([peer]) => pagesForBank(repoRoot, peer));
}

/** Match a --page argument (path, `25-1`, `25.1`, `book2/ch02`) against a bank's section pages. */
export function pageMatches(repoRoot, bank, page, arg) {
  const id = sectionIdForPage(bank, page);
  const norm = String(arg).replace(/\.html$/, "");
  if (norm === id || norm.replace(".", "-") === id || id.startsWith(`${norm}/`)) return true;
  const abs = path.resolve(arg);
  return abs === page || abs === path.dirname(page);
}

/** Find the bank whose chapter holds the page named for a section (`25.1` or `25-1`). */
export function bankForSection(repoRoot, section) {
  const id = String(section).replace(".", "-");
  for (const bank of allBanks()) {
    let pages;
    try { pages = sectionPagesForBank(repoRoot, bank); } catch { continue; }
    const page = pages.find(p => sectionIdForPage(bank, p) === id);
    if (page) return { bank, page };
  }
  return null;
}
