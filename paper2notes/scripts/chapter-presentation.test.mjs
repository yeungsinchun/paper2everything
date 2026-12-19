import test from 'node:test';
import assert from 'node:assert/strict';
import { loadLayout, renderPage, validateChapterPresentation } from './build-books.mjs';

const layout = loadLayout();
const { pages } = layout;
const electives = pages.filter(p => /^book[6-9]\//.test(p.route));
const maps = electives.filter(p => p.type === 'map');

test('all 14 elective maps follow the core chapter map structure and stylesheet', () => {
  assert.equal(maps.length, 14);
  for (const p of maps) {
    const html = renderPage(p, layout);
    assert.match(html, /href="\.\.\/\.\.\/css\/book-layout\.css"/, p.route);
    assert.doesNotMatch(html, /chapter-cards|quick-digest|section-dse|class="next"|class="tip"/, p.route);
    assert.deepEqual([...html.matchAll(/<h[1-6]\b/g)].map(m => m[0]), ['<h1'], p.route);
    assert.match(html, /<b>Summary<\/b>/, p.route);
    const cards = [...html.matchAll(/<a class="p2n-cc" href="([^"]+)">\s*<span class="p2n-cc-ic"><span class="num">([^<]+)<\/span><\/span>\s*<span class="p2n-cc-t"><b>([^<]+)<\/b>/g)];
    assert.equal(cards.length, Object.keys(p.contents.entries).length, p.route);
    assert.equal(cards.filter(([, href]) => href === 'summary.html').length, 1, p.route);
    for (const [, href, number, title] of cards) {
      if (href === 'summary.html') continue;
      assert.equal(number, href.replace('.html', '').replace('-', '.'), p.route);
      assert.notEqual(title, 'Summary', p.route);
    }
  }
});

test('shared source validation rejects returning elective-only presentation', () => {
  const page = maps[0];
  for (const block of [
    '<section><h2>Practice coverage</h2><p>No questions.</p></section>',
    '<aside><h2>Exam practice</h2><p>Practice follows.</p></aside>',
    '<aside><h2>DSE coverage</h2><p>No questions.</p></aside>',
    '<aside class="quick-digest"><h2>Chapter route</h2></aside>',
    '<aside class="tip"><span>Practice</span><p>No deck.</p></aside>',
    '<nav class="next"><a href="1-1.html">Next</a></nav>',
  ]) {
    assert.throws(() => validateChapterPresentation({ ...page, content: page.content + block }), /practice status block|bespoke sections/);
  }
  assert.throws(() => validateChapterPresentation({ ...page, content: JSON.stringify({ ...page.contents, class: 'chapter-cards' }) }), /invalid contents parameters/);
  assert.throws(() => validateChapterPresentation({ ...page, head: '<link rel="stylesheet" href="../css/book.css">' }), /bespoke sections/);
});

test('real shared quiz sections and the lesson tool row remain valid and unchanged', () => {
  const section = electives.find(p => p.type === 'section');
  const decks = '<section class="section-dse lo-quiz" data-quiz="mc"><h2>Multiple Choice</h2></section>' +
    '<section class="section-dse lo-quiz" data-quiz="lq"><h2>Long questions</h2></section>';
  assert.doesNotThrow(() => validateChapterPresentation({ ...section, content: section.content + decks }));
  for (const p of electives.filter(p => p.type === 'section')) {
    assert.match(p.content, /class="page-tools"/, p.route);
    assert.match(p.content, /data-notes-export>Export notes as PDF<\/button>/, p.route);
  }
});

// Book contents go straight to chapters; a chapter map can still introduce the lesson.
test('book overview data rejects a chapter introduction', () => {
  const chapter = pages.find(p => p.route === 'book2/ch02-velocity-and-acceleration/index.html');
  const overview = pages.find(p => p.route === 'book2/index.html');
  const { intro } = validateChapterPresentation(chapter);
  assert.equal(intro, 'How fast, and how fast it changes.');
  const content = JSON.stringify({ ...overview.contents, intro });
  assert.throws(() => validateChapterPresentation({ ...overview, content }), /invalid contents parameters/);
});

test('a map without Summary is accepted only for Book 2', () => {
  const book2 = pages.find(p => p.route === 'book2/ch02-velocity-and-acceleration/index.html');
  assert.doesNotThrow(() => validateChapterPresentation(book2));
  const book4 = pages.find(p => p.route === 'book4/ch01-electrostatics/index.html');
  const { 'summary.html': summary, ...entries } = book4.contents.entries;
  assert.equal(summary.title, 'Summary');
  const content = JSON.stringify({ ...book4.contents, entries });
  assert.throws(() => validateChapterPresentation({ ...book4, content }), /requires a Summary/);
});

test('the same source validation accepts every core chapter map', () => {
  const core = pages.filter(p => /^book[1-5]\//.test(p.route) && p.type === 'map');
  assert.equal(core.length, 32);
  for (const p of core) assert.doesNotThrow(() => validateChapterPresentation(p), p.route);
});
