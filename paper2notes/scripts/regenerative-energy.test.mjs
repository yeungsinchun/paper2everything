import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const scenes = new Map();
const source = readFileSync(new URL('../notes/book8/ch03-buildings-and-transportation/js/figures.js', import.meta.url), 'utf8');
runInNewContext(source, { window: { B8Stage: { scene: (name, make) => scenes.set(name, make) } } });
const regen = scenes.get('regen')();
const C = { card: 'card', ink: 'ink', guide: 'guide', lineSoft: 'rail', chemical: 'battery',
  kinetic: 'kinetic', heat: 'heat', electric: 'electric', ink2: 'muted' };
const close = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-10, label + ': ' + a + ' != ' + b);

function shown(t, w, h) {
  const rects = [];
  const noop = () => {};
  regen.draw({ t, w, h, C, k: {
    rect(x, y, width, height, style) { rects.push({ x, y, width, height, colour: style.fill }); },
    line: noop, poly: noop, circle: noop, arrow: noop, label: noop, text: noop,
  } });
  const rails = rects.filter(r => r.colour === C.lineSoft && r.height === 14);
  assert.equal(rails.length, 3);
  return rails.map((rail, i) => {
    close(rail.width, w * 0.34, 'common scale width');
    const fills = rects.filter(r => r !== rail && r.x === rail.x && r.y === rail.y
      && r.height === rail.height && r.colour === [C.chemical, C.kinetic, C.heat][i]);
    assert.ok(fills.length <= 1, 'zero or one energy bar per rail');
    const f = (fills[0]?.width ?? 0) / rail.width;
    assert.ok(f >= 0 && f <= 1, 'fraction is inside its rail');
    return f;
  });
}

function expected(t) {
  const v = t < 3 ? t / 3 : t < 4.5 ? 1 : t < 8.5 ? 1 - (t - 4.5) / 4 : 0;
  const kinetic = 0.5 * v * v;
  const battery = t < 4.5 ? 1 - kinetic / 0.8 : 1 - 0.5 / 0.8 + (0.5 - kinetic) / 2;
  const heat = 1 - battery - kinetic;
  return [battery, kinetic, heat];
}

test('the three rendered energy bars conserve energy on the same scale at every phase', () => {
  assert.equal(regen.duration, 9.5);
  assert.equal(regen.settle, 6.2);
  const times = [0.0001, 0.001, 0.01, 8.49, 8.499];
  for (let i = 0; i <= 380; i++) times.push(i / 40);
  for (const [w, h] of [[278, 350], [348, 350], [716, 350]]) {
    for (const t of times) {
      const f = shown(t, w, h);
      const e = expected(t);
      f.forEach((value, i) => close(value, e[i], 'energy fraction at ' + t));
      close(f.reduce((sum, x) => sum + x, 0), 1, 'conservation at ' + t);
    }
  }
});

test('full initial battery, shared cruise fractions, partial recovery at the stop', () => {
  for (const [t, expectedFractions] of [[0, [1, 0, 0]], [3.5, [0.375, 0.5, 0.125]], [9.5, [0.625, 0, 0.375]]]) {
    shown(t, 348, 350).forEach((value, i) => close(value, expectedFractions[i], 'phase at ' + t));
  }
});
