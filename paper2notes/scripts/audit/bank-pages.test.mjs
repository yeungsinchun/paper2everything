import assert from 'node:assert/strict';
import { relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { bankForSection, pageMatches, sectionIdForPage, sectionPagesForBank } from './bank-pages.mjs';

const notesRoot = fileURLToPath(new URL('../../', import.meta.url));

test('the Book 2 contents split keeps the question-bank audit on the chapter lessons in reading order', () => {
  const sectionFiles = ['speed-velocity', 'uam', 'freefall', 'graphs-detail', 'freefall-meas', 'quiz'];
  const pages = sectionPagesForBank(notesRoot, 'QB_202');
  assert.deepEqual(pages.map(page => relative(notesRoot, page)),
    sectionFiles.map(file => `notes/book2/ch02-velocity-and-acceleration/${file}.html`));
  const id = sectionIdForPage('QB_202', pages[0]);
  assert.equal(id, 'book2/ch02/speed-velocity');
  assert.deepEqual(bankForSection(notesRoot, id), { bank: 'QB_202', page: pages[0] });
  assert.ok(pages.every(page => pageMatches(notesRoot, 'QB_202', page, 'book2/ch02')));
});
