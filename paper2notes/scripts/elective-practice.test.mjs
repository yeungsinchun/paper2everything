import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { loadPages, loadLayout, renderPage, project, notesDir } from './build-books.mjs';

// The generated student HTML and this reviewed selection manifest are public output contracts.
// Browser interaction tests live in elective-practice.browser.mjs.
const manifest = JSON.parse(readFileSync(join(project, 'practice/electives.json'), 'utf8'));
const pages = loadPages(), layout = loadLayout();
const digest = data => createHash('sha256').update(data).digest('hex');
const corpus = new Map();
for (const bank of new Set(Object.values(manifest.items).map(i => i.bank))) {
  const data = JSON.parse(readFileSync(resolve(project, '../paper2db/qb-web-ui-staging/qb/items', `${bank}.json`), 'utf8'));
  data.items.forEach(i => corpus.set(i.id, i));
}

test('every elective lesson renders both practice headings and exactly its reviewed question selection', () => {
  assert.equal(manifest.schema, 'paper2notes.elective-practice.v1');
  const sections = pages.filter(p => /^book[6-9]\//.test(p.route) && p.type === 'section');
  assert.deepEqual(manifest.pages.map(p => p.route).sort(), sections.map(p => p.route).sort());
  const used = new Set();
  for (const selection of manifest.pages) {
    const page = sections.find(p => p.route === selection.route);
    const html = renderPage(page, layout);
    assert.equal((html.match(/id="mc-quiz-heading">Multiple Choice<\/h2>/g) || []).length, 1, selection.route);
    assert.equal((html.match(/id="lq-quiz-heading">Long questions<\/h2>/g) || []).length, 1, selection.route);
    for (const kind of ['mc', 'lq']) {
      const actual = [...html.matchAll(new RegExp(`<article\\b[^>]*id="qb-${kind}-(PHY[0-9]+)"[^>]*>`, 'g'))];
      assert.deepEqual(actual.map(m => m[1]), selection[kind], `${selection.route}: ${kind} selection`);
      assert.equal(new Set(selection[kind]).size, selection[kind].length, selection.route);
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
        for (const image of Object.values(manifest.items[id].images)) {
          assert.ok(html.includes(`src="../../${image.published}"`), `${id}: published scan missing`);
        }
        used.add(id);
      }
      if (!selection[kind].length) {
        assert.ok(selection.note.length > 0, `${selection.route}: missing explanation of source gap`);
        assert.ok(html.includes(selection.note), selection.route);
        assert.ok(!html.includes(`data-quiz="${kind}"`), `${selection.route}: empty interactive deck`);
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
