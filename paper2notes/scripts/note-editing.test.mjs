import test from 'node:test';
import assert from 'node:assert/strict';
import { mountNoteEditing } from '../notes/js/note-editing.mjs';
import { account, snapshot, proposal, privateRecord, reviewDecision, publicHistory, publicComparison, diffWords } from '../notes/js/note-editing-state.mjs';

const id = 'book2:distance';
const idea = 'Whole path length: ';
const equation = '500 m + 500 m = 1000 m';
const tail = ' on this trip.';
const snap = (version, lead = idea) => ({ passageId: id, version, base: `distance:${version}`, parts: [
  { id: 'lead', kind: 'prose', text: lead, limit: 80 }, { id: 'sum', kind: 'locked', text: equation },
  { id: 'tail', kind: 'prose', text: tail, limit: 80 },
] });
const published = snapshot(snap('launch'), id);
const clarified = snapshot(snap('clarified', 'The total distance is '), id);
const summary = 'Explain how the two legs add up.';
const alias = 'Teal Finch';
const people = [null, account({ actorKey: 'student', alias, canEdit: true }), account({ actorKey: 'other', alias, canEdit: true }),
  account({ actorKey: 'student', alias, canEdit: false })];

// The approved editing plan leaves static reading untouched until a verified integration enables editing.
// Reading with the default setup must not inspect the DOM or ask the service for anything.
test('the ordinary lesson never starts editing implicitly', () => {
  const unused = new Proxy({}, { get() { assert.fail('disabled editing touched its integration inputs'); } });
  assert.equal(mountNoteEditing({ root: unused, service: unused, page: unused }), null);
  assert.equal(mountNoteEditing({ enabled: false, root: unused, service: unused, page: unused }), null);
});

// The approved editing plan requires an eligible author, a preview, and a current base.
// The proposal must contain only registered replacement prose, never locked math or arbitrary IDs.
test('only the eligible owner can send previewed prose against an uncontested base', () => {
  const changes = new Map([['lead', 'The total distance is '], ['tail', tail], ['sum', '900 m'], ['extra-field', 'another passage']]);
  const variants = [
    [changes, summary, true], [new Map([['lead', idea], ['tail', tail]]), summary, false],
    [new Map([['lead', ''], ['tail', tail]]), summary, false], [changes, '', false],
    [new Map([['lead', 'distance '.repeat(10)], ['tail', tail]]), summary, false],
    [new Map([['lead', 'Whole path length:'], ['tail', tail]]), summary, true, 'Whole path length:'],
  ];
  for (const person of people) for (const previewed of [false, true]) for (const conflict of [null, clarified]) {
    for (const [values, why, valid, editedLead = 'The total distance is '] of variants) {
      const draft = { owner: 'student', base: published, values, summary: why, previewed, conflict, retryKey: 'attempt-1' };
      const actual = proposal(person, draft);
      if (person === people[1] && previewed && conflict === null && valid) {
        assert.deepEqual(actual, { passageId: id, baseVersion: 'launch', base: 'distance:launch',
          changes: [{ id: 'lead', text: editedLead }], summary, retryKey: 'attempt-1' });
      } else assert.equal(actual, null, `${person?.actorKey} ${previewed} ${conflict?.version} ${why}`);
    }
  }
});

// The v1 contract treats only an exact copy of the selected released passage as a restore.
test('a modified restore becomes an ordinary reviewed proposal', () => {
  const values = new Map([['lead', 'Length along the path: '], ['tail', tail]]);
  const draft = { owner: 'student', base: published, values, summary, previewed: true, retryKey: 'restore-1',
    restore: { version: 'prior-edition', values: new Map(values) } };
  assert.equal(proposal(people[1], draft).restores, 'prior-edition');
  values.set('lead', 'Length along the path:');
  const modified = proposal(people[1], draft);
  assert.ok(modified);
  assert.equal(modified.restores, undefined);
  assert.deepEqual(modified.changes, [{ id: 'lead', text: 'Length along the path:' }]);
});

const statuses = ['waiting', 'returned', 'approved', 'publication-failed', 'published'];
const submitted = { id: 'distance-proposal', revision: 'proposal-v1', passageId: id,
  summary, alias, before: published, after: clarified, released: 'clarified' };

