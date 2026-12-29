import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import picker from '../notes/js/path-picker.js';
import { noteDestinations, questionDestinations, suggest } from '../notes/js/navigation-search.mjs';

const read = path => JSON.parse(readFileSync(new URL(`../notes/${path}.json`, import.meta.url)));
const manifest = read('js/path-manifest');
const notes = noteDestinations(picker.buildIndex(manifest));
const elective = read('qb/data/electives');
const qb = read('qb/data/qb_full_index').items;
const dse = [...read('qb/data/dse_mc').items, ...read('qb/data/dse_lq').items, ...elective.dse];
const questions = questionDestinations({ qb, dse }, elective.filters);

// The shared search must reach the entire published site without inferring a
// chapter from a filename or treating a publisher topic as a lesson number.
test('book scope offers every real lesson and the matching Practice tile', () => {
  for (const { id } of manifest.filter(node => node.kind === 'book')) {
    const expected = manifest.filter(node => node.route.startsWith(`${id}/`)).map(node => node.route);
    expected.push(`qb/${id}.html`);
    assert.deepEqual(notes.filter(entry => entry.book === id).map(entry => entry.route).sort(), expected.sort());
    assert.equal(suggest(notes, id, 'practice')[0].route, `qb/${id}.html`);
  }
});

test('search reaches each question ID in its own source, including questions spanning two books', () => {
  for (const [source, items] of Object.entries({ qb, dse })) {
    const seen = new Set();
    for (const { route, book, kind } of questions) {
      const url = new URL(route, 'https://example.org/');
      if (kind !== 'question' || url.hash !== `#${source}`) continue;
      assert.equal(url.pathname, '/qb/index.html');
      assert.equal(url.searchParams.get('book'), book);
      seen.add(url.searchParams.get('item'));
    }
    assert.deepEqual(seen, new Set(items.map(item => item.id)));
  }
  // The 2020 long question covers sections 8 (mechanics) and 4 (heat).
  const shared = questions.filter(entry => entry.terms?.startsWith('dse:2020-q2 '));
  assert.deepEqual(shared.map(entry => entry.book), ['book1', 'book2']);
});

test('a title prefix suggests lessons before matching scans and respects the chosen book', () => {
  const all = [...notes, ...questions];
  const orbit = suggest(all, '', 'orb');
  assert.equal(orbit[0].name, 'Orbits and field strength');
  assert.equal(orbit[1].name, 'Orbital motions under gravity');
  const scoped = suggest(all, 'book6', 'orb');
  assert.ok(scoped.every(entry => entry.book === 'book6'));
  assert.equal(scoped.find(entry => entry.name === 'Orbital motion').route, 'qb/index.html?qb-topic=QB_E102&book=book6#qb');
  assert.deepEqual(suggest(all, 'book2', 'PHY16021101'), []);
  assert.equal(suggest(all, '', 'phy16021101')[0].route, 'qb/index.html?item=PHY16021101&book=book6#qb');
});
