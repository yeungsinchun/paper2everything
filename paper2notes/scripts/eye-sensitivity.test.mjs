import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const scenes = new Map();
const source = readFileSync(new URL('../notes/book8/ch01-lighting/js/figures.js', import.meta.url), 'utf8');
runInNewContext(source, { window: { B8Stage: { scene: (name, make) => scenes.set(name, make) } } });
const eye = scenes.get('eye-curve')();
const flux = nm => Number.parseInt(eye.readouts({ lambda: nm }).flux, 10);
const close = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-9, label + ': ' + a + ' != ' + b);

test('the luminous-flux slider has its maximum of 683 lm at 555 nm', () => {
  assert.equal(flux(555), 683);
  const values = [];
  for (let nm = 400; nm <= 700; nm += 5) {
    const value = flux(nm);
    assert.ok(value >= 0 && value <= 683, 'impossible flux at ' + nm);
    if (nm !== 555) assert.ok(value < 683, 'off-peak slider maximum at ' + nm);
    if (values.length) {
      const last = values[values.length - 1];
      assert.ok(nm <= 555 ? value >= last : value <= last, 'unexpected direction at ' + nm);
    }
    values.push(value);
  }
  assert.equal(flux(550), 678);
  assert.equal(flux(560), 678);
});

function frame(nm, w, h) {
  const shapes = { curve: null, marker: null, label: null };
  const noop = () => {};
  eye.draw({ w, h, p: { lambda: nm }, C: {}, ctx: { fillRect: noop }, k: {
    poly(points) { shapes.curve = points; }, circle(x, y) { shapes.marker = [x, y]; },
    label(text, x, y, style) { shapes.label = { text, x, y, style }; },
    line: noop, arrow: noop, text: noop,
  } });
  return shapes;
}

test('the drawn curve includes its exact 555 nm peak, and marker and readout agree', () => {
  for (const [w, h] of [[278, 350], [348, 350], [716, 350]]) {
    const x555 = 36 + (555 - 400) / 300 * (w - 60);
    const y100 = h - 44 - (h - 44 - 34) / 1.08;
    const f = frame(555, w, h);
    assert.equal(f.curve.length, 301);
    const peak = f.curve.reduce((best, p) => p[1] < best[1] ? p : best);
    close(peak[0], x555, 'curve peak wavelength');
    close(peak[1], y100, 'curve peak sensitivity');
    close(f.marker[0], x555, 'marker peak wavelength');
    close(f.marker[1], y100, 'marker peak sensitivity');
    assert.equal(f.label.text, 'sensitivity ≈ 1.00');
    if (w < 520) {
      assert.equal(f.label.style.align, 'right');
      close(f.label.x, w - 8, 'compact readout anchor');
      close(f.label.y, 20, 'compact readout row');
    }
    for (const nm of [400, 450, 550, 555, 560, 600, 650, 700]) {
      const m = frame(nm, w, h);
      const sensitivity = (h - 44 - m.marker[1]) / (h - 44 - 34) * 1.08;
      assert.ok(sensitivity >= 0 && sensitivity <= 1 + 1e-12);
      assert.equal(Math.round(683 * sensitivity), flux(nm));
    }
  }
});
