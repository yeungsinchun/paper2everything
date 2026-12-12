import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Run the published scene and real Three.js geometries. Replace just the GL
// output and browser clock so the test can detect stray or duplicate frames.
const notes = new URL('../notes/', import.meta.url);
const script = path => readFileSync(new URL(path, notes), 'utf8');
const three = script('vendor/three/three.min.js');
const scenes = script('book7/js/diagrams3d.js');

function mount(name, initiallyReduced, { observer = true, legacy = false } = {}) {
  let time = 0, next = 0, draws = 0, scene, onVisibility, onIntersect, onPreference;
  const frames = new Map();
  const preference = { matches: initiallyReduced };
  if (legacy) preference.addListener = fn => { onPreference = fn; };
  else preference.addEventListener = (event, fn) => { if (event === 'change') onPreference = fn; };
  const replay = { hidden: false, addEventListener(type, fn) { if (type === 'click') this.click = fn; } };
  const canvas = { clientWidth: 348, clientHeight: 250 };
  const hostEvents = new Map();
  const host = {
    getAttribute: key => key === 'data-scene' ? name : null,
    querySelector: q => q === 'canvas.scene-canvas' ? canvas :
      q === '[data-replay]' && name === 'bohr-jump' ? replay : null,
    addEventListener(type, fn) { hostEvents.set(type, fn); },
    dispatchEvent(event) { hostEvents.get(event.type)?.(event); },
    classList: { add() { throw new Error('scene unexpectedly fell back instead of rendering'); } },
  };
  const document = {
    readyState: 'complete', hidden: false, documentElement: {},
    querySelectorAll: () => [host], dispatchEvent() {},
    addEventListener(type, fn) { if (type === 'visibilitychange') onVisibility = fn; },
  };
  const ctx = vm.createContext({
    console, document, CustomEvent: class {}, Event: class { constructor(type) { this.type = type; } }, performance: { now: () => time },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => preference, addEventListener() {},
    requestAnimationFrame(fn) { frames.set(++next, fn); return next; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  ctx.window = ctx;
  if (observer) ctx.IntersectionObserver = class {
    constructor(fn) { onIntersect = fn; }
    observe() {}
  };
  vm.runInContext(three, ctx);
  ctx.THREE.WebGLRenderer = class {
    setPixelRatio() {} setClearColor() {} setSize() {}
    render(s) { scene = s; draws++; }
  };
  vm.runInContext(scenes, ctx);
  return {
    replay,
    setControl: params => ctx.NotesScenes[name].set(params),
    electronCount: () => scene.children.filter(o => o.visible &&
      o.geometry?.type === 'CircleGeometry' && o.material?.color?.getHexString() === '2a62a8').length,
    queued: () => frames.size,
    draws: () => draws,
    geometry() {
      // Include visible trail segments as well as moving markers.
      return JSON.stringify(scene.children.map(o => [
        o.visible, o.position.x, o.position.y, o.children.filter(c => c.visible).length,
      ]));
    },
    intersect(v) { onIntersect([{ isIntersecting: v }]); },
    hide(v) { document.hidden = v; onVisibility(); },
    prefer(v) { preference.matches = v; onPreference({ matches: v }); },
    tick(n = 1) {
      for (let i = 0; i < n; i++) {
        time += 50;
        const due = [...frames.values()]; frames.clear();
        for (const fn of due) fn(time);
      }
    },
  };
}

test('switching on reduced motion cancels the live loop and restores the complete initial still', () => {
  const h = mount('scatter-pudding', false);
  const settled = h.geometry();
  h.intersect(true); h.tick(12);
  assert.equal(h.queued(), 1);
  assert.notEqual(h.geometry(), settled);
  h.prefer(true);
  assert.equal(h.geometry(), settled);
  assert.equal(h.queued(), 0);
  const draws = h.draws();
  h.tick(80); h.intersect(false); h.intersect(true);
  assert.equal(h.draws(), draws, 'scrolling must not restart or repeatedly resimulate reduced motion');
  h.prefer(false); h.tick(8);
  assert.equal(h.queued(), 1);
  assert.notEqual(h.geometry(), settled);
});

test('a finite clip waits offscreen, plays once when motion returns, and Replay never duplicates frames', () => {
  const h = mount('bohr-jump', true);
  const still = h.geometry();
  assert.equal(h.replay.hidden, true);
  h.replay.click(); h.tick(5);
  assert.equal(h.geometry(), still);
  h.prefer(false);
  assert.equal(h.replay.hidden, false);
  assert.equal(h.queued(), 0);
  h.intersect(true); h.tick(7);
  assert.notEqual(h.geometry(), still);
  h.replay.click(); h.replay.click();
  assert.equal(h.queued(), 1);
  h.tick(70);
  assert.equal(h.queued(), 0, 'finite clip stops');
  h.intersect(false); h.intersect(true);
  assert.equal(h.queued(), 0, 'scroll re-entry does not replay an ended clip');
  h.replay.click();
  assert.equal(h.queued(), 1);
  h.prefer(true);
  assert.equal(h.replay.hidden, true);
  assert.equal(h.geometry(), still);
  assert.equal(h.queued(), 0);
});

test('restoring motion in a hidden tab waits for visibility, and rapid changes leave one clock', () => {
  const h = mount('bohr-jump', false);
  h.intersect(true); h.tick(3); h.hide(true);
  h.prefer(true); h.prefer(false);
  assert.equal(h.queued(), 0);
  h.hide(false);
  h.prefer(true); h.prefer(false); h.prefer(true); h.prefer(false);
  assert.equal(h.queued(), 1);
  h.intersect(false);
  assert.equal(h.queued(), 0);
  h.intersect(true); h.tick(4);
  assert.equal(h.queued(), 1);
});

test('legacy media listeners and the no-observer path still respect a live switch', () => {
  const h = mount('bohr-jump', true, { observer: false, legacy: true });
  assert.equal(h.queued(), 0);
  h.prefer(false); h.tick(2);
  assert.equal(h.queued(), 1);
  h.prefer(true);
  assert.equal(h.queued(), 0);
  assert.equal(h.replay.hidden, true);
});

test('changing the photocell metal redraws the reduced-motion still without a clock', () => {
  const h = mount('photocell', true);
  const original = h.geometry();
  assert.ok(h.electronCount() > 0, 'default sodium emits at 7 × 10¹⁴ Hz');
  h.setControl({ metal: 'zinc' });
  assert.equal(h.electronCount(), 0, 'zinc is below threshold at the same frequency');
  assert.notEqual(h.geometry(), original);
  assert.equal(h.queued(), 0);
  h.setControl({ metal: 'sodium' });
  assert.equal(h.geometry(), original);
  assert.equal(h.queued(), 0);
});
