import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Exercise the actual registered scene; only record its figure-kit draw calls.
const scenes = new Map();
const source = readFileSync(new URL('../notes/book8/ch01-lighting/js/figures.js', import.meta.url), 'utf8');
runInNewContext(source, { window: { B8Stage: { scene: (name, make) => scenes.set(name, make) } } });
const scene = scenes.get('energy-levels')();
function frame(t, w, h) {
  const lines = [], labels = [];
  let electronY, photon = false;
  const k = {
    line(x1, y1, x2, y2) { if (y1 === y2) lines.push(y1); },
    circle(x, y, r, style) { if (style.fill === 'electron') electronY = y; },
    label(label) { labels.push(label); }, wave() { photon = true; }, text() {}, arrow() {},
    clamp: (x, lo, hi) => Math.max(lo, Math.min(hi, x)),
    lerp: (a, b, u) => a + (b - a) * u,
    smooth: u => u * u * (3 - 2 * u),
  };
  scene.draw({ t, w, h, k, C: { electron: 'electron' } });
  return { lines, labels, electronY, photon };
}

test('the electron only occupies the two participating levels and emission coincides with the drop', () => {
  for (const [w, h] of [[820, 350], [348, 350]]) {
    for (const cycle of [0, 1]) {
      for (let i = 0; i < 320; i++) {
        const u = (i + 0.5) / 320;
        const f = frame((cycle + u) * 3.2, w, h);
        assert.equal(f.lines.length, 3);
        const held = u >= 0.24 && u < 0.48;
        assert.equal(f.electronY, f.lines[held ? cycle + 1 : 0]);
        assert.equal(f.photon, u >= 0.48);
        assert.equal(f.labels.includes('energy in'), u < 0.24);
        assert.equal(f.labels.includes('excited state'), held);
        assert.equal(f.labels.includes('energy out'), u >= 0.48);
        assert.equal(f.labels.includes(cycle ? 'blue photon' : 'red photon'), f.photon);
      }
    }
  }
});
