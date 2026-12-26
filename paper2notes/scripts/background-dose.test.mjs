import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Intent: a reported mismatch. Section 1.2's shares and section 2.3's doses
// described the same background radiation, but gave radon and food different sizes.
const rows = (route, id) => {
  const html = readFileSync(new URL(`../notes/${route}`, import.meta.url), 'utf8');
  const table = new RegExp(`<table[^>]*id="${id}"[^>]*>([\\s\\S]*?)</table>`).exec(html)[1];
  const body = [...table.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
    .map(([, row]) => [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)].map(([, cell]) => cell.replace(/<[^>]+>/g, '')))
    .filter(cells => cells.length);
  return name => {
    const found = body.filter(([label]) => label.startsWith(name));
    assert.equal(found.length, 1, `${route} #${id}: one "${name}" row`);
    return found[0].slice(1).map(cell => Number.parseFloat(cell.replace(',', '')));
  };
};
const shares = rows('book5/ch01-radiation-and-radioactivity/25-2.html', 'background-notes-1');
const doses = rows('book5/ch02-rate-of-decay-and-uses-of-radionuclides/26-3.html', 'dose-notes-2');
const examinations = rows('book9/ch03-ionizing-medical-imaging/3-4.html', 'dose-scale-table');
const NATURAL = ['Radon', 'Rocks and soil', 'Cosmic rays', 'Food'];
const sum = names => names.reduce((total, name) => total + shares(name)[1], 0);

test('each background share in section 1.2 is that source’s dose out of the total', () => {
  const total = sum([...NATURAL, 'Artificial']);
  assert.equal(Number(total.toFixed(1)), shares('Total')[1]);
  for (const name of [...NATURAL, 'Artificial']) {
    const [share, dose] = shares(name);
    assert.equal(share, Math.round(100 * dose / total), name);
  }
});

test('section 2.3 and Book 9 section 3.4 give the same doses as section 1.2', () => {
  for (const name of NATURAL) assert.equal(doses(name)[0], shares(name)[1], name);
  const natural = Number(sum(NATURAL).toFixed(1));
  assert.equal(doses('All natural background')[0], natural);
  assert.equal(doses('Artificial background')[0], shares('Artificial')[1]);
  assert.equal(doses('Total background')[0], shares('Total')[1]);
  assert.equal(examinations('Annual natural background')[0], natural * 1000);
});
