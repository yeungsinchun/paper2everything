import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalId, normalizeText, safeReference, validateRanges, findRecord, linkedCountLabel, passageChipLabel, notesPlacement, UNMAPPED_LABEL, EXPLAIN_CLOSED, EXPLAIN_OPEN } from '../notes/js/question-notes.mjs';

test('canonical identities retain corpus and normalize chapter LQ forms', () => {
  assert.equal(canonicalId('qb', 'PHY15033101'), 'PHY15033101');
  for (const id of ['dse-lq-2012-11', 'dse-lq-2012-q11']) assert.equal(canonicalId('dse', id), 'dse-lq-2012-q11');
  assert.equal(canonicalId('dse', '2018-31', 'mc'), 'dse-mc-2018-31');
  assert.equal(canonicalId('dse', '2012-q11', 'lq'), 'dse-lq-2012-q11');
  assert.equal(canonicalId('dse', 'dse-mc-sap-34'), 'dse-mc-sap-34');
  for (const id of ['sample', 'dse-lq-20-sample', null, '../x']) assert.equal(canonicalId('dse', id), null);
  assert.equal(canonicalId('qb', 'dse-mc-2018-31'), null);
  assert.equal(canonicalId('qb', 'PHY1\n'), null);
});

test('ECMAScript whitespace and UTF-16 sentence ranges', () => {
  assert.equal(normalizeText(' \ufeffA\u00a0 \n sentence.\t'), 'A sentence.');
  const text = 'First 😀 sentence. Second sentence.';
  const first = { start: 0, end: 18, quote: 'First 😀 sentence.' };
  assert.equal(validateRanges(text, [first, { start: 19, end: text.length, quote: 'Second sentence.' }]), true);
  for (const ranges of [[], [first, first], [{ ...first, start: -1 }], [{ ...first, start: 1 }],
    [{ ...first, quote: 'Different.' }], [{ ...first, end: 7 }], [{ ...first, end: 999 }], [{ ...first, start: true }]]) {
    assert.equal(validateRanges(text, ranges), false);
  }
});

test('sentence highlights cannot split decimals or unspaced punctuation', () => {
  for (const punctuation of '.!?') {
    const first = `Half-life 87${punctuation}`;
    const last = '74 y.';
    const firstRange = { start: 0, end: first.length, quote: first };
    const lastRange = start => ({ start, end: start + last.length, quote: last });
    assert.equal(validateRanges(first + last, [firstRange]), false);
    assert.equal(validateRanges(first + last, [lastRange(first.length)]), false);
    assert.equal(validateRanges(`${first} ${last}`, [firstRange, lastRange(first.length + 1)]), true);
  }
});

test('public references require safe paths, anchors and hashes without private review evidence', () => {
  const reference = { page: 'book5/ch03-nuclear-energy/27-1.html', anchor: 'fission-def-1', text_sha256: 'a'.repeat(64) };
  assert.equal(safeReference(reference), true);
  for (const page of ['../private.html', '/book5/test.html', 'https://evil.test/a.html', 'javascript:alert(1)', 'book5/%2e%2e/a.html', 'book5/a.html?x', 'book5/a.html\n']) {
    assert.equal(safeReference({ ...reference, page }), false);
  }
  assert.equal(safeReference({ ...reference, anchor: 'x" onclick="x' }), false);
  assert.equal(safeReference({ ...reference, text_sha256: 'wrong' }), false);
});

test('layout A labels one active passage and disables an unmapped card', () => {
  assert.equal(UNMAPPED_LABEL, 'No notes linked yet');
  assert.equal(EXPLAIN_CLOSED, 'Explain with notes \u25BE');
  assert.equal(EXPLAIN_OPEN, 'Hide notes \u25B4');
  assert.equal(linkedCountLabel(1), '1 linked passage');
  assert.equal(linkedCountLabel(2), '2 linked passages');
  assert.equal(passageChipLabel('Nuclear fission', 1), 'Nuclear fission');
  assert.equal(passageChipLabel('chain reaction', 2), 'Chain reaction');
  assert.equal(passageChipLabel('A whole sentence.', 3), 'Passage 3');
  assert.equal(passageChipLabel('', 4), 'Passage 4');
  assert.equal(notesPlacement(null), 'unmapped');
  assert.equal(notesPlacement({ passages: [{ tier: 'verified' }] }), 'mapped');
});

test('index resolves exactly one matching corpus identity and rejects conflicts', () => {
  const item = { corpus: 'qb', item_id: 'PHY1', passages: [{ tier: 'verified' }] };
  const data = { schema: 'paper2notes.question-notes.v1', items: [item] };
  assert.deepEqual(findRecord(data, 'qb', 'PHY1'), item);
  assert.equal(findRecord(data, 'dse', 'PHY1'), null);
  assert.equal(findRecord(data, 'qb', 'PHY2'), null);
  assert.throws(() => findRecord({ ...data, items: [item, item] }, 'qb', 'PHY1'));
  assert.throws(() => findRecord({ ...data, schema: 'unknown' }, 'qb', 'PHY1'));
  assert.throws(() => findRecord({ ...data, items: [{ ...item, passages: [] }] }, 'qb', 'PHY1'));
});

test('only verified passages contribute to placement and counts', () => {
  const lookup = passages => findRecord({ schema: 'paper2notes.question-notes.v1',
    items: [{ corpus: 'dse', item_id: 'dse-mc-2018-31', passages }] }, 'dse', 'dse-mc-2018-31');
  const unreviewed = [{ tier: 'derived' }, { tier: 'inferred' }, {}];
  const reviewed = { tier: 'verified', anchor: 'chain-def-1' };
  assert.equal(notesPlacement(lookup(unreviewed)), 'unmapped');
  assert.deepEqual(lookup([...unreviewed, reviewed]).passages, [reviewed]);
});
