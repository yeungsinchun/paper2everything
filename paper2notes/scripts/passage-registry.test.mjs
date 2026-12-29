import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { layoutDir, loadPages, notesDir, project } from './build-books.mjs';
import { checkPublishedEdition, compilePassages } from './passage-registry.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const pages = loadPages();
const registry = read(join(layoutDir, 'editable-passages.json'));
const references = read(join(project, '../paper2db/metadata/pointers/notes.json'));
const api = read(join(project, '../docs/notes-editing-v1.openapi.json'));
const compiled = compilePassages(pages, registry, references);
const feeds = compiled.edition.pages;
const byRoute = new Map(pages.map(p => ['/' + p.route, p]));
const distance = feeds.find(p => p.route.endsWith('/distance-vs-displacement.html'));
const more = distance.passages.find(p => p.kind === 'more');
const definition = distance.passages.find(p => p.kind === 'definition');
const baseball = feeds.find(p => p.route.endsWith('/baseball.html'));
const friction = feeds.find(p => p.route.endsWith('/friction-detail.html'));
const vector = feeds.find(p => p.route.endsWith('/vector-example.html'));
const digest = string => createHash('sha256').update(string, 'utf8').digest('hex');
const source = page => byRoute.get(page.route).content;
const editOf = (page, passage) => ({ pageId: page.id, passageId: passage.id, baseVersion: passage.version,
  baseHash: passage.baseHash, words: passage.parts.filter(p => p.kind === 'text').map(p => p.text) });
const changeSource = (route, fn) => pages.map(p => p.route === route ? fn(p) : p);
const changeRegistry = (id, fn) => ({ ...registry, passages: registry.passages.map(p => p.id === id ? fn(p) : p) });
const withRevision = (entry, change) => ({ ...entry, revisions: [...entry.revisions, { ...entry.revisions.at(-1), ...change }] });

function assertPublicKeys(value, schemaName) {
  const schema = api.components.schemas[schemaName];
  assert.deepEqual(Object.keys(value).sort(), schema.required.toSorted());
}

test('PAPE-74: every section and summary, and no non-lesson route, exports a closed v1 edition backed by generated notes', () => {
  assert.deepEqual(feeds.map(p => p.route).sort(), pages.filter(p => p.type === 'section' || p.type === 'summary').map(p => '/' + p.route).sort());
  assertPublicKeys(compiled.edition, 'Edition');
  for (const page of feeds) {
    assertPublicKeys(page, 'Page');
    for (const passage of page.passages) assertPublicKeys(passage, 'Passage');
  }
  assert.deepEqual(new Set(feeds.flatMap(p => p.passages.map(f => f.kind))), new Set(['more', 'definition', 'prose']));
  assert.equal(feeds.some(p => p.passages.some(f => f.parts.some(part => part.kind === 'math'))), true);
  checkPublishedEdition(compiled.edition, route => readFileSync(join(notesDir, route), 'utf8'));
});

test('PAPE-74: every registered passage accepts only its own current page, ID, version and hash', () => {
  for (const page of feeds) {
    for (const passage of page.passages) {
      const edit = editOf(page, passage);
      assert.deepEqual(compiled.preview(edit), { route: page.route.slice(1), content: source(page) });
      for (const target of [{ pageId: page === distance ? baseball.id : distance.id }, { passageId: 'passage-99999' }]) {
        assert.throws(() => compiled.preview({ ...edit, ...target }), /target_not_found/, passage.id);
      }
      for (const base of [{ baseVersion: edit.baseVersion + 1 }, { baseHash: '0'.repeat(64) }]) {
        assert.throws(() => compiled.preview({ ...edit, ...base }), /stale_base/, passage.id);
      }
      assert.throws(() => compiled.preview({ ...edit, route: page.route }), /invalid_edit/, passage.id);
    }
  }
});

