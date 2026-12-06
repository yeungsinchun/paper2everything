import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { checkBooks, loadPages, loadLayout, renderPage, project, notesDir } from './build-books.mjs';

// The generated student HTML and this reviewed selection manifest are public output contracts.
// Browser interaction tests live in elective-practice.browser.mjs.
const manifest = JSON.parse(readFileSync(join(project, 'practice/electives.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(notesDir, 'qb/data/electives.json'), 'utf8'));
const reviewedAtomic = JSON.parse(readFileSync(join(project, 'practice/atomic-world.json'), 'utf8'));
const pages = loadPages(), layout = loadLayout();
const digest = data => createHash('sha256').update(data).digest('hex');
const corpus = new Map();
for (const bank of new Set(Object.values(manifest.items).map(i => i.bank))) {
  const data = JSON.parse(readFileSync(resolve(project, '../paper2db/qb-web-ui-staging/qb/items', `${bank}.json`), 'utf8'));
  data.items.forEach(i => corpus.set(i.id, i));
}

test('every elective lesson renders practice for exactly its reviewed sources and a plain gap statement when a kind has none', () => {
  assert.equal(manifest.schema, 'paper2notes.elective-practice.v1');
  const sections = pages.filter(p => /^book[6-9]\//.test(p.route) && p.type === 'section');
  const headings = { mc: 'Multiple Choice', lq: 'Long questions' };
  assert.deepEqual(manifest.pages.map(p => p.route).sort(), sections.map(p => p.route).sort());
  const used = new Set();
  for (const selection of manifest.pages) {
    const page = sections.find(p => p.route === selection.route);
    const html = renderPage(page, layout);
    for (const kind of ['mc', 'lq']) {
      const actual = [...html.matchAll(new RegExp(`<article\\b[^>]*id="qb-${kind}-(PHY[0-9]+)"[^>]*>[\\s\\S]*?<\\/article>`, 'g'))];
      assert.deepEqual(actual.map(m => m[1]), selection[kind], `${selection.route}: ${kind} selection`);
      assert.equal(new Set(selection[kind]).size, selection[kind].length, selection.route);
      const heading = new RegExp(`id="${kind}-quiz-heading">${headings[kind]}</h2>`, 'g');
      const dseCount = reviewedAtomic.atomic.filter(it => it.type === kind && it.routes.includes(selection.route)).length;
      if (selection[kind].length + dseCount) {
        assert.equal((html.match(heading) || []).length, 1, `${selection.route}: ${kind} heading`);
        const deck = html.match(new RegExp(`<section\\b[^>]*data-quiz="${kind}"[^>]*>[\\s\\S]*?<\\/section>`))?.[0];
        assert.ok(deck, `${selection.route}: ${kind} deck missing`);
        const intro = deck.match(/<\/header>\s*<p>([^<]+)<\/p>/)[1];
        const count = selection[kind].length;
        const label = kind === 'mc' ? 'multiple-choice' : 'long-question';
        assert.equal(intro.match(new RegExp(`(\\d+) ${label} items? from the question bank\\.`))?.[1], count ? String(count) : undefined, selection.route);
        assert.equal(intro.match(/(\d+) from HKDSE Physics Paper 2, Section B\./)?.[1], dseCount ? String(dseCount) : undefined, selection.route);
      } else {
        assert.ok(selection.note.length > 0, `${selection.route}: missing explanation of source gap`);
        assert.equal(html.match(heading), null, `${selection.route}: empty ${kind} practice surface`);
        assert.ok(!html.includes(`id="${kind}-quiz"`), `${selection.route}: empty ${kind} practice surface`);
        assert.ok(!html.includes(`data-quiz="${kind}"`), `${selection.route}: empty interactive ${kind} deck`);
        const gap = [...html.matchAll(/<p\b[^>]*\bdata-practice-gap\b[^>]*>([\s\S]*?)<\/p>/g)].find(m => m[1].startsWith(`<span class="tag">${headings[kind]}</span>`));
        assert.ok(gap, `${selection.route}: source-gap statement missing`);
        assert.equal(gap[1].replace(/<[^>]+>/g, ''), `${headings[kind]}${selection.note}`, `${selection.route}: source-gap statement`);
      }
      for (const match of actual) {
        const id = match[1], item = corpus.get(id);
        assert.ok(item, `${selection.route}: missing source ${id}`);
        assert.equal(item.type, kind, id);
        assert.equal(item.book, `E${Number(selection.route[4]) - 5}`, `${id}: wrong elective`);
        if (kind === 'mc') {
          assert.match(item.answer.key, /^[A-D]$/, `${id}: source has no valid key`);
          assert.ok(match[0].includes(`data-quiz-answer="${item.answer.key}"`), `${id}: emitted key differs from corpus`);
        } else {
          assert.ok(html.includes(`id="qb-lq-${id}-answer"`), `${id}: answer disclosure missing`);
        }
        const reviewed = manifest.items[id];
        for (const image of Object.values(reviewed.images)) {
          assert.ok(match[0].includes(`src="../../${image.published}"`), `${id}: published scan missing`);
        }
        assert.equal(match[0].split('>')[0].includes('data-practice-incomplete'), Boolean(reviewed.incomplete), id);
        for (const notice of Object.values(reviewed.notices || {})) {
          assert.ok(match[0].includes(notice.replaceAll('"', '&quot;')), `${id}: missing source notice`);
        }
        if (reviewed.supplement) assert.ok(match[0].includes(`src="../../${reviewed.supplement.path}"`), id);
        for (const source of reviewed.sources) assert.ok(!html.includes(source.file), `${id}: internal source path exposed`);
        used.add(id);
      }
    }
  }
  assert.deepEqual([...used].sort(), Object.keys(manifest.items).sort());
});

test('published questions retain real source references, keys, image origins and content hashes', () => {
  for (const [id, published] of Object.entries(manifest.items)) {
    const source = corpus.get(id);
    assert.deepEqual(published.sources, source.sources, `${id}: source reference changed`);
    assert.equal(published.answerSource, source.answer.source, id);
    assert.equal(published.key, source.answer.key, id);
    assert.equal(published.marks, source.marks, id);
    for (const [kind, image] of Object.entries(published.images)) {
      assert.equal(image.source, `paper2db/qb-web-ui-staging/qb/${source.images[kind][0]}`, `${id}: wrong source image`);
      assert.equal(digest(readFileSync(resolve(project, '..', image.source))), image.sourceSha256, id);
      assert.equal(digest(readFileSync(join(notesDir, image.published))), image.sha256, id);
      assert.equal(image.cropBox.length, 4, id);
      assert.ok(image.cropBox.every(Number.isInteger), id);
      assert.ok(image.cropBox[0] >= 0 && image.cropBox[1] >= 0 && image.cropBox[2] > image.cropBox[0] && image.cropBox[3] > image.cropBox[1], id);
    }
  }
});

test('the elective question bank exposes the same QB questions and matching lessons as the review', () => {
  assert.equal(catalog.schema, 'paper2notes.elective-catalog.v1');
  assert.deepEqual(catalog.qb.map(it => it.id).sort(), Object.keys(manifest.items).sort());
  for (const item of catalog.qb) {
    const published = manifest.items[item.id];
    assert.equal(item.stem, published.images.stem.published);
    assert.equal(item.answer, published.images.answer?.published);
    const routes = manifest.pages.filter(p => p[item.type].includes(item.id)).map(p => p.route);
    assert.deepEqual(item.routes, routes);
    for (const route of routes) assert.ok(catalog.qbTopics[route.split('/').slice(0, 2).join('/')]);
  }
  for (const item of catalog.qb) {
    assert.equal(item.marks, manifest.items[item.id].marks, item.id);
    assert.equal(item.type, manifest.items[item.id].type, item.id);
    assert.deepEqual(item.notices, manifest.items[item.id].notices, item.id);
    assert.equal(item.supplement?.path, manifest.items[item.id].supplement?.path, item.id);
    for (const source of manifest.items[item.id].sources) assert.ok(!JSON.stringify(item).includes(source.file), `${item.id}: internal source path exposed in catalog`);
  }
  assert.deepEqual(catalog.qbTopics, manifest.qbTopics);
  const restored = catalog.qb.find(it => it.id === 'PHY18023106');
  assert.deepEqual(Object.keys(restored.supplement), ['path']);
  assert.equal(digest(readFileSync(join(notesDir, restored.supplement.path))), manifest.items[restored.id].supplement.sha256);
});

test('review edits regenerate both catalog links and lesson decks in every elective book', () => {
  const temp = mkdtempSync(join(tmpdir(), 'elective-practice-review-'));
  try {
    const output = join(temp, 'notes'), practice = join(temp, 'practice');
    mkdirSync(output);
    cpSync(join(project, 'practice'), practice, { recursive: true });
    const reviewPath = join(practice, 'electives.json');
    const edited = JSON.parse(readFileSync(reviewPath, 'utf8'));
    const atomicPath = join(practice, 'atomic-world.json');
    const editedAtomic = JSON.parse(readFileSync(atomicPath, 'utf8'));
    const options = { output, practice };
    assert.deepEqual(checkBooks({ ...options, write: true }).errors, []);
    const [firstAtomic, secondAtomic] = edited.pages.filter(p => p.route.startsWith('book7/'));
    const moved = editedAtomic.atomic.find(it => it.routes.length === 1 && it.routes[0] === firstAtomic.route);
    moved.routes = [secondAtomic.route];
    writeFileSync(atomicPath, JSON.stringify(editedAtomic));
    assert.deepEqual(checkBooks(options).errors.map(e => e.split(':')[0]).sort(),
      [firstAtomic.route, secondAtomic.route, 'qb/data/electives.json'].sort());
    const changed = [];
    for (const book of [6, 7, 8, 9]) {
      const [first, second] = edited.pages.filter(p => p.route.startsWith(`book${book}/`));
      if (book === 7) {
        second.mc.push(...first.mc.splice(0));
        second.lq.push(...first.lq.splice(0));
      } else {
        [first.mc[0], second.mc[1]] = [second.mc[1], first.mc[0]];
        [first.lq, second.lq] = [second.lq, first.lq];
      }
      first.note = first.lq.length || book === 7 ? '' : 'No reviewed long question in this selection.';
      second.note = '';
      changed.push(first, second);
    }
    writeFileSync(reviewPath, JSON.stringify(edited));
    assert.deepEqual(checkBooks(options).errors.map(e => e.split(':')[0]).sort(),
      [...changed.map(p => p.route), 'qb/data/electives.json'].sort());
    assert.deepEqual(checkBooks({ ...options, write: true }).errors, []);
    assert.deepEqual(checkBooks(options).errors, []);
    const published = JSON.parse(readFileSync(join(output, 'qb/data/electives.json'), 'utf8'));
    assert.deepEqual(published.atomic, editedAtomic.atomic);
    assert.deepEqual(published.atomicTopics, editedAtomic.atomicTopics);
    assert.deepEqual(published.schemes, editedAtomic.schemes);
    for (const item of published.qb) {
      assert.deepEqual(item.routes, edited.pages.filter(p => p[item.type].includes(item.id)).map(p => p.route), item.id);
    }
    for (const selection of changed) {
      const html = readFileSync(join(output, selection.route), 'utf8');
      for (const kind of ['mc', 'lq']) {
        const ids = [...html.matchAll(new RegExp(`<article\\b[^>]*id="qb-${kind}-(PHY[0-9]+)"`, 'g'))].map(m => m[1]);
        assert.deepEqual(ids, selection[kind], selection.route);
        const dse = editedAtomic.atomic.filter(it => it.type === kind && it.routes.includes(selection.route));
        const deck = html.match(new RegExp(`<section\\b[^>]*id="${kind}-quiz"[^>]*>[\\s\\S]*?<\\/section>`))?.[0];
        assert.equal(Boolean(deck), Boolean(selection[kind].length + dse.length), selection.route);
        if (deck) {
          assert.deepEqual([...deck.matchAll(/<article\b[^>]*id="atomic-world-([^"]+)"/g)].map(m => m[1]), dse.map(it => it.id), selection.route);
          const firstId = selection[kind][0] ? `qb-${kind}-${selection[kind][0]}` : `atomic-world-${dse[0].id}`;
          assert.equal(deck.match(/<article class="quiz-slide is-current" id="([^"]+)"/)?.[1], firstId, selection.route);
        }
      }
    }
    assert.match(readFileSync(join(output, changed[0].route), 'utf8'), /<p class="tip" data-practice-gap><span class="tag">Long questions<\/span>No reviewed long question in this selection\.<\/p>/);
    assert.equal(readFileSync(join(output, changed[1].route), 'utf8').includes('data-practice-gap'), false);
    edited.pages[0].mc.push('PHY99999999');
    writeFileSync(reviewPath, JSON.stringify(edited));
    assert.throws(() => checkBooks(options), /invalid mc question PHY99999999/);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test('the Atomic World catalog contains every reviewed Paper 2 question and only verified answer schemes', () => {
  assert.deepEqual(catalog.atomic, reviewedAtomic.atomic);
  assert.deepEqual(catalog.atomicTopics, reviewedAtomic.atomicTopics);
  assert.deepEqual(catalog.schemes, reviewedAtomic.schemes);
  const years = Array.from({ length: 15 }, (_, i) => String(2012 + i));
  assert.deepEqual(Object.keys(reviewedAtomic.schemes).sort(), years.slice(0, -1));
  assert.equal(reviewedAtomic.schemes['2019'].mcKeys, 'CDABADBA');
  assert.equal(reviewedAtomic.schemes['2020'].mcKeys, 'CCBDAABD');
  assert.equal(reviewedAtomic.atomic.length, 144);
  assert.equal(new Set(reviewedAtomic.atomic.map(it => it.id)).size, 144);
  for (const year of [...years, 'Sample']) {
    const items = reviewedAtomic.atomic.filter(it => it.year === year);
    assert.deepEqual(items.map(it => it.number), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(items.map(it => it.type), [...Array(8).fill('mc'), 'lq']);
    const scheme = reviewedAtomic.schemes[year];
    if (scheme) {
      assert.match(scheme.mcKeys, /^[A-D]{8}$/);
      assert.deepEqual(Object.keys(scheme).sort(), ['crop', 'mcKeys']);
      assert.ok(readFileSync(join(notesDir, scheme.crop.path)).length > 0);
    }
  }
  const assigned = new Set();
  for (const page of pages.filter(p => /^book7\//.test(p.route))) {
    const html = renderPage(page, layout);
    for (const kind of ['mc', 'lq']) {
      const deck = html.match(new RegExp(`id="${kind}-quiz"[\\s\\S]*?</section>`))?.[0] || '';
      const actual = [...deck.matchAll(/<article\b[^>]*id="atomic-world-([^"]+)"[^>]*>[\s\S]*?<\/article>/g)];
      const expected = reviewedAtomic.atomic.filter(it => it.type === kind && it.routes.includes(page.route));
      assert.deepEqual(actual.map(m => m[1]), expected.map(it => it.id), `${page.route}: ${kind} DSE placement`);
      for (const [i, row] of expected.entries()) {
        const key = kind === 'mc' && reviewedAtomic.schemes[row.year]?.mcKeys[row.number - 1];
        assert.equal(actual[i][0].match(/data-quiz-answer="([A-D])"/)?.[1], key || undefined, row.id);
        assert.equal(deck.includes(`id="atomic-world-${row.id}-answer"`), kind === 'lq' && Boolean(reviewedAtomic.schemes[row.year]), row.id);
        if (kind === 'lq' && reviewedAtomic.schemes[row.year]) {
          assert.ok(actual[i][0].includes(`src="../../${reviewedAtomic.schemes[row.year].crop.path}"`), row.id);
        }
        for (const crop of row.crops) assert.ok(actual[i][0].includes(`src="../../${crop.path}"`), row.id);
        assert.equal(actual[i][0].match(/<p data-practice-notice>([^<]+)<\/p>/)?.[1], row.note, row.id);
        assert.equal(actual[i][0].includes('<p data-practice-scheme-gap>No marking scheme is available here for this paper.</p>'), !reviewedAtomic.schemes[row.year], row.id);
        assigned.add(row.id);
      }
    }
  }
  assert.equal(assigned.size, 144);
  for (const [kind, total] of [['mc', 213], ['lq', 57]]) {
    const qbCount = manifest.pages.reduce((count, p) => count + p[kind].length, 0);
    const dseCount = reviewedAtomic.atomic.filter(it => it.type === kind).reduce((count, it) => count + it.routes.length, 0);
    assert.equal(qbCount + dseCount, total);
  }
  const crossTopicRoutes = {
    '2016-B-MC-2.2': ['book7/ch01-photoelectric-effect/1-2.html', 'book7/ch03-nanotechnology/3-1.html'],
    '2025-B-LQ-Q2': ['book7/ch01-photoelectric-effect/1-2.html', 'book7/ch02-atomic-models-and-spectra/2-3.html'],
    'Sample-B-MC-B7': ['book7/ch01-photoelectric-effect/1-2.html', 'book7/ch02-atomic-models-and-spectra/2-2.html', 'book7/ch03-nanotechnology/3-1.html'],
  };
  assert.deepEqual(Object.fromEntries(reviewedAtomic.atomic.filter(it => it.topic === 'atomic-cross-topic').map(it => [it.id, it.routes])), crossTopicRoutes);
  const incomplete = reviewedAtomic.atomic.find(it => it.id === '2015-B-LQ-structured');
  assert.equal(incomplete.note, 'INCOMPLETE QUESTION: The n = 1 energy level is missing from the diagram in part (d)(iii). Do not attempt that part from this scan.');
  const nano = reviewedAtomic.atomic.find(it => it.id === '2018-B-MC-2.8');
  assert.equal(nano.topic, 'atomic-nanomaterials');
  assert.deepEqual(nano.routes, ['book7/ch03-nanotechnology/3-3.html']);
  const images = new Set();
  for (const it of reviewedAtomic.atomic) {
    assert.ok(reviewedAtomic.atomicTopics[it.topic], it.id);
    assert.equal(it.routes.length, crossTopicRoutes[it.id]?.length ?? 1, it.id);
    assert.ok(it.routes.every(route => pages.some(p => p.route === route && p.type === 'section')), it.id);
    assert.equal(it.sources, undefined, it.id);
    for (const crop of it.crops) {
      assert.deepEqual(Object.keys(crop).sort(), ['height', 'path', 'width'], it.id);
      assert.ok(crop.width > 0 && crop.height > 0 && !images.has(crop.path), it.id);
      assert.ok(readFileSync(join(notesDir, crop.path)).length > 0);
      images.add(crop.path);
    }
  }
  assert.equal(images.size, 145);
});