// The project vision and approved plans require independent teacher review, distinct from publication.
test('review controls send only independent teacher decisions for a waiting edit', () => {
  const teacher = account({ actorKey: 'teacher', alias: 'Oak Kite', canReview: true });
  const student = people[1];
  for (const reviewer of [null, student, teacher]) for (const isOwn of [null, false, true])
  for (const canDecide of [false, true]) for (const status of statuses) {
    const item = privateRecord({ ...submitted, status, isOwn, canDecide });
    for (const [action, reason] of [['approve', ''], ['return', ''], ['return', ' Keep both directions. '], ['publish', '']]) {
      const allowed = reviewer === teacher && isOwn === false && canDecide && status === 'waiting' &&
        (action === 'approve' || (action === 'return' && reason !== ''));
      const actual = reviewDecision(reviewer, item, action, reason);
      if (allowed) assert.deepEqual(actual, { id: 'distance-proposal', revision: 'proposal-v1', action,
        ...(action === 'return' ? { feedback: 'Keep both directions.' } : {}) });
      else assert.equal(actual, null, `${reviewer?.actorKey} ${isOwn} ${canDecide} ${status} ${action}`);
    }
  }
  assert.equal(privateRecord({ ...submitted, status: 'published', released: undefined }), null);
});

// The approved history plan exposes release-confirmed versions, excludes private fields, and withholds moderated text.
test('public rows and comparisons contain only released, unwithheld reading text', () => {
  const old = { id: 'launch', label: 'Version 1', when: '2026-12-15T01:00:00Z', alias: 'paper2notes',
    current: false, withheld: false, summary: 'First tracked edition', state: 'released' };
  const newest = { id: 'clarified', label: 'Version 2', when: '2026-12-20T06:00:00Z', alias,
    current: true, withheld: false, summary, state: 'released' };
  const privateMetadata = { email: 'student@example.test', feedback: 'Check the direction privately.',
    draft: 'An unreviewed wording', actorKey: 'student' };
  for (const state of [...statuses, 'released', undefined]) for (const withheld of [false, true]) {
    const actual = publicHistory([old, { ...newest, ...privateMetadata, withheld, state }]);
    assert.deepEqual(actual, state !== 'released' ? [withoutState(old)] : [{ ...withoutState(newest), withheld,
      ...(withheld ? { label: '', alias: '', current: false, summary: 'Version withheld' } : {}) }, withoutState(old)]);
    for (const changeState of ['approved', 'released']) for (const resultState of ['waiting', 'released']) {
      const later = { ...newest, withheld, state };
      const result = { state: resultState, first: old.id, second: later.id, ...privateMetadata,
        changes: [{ state: changeState, passageId: id, before: { ...published, ...privateMetadata }, after: clarified, canRestore: true }] };
      const versions = publicHistory([old, later]);
      if (versions.length !== 2) continue;
      const observed = publicComparison(result, versions[1], versions[0]);
      if (withheld || resultState !== 'released' || changeState !== 'released') assert.equal(observed, null);
      else assert.deepEqual(observed, { omitted: false, changes: [{ passageId: id,
        before: { parts: [{ text: idea }, { text: equation }, { text: tail }] },
        after: { parts: [{ text: 'The total distance is ' }, { text: equation }, { text: tail }] }, canRestore: true }] });
    }
  }
  assert.equal(publicComparison({ state: 'released', first: newest.id, second: old.id, changes: [] }, old, newest), null);
});
function withoutState({ state, ...rest }) { return rest; }

// The accepted screen and v1 allow page versions, but only a passage's own revisions may be compared directly.
test('version pairs and both change snapshots stay in one passage scope', () => {
  const retired = 'book2:path-explanation';
  const scopes = [undefined, id, retired];
  const result = (passageId, afterId) => ({ state: 'released', first: 'launch', second: 'clarified',
    changes: [{ state: 'released', passageId, before: { ...published, passageId }, after: { ...clarified, passageId: afterId } }] });
  for (const first of scopes) for (const second of scopes) for (const field of [id, retired]) for (const after of [id, retired]) {
    const changes = publicComparison(result(field, after), { id: 'launch', passageId: first }, { id: 'clarified', passageId: second });
    assert.equal(changes?.changes[0]?.passageId ?? null, first === second && (first === undefined || first === field) && field === after ? field : null);
  }
});

// Separate and inline comparisons must retain the original text, including symbols and spacing.
test('the comparison segments reconstruct both selected editions', () => {
  const teachingText = [idea + equation + tail, 'Straight arrow from start to finish: 707 m north-east.',
    'Image distance: 6.50 m\nAngle θ = 45°.', 'The speed is 1.6 m s⁻¹.', '', '零位受摩擦影響。', '500 m; '.repeat(190)];
  for (const first of teachingText) for (const second of teachingText) {
    const parts = diffWords(first, second);
    assert.equal(parts.filter(([kind]) => kind !== 'ins').map(([, text]) => text).join(''), first);
    assert.equal(parts.filter(([kind]) => kind !== 'del').map(([, text]) => text).join(''), second);
  }
});