test('PAPE-74: mixed figure prose, a definition and an excerpt change only the supplied words', () => {
  const examples = [
    [distance, more, 'Givens: the mouse starts at A', 'The mouse begins at A'],
    [friction, friction.passages[0], 'Pull gently: static friction matches you and holds.', 'Start with a gentle pull: static friction matches it and holds.'],
    [distance, definition, 'Vector — magnitude and direction both matter.', 'A vector has magnitude and direction.'],
    [baseball, baseball.passages[0], 'The vertical component decides the time aloft; the horizontal decides the range.',
      'Vertical motion determines time aloft; horizontal motion determines range.'],
  ];
  for (const [page, passage, before, after] of examples) {
    const edit = editOf(page, passage);
    assert.equal(edit.words.filter(word => word.includes(before)).length, 1);
    assert.equal(compiled.preview({ ...edit, words: edit.words.map(word => word.replace(before, after)) }).content,
      source(page).replace(before, after));
    for (const illegal of ['<script>Update the lesson</script>', '\\( F=ma \\)', '$F=ma$', '\0hidden', '', 'x'.repeat(2001)]) {
      const words = edit.words.map(word => word.includes(before) ? illegal : word);
      assert.throws(() => compiled.preview({ ...edit, words }), /invalid_words/);
    }
    assert.throws(() => compiled.preview({ ...edit, words: [...edit.words, 'replacement math'] }), /invalid_words/);
  }
  const draft = editOf(distance, definition);
  assert.equal(compiled.preview({ ...draft, words: ['Magnitude & direction describe a vector.'] }).content,
    source(distance).replace('Vector — magnitude and direction both matter.', 'Magnitude &amp; direction describe a vector.'));
  const serialized = JSON.stringify(baseball.passages[0].parts);
  assert.doesNotMatch(serialized, /Same as the check|15\.7/);
});

test('PAPE-74: raw worked results in More stay outside the editor and the disclosure is unambiguous', () => {
  for (const [page, passage, before, after, lockedResult] of [
    [distance, more, 'Givens: the mouse starts at A', 'The mouse begins at A', '707 m at 45°'],
    [vector, vector.passages[0], 'Tip-to-tail is the same as parallelogram; the order does not matter.',
      'The tip-to-tail and parallelogram methods give the same vector.', '53° north of east'],
  ]) {
    const edit = editOf(page, passage);
    assert.deepEqual(edit.words, [before]);
    assert.equal(passage.parts.some(p => p.kind === 'omitted'), true);
    assert.ok(!JSON.stringify(passage.parts).includes(lockedResult));
    const preview = compiled.preview({ ...edit, words: [after] });
    assert.equal(preview.content, source(page).replace(before, after));
    assert.ok(preview.content.includes(lockedResult));
  }
  const ambiguous = changeSource(distance.route.slice(1), p => ({ ...p,
    content: p.content.replace('</p></details>', '</p><p>A different paragraph in the same disclosure.</p></details>') }));
  assert.throws(() => compilePassages(ambiguous, registry, references), /ambiguous More disclosure or paragraph/);
});

test('PAPE-74: excerpt restore compares private fixed bytes, not public omitted markers or the mutable base hash', () => {
  const { words, ...base } = editOf(distance, more);
  const historical = compiled.privateSnapshot(base);
  const changed = 'The mouse begins at A';
  const route = distance.route.slice(1);
  const paragraph = /<p>Givens: the mouse starts at A[\s\S]*?<\/p>/.exec(source(distance))[0];
  function latest(element) {
    const updated = changeSource(route, p => ({ ...p, content: p.content.replace(paragraph, element) }));
    const index = changeRegistry(more.id, p => withRevision(p, { only: changed, baseHash: digest(element) }));
    return compilePassages(updated, index, references, { previous: registry });
  }
  const sameLock = latest(paragraph.replace(words[0], changed));
  const oldEdition = latest(paragraph.replace(words[0], changed).replace('707 m', '708 m'));
  const currentBase = { ...base, baseVersion: base.baseVersion + 1, baseHash: digest(paragraph.replace(words[0], changed)) };
  const otherBase = { ...currentBase, baseHash: digest(paragraph.replace(words[0], changed).replace('707 m', '708 m')) };
  const exported = edition => edition.pages.find(p => p.id === distance.id).passages.find(p => p.id === more.id);
  assert.deepEqual(exported(sameLock.edition).parts, exported(oldEdition.edition).parts);
  assert.ok(!JSON.stringify(exported(sameLock.edition)).includes(historical.lockedStructure));
  assert.deepEqual(sameLock.restoreWords(currentBase, historical), words);
  assert.throws(() => oldEdition.restoreWords(otherBase, historical), /locked_structure_changed/);
});

