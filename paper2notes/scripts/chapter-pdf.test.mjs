import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { loadLayout, notesDir } from './build-books.mjs';

const require = createRequire(import.meta.url);
const layout = loadLayout();
const { pages, books, navigation } = layout;

const bookIds = Object.keys(books).sort();
const chaptersByBook = new Map();
for (const node of navigation) {
  if (node.kind !== 'chapter') continue;
  if (!chaptersByBook.has(node.parent)) chaptersByBook.set(node.parent, []);
  chaptersByBook.get(node.parent).push(node);
}

test('every book overview exports every single chapter as a website PDF with no combined chapters or past-paper links', () => {
  for (const bookId of bookIds) {
    const route = `${bookId}/index.html`;
    const html = readFileSync(join(notesDir, route), 'utf8');
    const expectedChapters = chaptersByBook.get(bookId) || [];
    assert.ok(expectedChapters.length > 0, `${route}: expected chapters`);

    // Must not contain past-paper PDF links or legacy .p2n-exports link strips
    assert.doesNotMatch(html, /href="[^"]*(?:dse\/(?:mc|lq)\/|combined\.pdf)[^"]*"/i, `${route}: still links to past-paper PDF`);
    assert.doesNotMatch(html, /class="p2n-exports"/i, `${route}: still uses legacy plain-link export strip`);
    assert.doesNotMatch(html, /Export\s+Ch\.\d+\s*[–-]\s*\d+\s*PDF/i, `${route}: still combines multiple chapters into one export`);

    // Must expose exactly one redesigned per-chapter website PDF trigger per chapter
    const triggers = [...html.matchAll(/data-chapter-pdf="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(
      triggers,
      expectedChapters.map(c => c.id),
      `${route}: overview PDF triggers must match all ${expectedChapters.length} single chapters in order`,
    );

    // Must load the shared chapter PDF stylesheet and script
    assert.match(html, /href="\.\.\/css\/chapter-pdf\.css"/, `${route}: missing chapter-pdf.css`);
    assert.match(html, /src="\.\.\/js\/chapter-pdf\.js"/, `${route}: missing chapter-pdf.js`);
  }
});

test('every chapter map and complete chapter exposes one unique website PDF export and zero past-paper PDF links', () => {
  const chapterRoutes = pages.filter(p => p.type === 'map' || p.type === 'chapter');
  assert.equal(chapterRoutes.length, 46, 'expected all 46 chapters across Books 1-9');

  const seenTargets = new Set();
  for (const page of chapterRoutes) {
    const html = readFileSync(join(notesDir, page.route), 'utf8');
    const chapterId = page.route.split('/').slice(0, 2).join('/');

    assert.doesNotMatch(
      html,
      /<a\b[^>]*href="[^"]*(?:dse\/(?:mc|lq)\/|combined\.pdf)[^"]*"[^>]*>/i,
      `${page.route}: still links to a past-paper PDF`,
    );

    assert.match(
      html,
      new RegExp(`data-chapter-pdf-card="${chapterId}"`),
      `${page.route}: missing redesigned chapter PDF export banner`,
    );

    const targets = [...html.matchAll(/data-chapter-pdf="([^"]+)"/g)].map(m => m[1]);
    assert.ok(targets.length >= 1, `${page.route}: missing chapter PDF trigger button`);
    for (const target of targets) {
      assert.equal(target, chapterId, `${page.route}: export target ${target} does not match its own chapter ${chapterId}`);
    }
    assert.equal(seenTargets.has(chapterId), false, `duplicate chapter export target ${chapterId}`);
    seenTargets.add(chapterId);

    assert.match(html, /href="\.\.\/\.\.\/css\/chapter-pdf\.css"/, `${page.route}: missing chapter-pdf.css`);
    assert.match(html, /src="\.\.\/\.\.\/js\/chapter-pdf\.js"/, `${page.route}: missing chapter-pdf.js`);
  }
  assert.equal(seenTargets.size, 46);
});

test('every section and summary page wires its notes export button to its whole chapter PDF', () => {
  const lessonPages = pages.filter(p => p.type === 'section' || p.type === 'summary');
  assert.equal(lessonPages.length, 140);

  for (const page of lessonPages) {
    const html = readFileSync(join(notesDir, page.route), 'utf8');
    const chapterId = page.route.split('/').slice(0, 2).join('/');
    assert.match(
      html,
      new RegExp(`<button\\b[^>]*data-notes-export[^>]*data-chapter-pdf="${chapterId}"`),
      `${page.route}: notes export button is not wired to whole-chapter PDF ${chapterId}`,
    );
    assert.match(html, /href="\.\.\/\.\.\/css\/chapter-pdf\.css"/, `${page.route}: missing chapter-pdf.css`);
    assert.match(html, /src="\.\.\/\.\.\/js\/chapter-pdf\.js"/, `${page.route}: missing chapter-pdf.js`);
  }
});

test('every THREE.WebGLRenderer in notes sets preserveDrawingBuffer: true so PDFs never capture blank 3D stages', () => {
  const files = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (['vendor', '_local', '_source', 'dse', 'qb'].includes(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
    }
  }
  walk(notesDir);

  let rendererCount = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/new\s+(?:THREE|T)\.WebGLRenderer\s*\(\s*\{([^}]*)\}\s*\)/g)) {
      rendererCount += 1;
      assert.match(
        match[1],
        /preserveDrawingBuffer\s*:\s*true/,
        `${file}: WebGLRenderer must set preserveDrawingBuffer: true for chapter PDF snapshots`,
      );
    }
  }
  assert.ok(rendererCount >= 7, `expected at least 7 WebGLRenderer sites, found ${rendererCount}`);
});

