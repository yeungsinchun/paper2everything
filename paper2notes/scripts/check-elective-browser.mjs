#!/usr/bin/env node
// Development browser check. Serve the repository root on 127.0.0.1:18641 first.
// Keep the pre-change notes snapshot described in docs/elective-exam-practice.md.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const script = readFileSync(new URL('./elective-practice.browser.mjs', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../practice/electives.json', import.meta.url), 'utf8'));
const { dse } = JSON.parse(readFileSync(new URL('../notes/qb/data/electives.json', import.meta.url), 'utf8'));
const cwd = fileURLToPath(new URL('../../', import.meta.url));
const env = { ...process.env, CHROME_DEVTOOLS_AXI_SESSION: process.env.CHROME_DEVTOOLS_AXI_SESSION || 'p2e-elective-check' };
const call = (args, input) => execFileSync('chrome-devtools-axi', args, { cwd, env, input, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
call(['open', 'http://127.0.0.1:18641/paper2notes/notes/index.html']);
for (const [width, height, spec] of [[1280, 800, '1280x800x1'], [390, 844, '390x844x1,mobile,touch']]) {
  call(['emulate', '--viewport', spec]);
  const output = call(['run'], script);
  process.stdout.write(output);
  const summaryLine = output.split('\n').find(line => line.startsWith('SUMMARY '));
  assert.ok(summaryLine, `Missing browser summary at ${width}×${height}`);
  const summary = JSON.parse(summaryLine.slice(8));
  assert.deepEqual(summary.failures, [], `Browser failures at ${width}×${height}`);
  assert.equal(summary.pages, manifest.pages.length);
  for (const kind of ['mc', 'lq']) {
    const qb = manifest.pages.reduce((sum, page) => sum + page[kind].length, 0);
    const placements = dse.filter(it => it.type === kind).reduce((sum, it) => sum + it.routes.length, 0);
    assert.equal(summary[kind], qb + placements);
  }
  const rows = output.split('\n').filter(line => line.startsWith('PASS '));
  assert.equal(rows.length, manifest.pages.length);
  for (const row of rows) {
    const state = JSON.parse(row.slice(row.indexOf('{')));
    assert.equal(state.width, width);
    assert.equal(state.height, height);
  }
  assert.ok(output.split('\n').some(line => line.startsWith('REFERENCE ')), 'Missing Book 1 regression comparison');
  assert.ok(output.split('\n').some(line => line.startsWith('BANK ')), 'Missing question bank checks');
}
console.log('Both viewport checks passed, including the unchanged Book 1 reference behavior.');