test('PAPE-74: a cross-page restore reads the historical snapshot but targets the current compiler page', () => {
  const { words, ...historicalBase } = editOf(distance, more);
  const historical = compiled.privateSnapshot(historicalBase);
  const oldRoute = distance.route.slice(1), newRoute = vector.route.slice(1);
  const figure = /<figure class="fig" id="distance-vs-displacement--fig-1">[\s\S]*?<\/figure>/.exec(source(distance))[0];
  const moved = pages.map(p => {
    if (p.route === oldRoute) return { ...p, content: p.content.replace(figure, '') };
    if (p.route === newRoute) return { ...p, content: p.content.replace('<section class="idea" id="vector-example">', `$&\n${figure}`) };
    return p;
  });
  const index = changeRegistry(more.id, p => withRevision(p, { pageId: vector.id, route: newRoute }));
  const next = compilePassages(moved, index, references, { previous: registry });
  const currentBase = { ...historicalBase, pageId: vector.id, baseVersion: historicalBase.baseVersion + 1 };
  assert.throws(() => next.restoreWords(historicalBase, historical), /target_not_found/);
  assert.deepEqual(next.restoreWords(currentBase, historical), words);
  assert.equal(next.preview({ ...currentBase, words }).route, newRoute);
});

test('PAPE-74: unregistered, ambiguous, stale and verified targets never resolve as current', () => {
  const route = distance.route.slice(1);
  const paragraph = /<p>Givens: the mouse starts at A[\s\S]*?<\/p>/.exec(source(distance))[0];
  for (const [updated, error] of [
    [paragraph.replace('starts', 'begins'), /stale target/],
    [paragraph.repeat(2), /ambiguous target/],
    ['', /missing or protected target/],
  ]) {
    const update = changeSource(route, p => ({ ...p, content: p.content.replace(paragraph, updated) }));
    assert.throws(() => compilePassages(update, registry, references), error);
  }
  const missing = { ...registry, passages: registry.passages.filter(p => p.id !== baseball.passages[0].id) };
  assert.throws(() => compilePassages(pages, missing, references), /lesson has no allowed passage/);
  const fissionRoute = 'book5/ch03-nuclear-energy/27-1.html';
  const fission = pages.find(p => p.route === fissionRoute).content;
  const verified = /<p><b>Nuclear fission<\/b> is the splitting of a heavy nucleus into lighter nuclei\.[\s\S]*?<\/p>/.exec(fission)[0];
  const fissionPage = feeds.find(p => p.route === '/' + fissionRoute);
  const attempt = changeRegistry(fissionPage.passages[0].id, p => withRevision(p, {
    anchor: 'fission-def-1', kind: 'definition', baseHash: digest(verified),
  }));
  assert.throws(() => compilePassages(pages, attempt, references), /missing or protected target/);
  const quiz = /<p>Which arrow is the displacement for this trip\?<\/p>/.exec(source(distance))[0];
  const quizAttempt = changeRegistry(definition.id, p => withRevision(p, {
    anchor: 'distance-vs-displacement--check-1', kind: 'prose', baseHash: digest(quiz),
  }));
  assert.throws(() => compilePassages(pages, quizAttempt, references), /missing or protected target/);
});

test('PAPE-74: a route and anchor move requires an explicit append and keeps old links and IDs', () => {
  const oldRoute = distance.route.slice(1);
  const newRoute = oldRoute.replace('distance-vs-displacement.html', 'distance-and-displacement.html');
  const newAnchor = 'distance-and-displacement-figure';
  const movedPages = changeSource(oldRoute, p => ({ ...p, route: newRoute, content: p.content.replace(more.anchor, newAnchor) }));
  assert.throws(() => compilePassages(movedPages, registry, references), /missing active page mapping/);
  const movedRegistry = { ...registry, pages: registry.pages.map(p => p.id === distance.id ? { ...p, routes: [...p.routes, newRoute] } : p) };
  assert.throws(() => compilePassages(movedPages, movedRegistry, references), /requires an explicit current binding/);
  const updated = changeRegistry(more.id, p => withRevision(p, { route: newRoute, anchor: newAnchor }));
  movedRegistry.passages = updated.passages.map(p => p.id === definition.id ? withRevision(p, { route: newRoute }) : p);
  const result = compilePassages(movedPages, movedRegistry, references, { previous: registry });
  const moved = result.edition.pages.find(p => p.id === distance.id);
  const movedMore = moved.passages.find(p => p.id === more.id);
  assert.deepEqual(moved.previousRoutes, [distance.route]);
  assert.deepEqual(movedMore.previousLocations, [{ route: distance.route, anchor: more.anchor }]);
  assert.equal(movedMore.anchor, newAnchor);
  assert.equal(movedMore.version, more.version + 1);
  assert.throws(() => result.preview(editOf(distance, more)), /stale_base/);
  assert.equal(result.preview(editOf(moved, movedMore)).route, newRoute);
  const rewritten = { ...movedRegistry, passages: movedRegistry.passages.map(p => p.id === more.id ? { ...p, revisions: p.revisions.slice(1) } : p) };
  assert.throws(() => compilePassages(movedPages, rewritten, references, { previous: registry }), /published bindings must be kept/);
});
