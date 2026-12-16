import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLayout, notesDir } from './build-books.mjs';

// The chapter download design calls for separate notes-only and final-key actions,
// even when neighbouring chapters previously shared a single past-paper bundle.
test('download links resolve to both editions of exactly the listed chapters on every route', () => {
  const { navigation, pages } = loadLayout();
  const chapters = navigation.filter(n => n.kind === 'chapter');
  const targets = new Set();
  for (const { route, type } of pages) {
    const origin = new URL(route, 'https://notes.test/');
    const html = readFileSync(join(notesDir, route), 'utf8');
    const expected = chapters.filter(ch => type === 'overview'
      ? ch.parent === route.split('/')[0] : route.startsWith(`${ch.id}/`));
    assert.ok(expected.length, route);
    const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+\.pdf)"[^>]*>/gi)];
    assert.equal(links.length, 2 * expected.length, `${route}: expected two chapter downloads per chapter`);
    for (const [i, [tag, href]] of links.entries()) {
      const chapter = expected[Math.floor(i / 2)];
      const file = chapter.id.replace('/', '-') + (i % 2 ? '-with-key.pdf' : '.pdf');
      const target = new URL(href, origin);
      assert.equal(target.href, `${origin.origin}/chapters/${file}`, route);
      assert.equal(tag.match(/\bdownload="([^"]+)"/)?.[1], file, route);
      assert.match(tag.match(/\baria-label="([^"]+)"/)?.[1] ?? '', i % 2 ? /with answer key/i : /notes only/i, route);
      if (type === 'overview') {
        assert.ok(!targets.has(target.href), route);
        targets.add(target.href);
      }
    }
  }
  assert.equal(targets.size, 2 * chapters.length);
});