test('chapter PDF engine resolves one isolated website-content plan per chapter and builds a redesigned print document without past papers', () => {
  const enginePath = join(notesDir, 'js/chapter-pdf.js');
  assert.equal(existsSync(enginePath), true, 'paper2notes/notes/js/chapter-pdf.js must exist');
  const engine = require(enginePath);

  // Every one of the 46 chapters resolves to its own distinct routes and unique PDF filename
  const filenames = new Set();
  const chapterNodes = navigation.filter(n => n.kind === 'chapter');
  assert.equal(chapterNodes.length, 46);

  for (const ch of chapterNodes) {
    const plan = engine.resolveChapterPlan(navigation, ch.id);
    assert.equal(plan.chapterId, ch.id);
    assert.ok(plan.sourceRoutes.length >= 1, `${ch.id}: must include at least one website route`);
    for (const r of plan.sourceRoutes) {
      assert.ok(r.startsWith(`${ch.id}/`), `${ch.id}: route ${r} escapes this chapter`);
      assert.doesNotMatch(r, /combined\.pdf|\/dse\//i, `${ch.id}: route ${r} points at past paper`);
    }
    const name = engine.chapterFilename(plan);
    assert.match(name, /^book\d+-ch\d+-[a-z0-9-]+\.pdf$/);
    assert.notEqual(name, 'combined.pdf');
    assert.equal(filenames.has(name), false, `duplicate PDF filename ${name}`);
    filenames.add(name);
  }

  // Book 2 Ch.1 and Ch.2 must remain completely separate single-chapter PDFs
  const b2c1 = engine.resolveChapterPlan(navigation, 'book2/ch01-position-and-displacement');
  const b2c2 = engine.resolveChapterPlan(navigation, 'book2/ch02-velocity-and-acceleration');
  assert.deepEqual(b2c1.sourceRoutes, ['book2/ch01-position-and-displacement/index.html']);
  assert.deepEqual(b2c2.sourceRoutes, ['book2/ch02-velocity-and-acceleration/index.html']);
  assert.notEqual(engine.chapterFilename(b2c1), engine.chapterFilename(b2c2));

  // Book 4 Ch.2 and Ch.3 (previously combined into mc/21) must remain completely separate
  const b4c2 = engine.resolveChapterPlan(navigation, 'book4/ch02-circuit-fundamentals');
  const b4c3 = engine.resolveChapterPlan(navigation, 'book4/ch03-series-parallel-and-internal-resistance');
  assert.deepEqual(b4c2.sourceRoutes, [
    'book4/ch02-circuit-fundamentals/21-1.html',
    'book4/ch02-circuit-fundamentals/21-2.html',
    'book4/ch02-circuit-fundamentals/summary.html',
  ]);
  assert.deepEqual(b4c3.sourceRoutes, [
    'book4/ch03-series-parallel-and-internal-resistance/21-3.html',
    'book4/ch03-series-parallel-and-internal-resistance/21-4.html',
    'book4/ch03-series-parallel-and-internal-resistance/summary.html',
  ]);

  // Assembled editorial print document includes website notes & cover, excludes past papers & chrome
  const docHtml = engine.buildChapterPrintDocument(b4c2, [
    {
      label: '2.1',
      title: 'Current, p.d. and e.m.f.',
      kind: 'section',
      bodyHtml: '<h1>Current</h1><p class="page-tools"><button>Export</button></p><section class="idea"><p>Electric current is rate of flow of charge.</p></section><section class="section-dse lo-quiz" id="mc-quiz"><h2>Past paper MC</h2></section><div id="quiz"><p>Past paper quiz</p></div>',
    },
    {
      label: 'Summary',
      title: 'Circuit fundamentals',
      kind: 'summary',
      bodyHtml: '<h1>Summary</h1><table class="notes"><tr><th>Quantity</th><th>Formula</th></tr><tr><td>Current</td><td>I = Q / t</td></tr></table>',
    },
  ], {
    stylesheets: ['http://127.0.0.1:8000/css/notes.css'],
    printStylesheet: 'http://127.0.0.1:8000/css/chapter-pdf-print.css',
    inlineStyles: [],
    includeCheckAnswers: true,
    lede: 'Charge flow, potential difference, and electrical resistance.',
  });

  assert.match(docHtml, /class="p2n-pdf-cover"/);
  assert.match(docHtml, /Circuit Fundamentals/);
  assert.match(docHtml, /Electric current is rate of flow of charge\./);
  assert.match(docHtml, /I = Q \/ t/);
  assert.match(docHtml, /data-pdf-answers="show"/);
  assert.match(docHtml, /chapter-pdf-print\.css/);
  assert.doesNotMatch(docHtml, /Past paper MC/);
  assert.doesNotMatch(docHtml, /Past paper quiz/);
  assert.doesNotMatch(docHtml, /class="page-tools"/);
});
