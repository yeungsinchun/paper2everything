import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const NOTES = new URL('../notes/', import.meta.url);
const CHAPTER = 'book5/ch02-rate-of-decay-and-uses-of-radionuclides/js/';
const scripts = ['vendor/three/three.min.js', CHAPTER + 'diagrams3d.js', CHAPTER + 'notes.js']
  .map(path => readFileSync(new URL(path, NOTES), 'utf8'));

// Exercise the real scene/controller scripts and geometries without WebGL.
// Viewport and actual renderer review are separate from these state tests.
function harness(initialReduced, withObserver = true) {
  let now = 0;
  let frames = [];
  let observed = [];
  let intersect;
  let seed = 12345;
  const ready = [];
  const motionListeners = [];
  const preference = {
    matches: initialReduced,
    addEventListener(type, listener) { if (type === 'change') motionListeners.push(listener); },
  };
  const math = Object.create(Math);
  math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };

  function element(initial = {}, textContent = '') {
    const attrs = new Map(Object.entries(initial));
    const events = new Map();
    return {
      style: {},
      hidden: false,
      classList: { remove() {}, add() {} },
      offsetWidth: 300,
      textContent,
      value: '0',
      getAttribute: name => attrs.get(name) ?? null,
      setAttribute: (name, value) => attrs.set(name, String(value)),
      addEventListener(type, listener) {
        if (!events.has(type)) events.set(type, []);
        events.get(type).push(listener);
      },
      dispatchEvent(event) {
        for (const listener of events.get(event.type) ?? []) listener(event);
      },
      click() { this.dispatchEvent({ type: 'click' }); },
    };
  }

  const ids = new Map();
  const hosts = {};
  const outputs = {};
  const huds = {};
  for (const [name, id, dataOut] of [
    ['dice', 'decay-vis', []],
    ['halfN', 'halfn-vis', ['n', 'd', 'sum']],
    ['activityN', 'activityn-vis', []],
    ['activityA', 'activitya-vis', []],
    ['countbg', 'countbg-vis', ['rec', 'bg', 'corr']],
  ]) {
    const host = element({ 'data-scene': name, id });
    outputs[name] = Object.fromEntries(dataOut.map(key => [key, element()]));
    huds[name] = {};
    host.querySelector = selector => {
      if (selector === 'canvas') return element();
      const match = selector.match(/^\[data-hud="([^"]+)"\]$/);
      if (!match) return null;
      return huds[name][match[1]] ??= element();
    };
    host.closest = () => ({
      querySelector(selector) {
        const match = selector.match(/^\[data-out="([^"]+)"\]$/);
        return match ? outputs[name][match[1]] ?? null : null;
      },
    });
    ids.set(id, host);
    hosts[name] = host;
  }
  const replays = Object.fromEntries(['dice', 'halfN', 'countbg'].map(name => [
    name, element({ 'data-replay': hosts[name].getAttribute('id') }, 'Replay'),
  ]));
  const pauses = Object.fromEntries(['halfN', 'countbg'].map(name => [
    name, element({ 'data-pause': hosts[name].getAttribute('id'), 'aria-pressed': 'false' }, 'Pause'),
  ]));
  const half = element();
  const bg = element();
  const halfOut = element();
  const bgOut = element();
  const halfPresets = [0, 8, 16, 24].map(value => element({ 'data-half-set': String(value) }));
  const bgPresets = [0, 10, 40, 80].map(value => element({ 'data-bg-set': String(value) }));
  for (const [id, value] of Object.entries({
    'half-time': half, 'half-time-out': halfOut, 'bg-time': bg, 'bg-time-out': bgOut,
  })) ids.set(id, value);

  // A different section still receives its ordinary replay event; the new
  // controller guard is deliberately limited to these five rate scenes.
  const other = element({ 'data-scene': 'other-chapter-figure' });
  let otherReplays = 0;
  other.addEventListener('notes-replay', () => otherReplays++);
  const selectors = {
    '[data-scene]': Object.values(hosts),
    '.visual[data-autoplay]': [...Object.values(hosts), other],
    '[data-replay]': Object.values(replays),
    '[data-pause]': Object.values(pauses),
    '[data-half-set]': halfPresets,
    '[data-bg-set]': bgPresets,
  };

  const errors = [];
  const context = vm.createContext({
    console: { log() {}, warn() {}, error(...args) { errors.push(args.join(' ')); } },
    Math: math,
    performance: { now: () => now },
    matchMedia: () => preference,
    requestAnimationFrame: callback => frames.push(callback),
    document: {
      readyState: 'loading',
      addEventListener(type, callback) { if (type === 'DOMContentLoaded') ready.push(callback); },
      querySelectorAll: selector => selectors[selector] ?? [],
      querySelector: () => null,
      getElementById: id => ids.get(id) ?? null,
    },
    Event: class { constructor(type) { this.type = type; } },
    CustomEvent: class { constructor(type, data) { this.type = type; this.detail = data.detail; } },
    ...(withObserver ? {
      IntersectionObserver: class {
        constructor(callback) { intersect = callback; }
        observe(target) { observed.push(target); }
      },
    } : {}),
  });
  context.window = context;
  vm.runInContext(scripts[0], context, { filename: 'three.min.js' });
  const T = context.THREE;
  const mesh = () => new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial());
  context.P2NScene = {
    stage: () => ({
      scene: new T.Scene(),
      camera: new T.OrthographicCamera(),
      renderer: { render() {} },
      orbit: { nudge() {} },
    }),
    clamp01: t => Math.max(0, Math.min(1, t)),
    lerp: (a, b, t) => a + (b - a) * t,
    ball: mesh,
    box: mesh,
    axes() {},
    curveLine: () => new T.Line(),
    placeHud(el, _canvas, _camera, point) { if (el) el.anchor = [point.x, point.y]; },
  };
  vm.runInContext(scripts[1], context, { filename: 'diagrams3d.js' });
  vm.runInContext(scripts[2], context, { filename: 'notes.js' });
  ready.forEach(callback => callback());
  assert.deepEqual(errors, [], 'all builders booted');

  return {
    scenes: context.NotesScenes,
    replays, pauses, outputs, huds,
    half, halfOut, halfPresets, bg, bgOut, bgPresets,
    otherReplays: () => otherReplays,
    advance(ms) {
      now += ms;
      const turn = frames;
      frames = [];
      turn.forEach(callback => callback(now));
      assert.deepEqual(errors, []);
    },
    enter(isIntersecting = true) {
      assert.ok(intersect, 'observer is installed');
      intersect(observed.map(target => ({ target, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 })));
    },
    setReduced(matches) {
      preference.matches = matches;
      motionListeners.forEach(callback => callback({ matches }));
    },
  };
}

function checkStill(h) {
  assert.equal(h.scenes.dice.snapshot().throwsDone, 8);
  assert.equal(h.scenes.dice.snapshot().playing, false);
  assert.equal(h.scenes.halfN.snapshot().tDays, 24);
  assert.equal(h.scenes.halfN.snapshot().remaining, 5);
  assert.equal(h.scenes.halfN.snapshot().decayed, 35);
  assert.equal(h.scenes.halfN.snapshot().playing, false);
  assert.equal(h.scenes.countbg.snapshot().tH, 10);
  assert.equal(h.scenes.countbg.snapshot().recorded, 440);
  assert.equal(h.scenes.countbg.snapshot().corrected, 400);
  assert.equal(h.scenes.countbg.snapshot().playing, false);
  assert.equal(h.scenes.activityN.snapshot().nUndecayed, 16);
  assert.equal(h.scenes.activityN.snapshot().activityBq, 2000);
  assert.equal(h.scenes.activityA.snapshot().tDays, 8);
  assert.equal(h.scenes.activityA.snapshot().activityBq, 500);
}

test('initial reduced motion has meaningful stationary figures and synchronized controls', () => {
  const h = harness(true);
  h.advance(0);
  checkStill(h);
  const survivors = h.scenes.dice.snapshot().remaining;
  assert.ok(survivors > 0 && survivors < 100);
  assert.equal(h.huds.dice.live.textContent, survivors + ' undecayed · 8 throws');
  assert.equal(h.replays.dice.textContent, 'Resample');
  assert.equal(h.half.value, '24');
  assert.equal(h.halfOut.textContent, '24 d');
  assert.equal(h.halfPresets[3].getAttribute('aria-pressed'), 'true');
  assert.equal(h.outputs.halfN.n.textContent, 'N = 5.0 billion');
  assert.equal(h.outputs.halfN.d.textContent, 'D = 35.0 billion');
  assert.equal(h.bg.value, '10');
  assert.equal(h.bgOut.textContent, '10 h');
  assert.equal(h.bgPresets[1].getAttribute('aria-pressed'), 'true');
  assert.equal(h.outputs.countbg.rec.textContent, 'recorded = 440 min⁻¹');
  assert.ok(h.huds.countbg.rec.anchor[1] > h.huds.countbg.target.anchor[1] + 1,
    'recorded and target labels occupy different rows near their identical rate');
  assert.ok(h.huds.activityN.a.anchor[1] > 2.5, 'activity readout is above nuclei');
  assert.ok(h.huds.activityA.a.anchor[1] > 2.5, 'activity readout is above decay curve');
  for (const name of ['halfN', 'countbg']) {
    assert.equal(h.replays[name].hidden, true);
    assert.equal(h.replays[name].style.display, 'none');
    assert.equal(h.pauses[name].hidden, true);
    assert.equal(h.pauses[name].getAttribute('aria-pressed'), 'true');
  }

  h.enter();
  h.advance(5000);
  h.enter(false);
  h.enter();
  h.advance(5000);
  checkStill(h);
  assert.equal(h.scenes.dice.snapshot().remaining, survivors);
  assert.equal(h.otherReplays(), 2, 'unrelated autoplay wiring remains unchanged');
});

test('reduced-motion manual choices stay put on scroll re-entry; dice resamples instantly', () => {
  const h = harness(true);
  h.half.value = '16';
  h.half.dispatchEvent({ type: 'input' });
  h.bgPresets[2].click();
  h.enter();
  h.advance(2000);
  h.enter(false);
  h.enter();
  h.advance(4000);
  assert.equal(h.scenes.halfN.snapshot().tDays, 16);
  assert.equal(h.scenes.halfN.snapshot().remaining, 10);
  assert.equal(h.halfOut.textContent, '16 d');
  assert.equal(h.scenes.countbg.snapshot().tH, 40);
  assert.equal(h.scenes.countbg.snapshot().corrected, 50);
  assert.equal(h.bgOut.textContent, '40 h');
  h.replays.dice.click();
  const sample = h.scenes.dice.snapshot().remaining;
  assert.equal(h.scenes.dice.snapshot().throwsDone, 8);
  assert.equal(h.scenes.dice.snapshot().playing, false);
  h.advance(8000);
  assert.equal(h.scenes.dice.snapshot().remaining, sample);
  assert.equal(h.huds.dice.live.textContent, sample + ' undecayed · 8 throws');
  // Even direct API activation cannot create timed motion under the preference.
  h.scenes.halfN.play();
  h.scenes.countbg.play();
  h.advance(1000);
  assert.equal(h.scenes.halfN.snapshot().tDays, 16);
  assert.equal(h.scenes.countbg.snapshot().tH, 40);
  h.scenes.halfN.replay();
  h.scenes.countbg.replay();
  h.advance(1000);
  checkStill(h);
});

test('standard motion still autoplays, pauses, scrubs, replays, and ends', () => {
  const h = harness(false);
  h.enter();
  h.advance(800);
  assert.equal(h.scenes.dice.snapshot().throwsDone, 1);
  assert.equal(h.scenes.halfN.snapshot().tDays, 1.6);
  assert.equal(h.scenes.countbg.snapshot().tH, 4);
  assert.equal(h.replays.dice.textContent, 'Replay');
  assert.equal(h.pauses.halfN.hidden, false);
  h.pauses.halfN.click();
  const pausedTime = h.scenes.halfN.snapshot().tDays;
  h.advance(800);
  assert.equal(h.scenes.halfN.snapshot().tDays, pausedTime);
  assert.equal(h.pauses.halfN.textContent, 'Play');
  h.pauses.halfN.click();
  h.advance(800);
  assert.ok(h.scenes.halfN.snapshot().tDays > pausedTime);
  h.halfPresets[2].click();
  assert.equal(h.scenes.halfN.snapshot().tDays, 16);
  assert.equal(h.scenes.halfN.snapshot().playing, false);
  assert.equal(h.halfOut.textContent, '16 d');
  h.replays.halfN.click();
  h.replays.countbg.click();
  h.replays.dice.click();
  assert.equal(h.scenes.dice.snapshot().throwsDone, 0);
  for (let i = 0; i < 8; i++) h.advance(800);
  assert.equal(h.scenes.dice.snapshot().throwsDone, 8);
  assert.equal(h.scenes.dice.snapshot().playing, false);
  h.advance(16000);
  assert.equal(h.scenes.halfN.snapshot().tDays, 24);
  assert.equal(h.scenes.halfN.snapshot().playing, false);
  assert.equal(h.scenes.countbg.snapshot().tH, 80);
  assert.equal(h.scenes.countbg.snapshot().playing, false);
  h.enter(false);
  h.enter();
  h.advance(800);
  assert.equal(h.scenes.dice.snapshot().throwsDone, 1);
  assert.ok(h.scenes.halfN.snapshot().tDays > 0 && h.scenes.halfN.snapshot().tDays < 24);
});

test('preference changes settle active clips, preserve manual selection and restore normal controls', () => {
  const h = harness(false);
  h.enter();
  h.advance(1000);
  h.setReduced(true);
  h.advance(1000);
  checkStill(h);
  h.halfPresets[1].click();
  h.bgPresets[2].click();
  h.advance(1000);
  assert.equal(h.scenes.halfN.snapshot().tDays, 8);
  assert.equal(h.scenes.countbg.snapshot().tH, 40);
  assert.equal(h.replays.dice.textContent, 'Resample');
  assert.equal(h.pauses.halfN.hidden, true);
  h.setReduced(false);
  h.advance(1000);
  assert.equal(h.replays.dice.textContent, 'Replay');
  assert.equal(h.pauses.halfN.hidden, false);
  assert.equal(h.scenes.halfN.snapshot().tDays, 8);
  assert.equal(h.scenes.countbg.snapshot().tH, 40);
  h.replays.halfN.click();
  h.advance(1000);
  assert.equal(h.scenes.halfN.snapshot().playing, true);
  assert.equal(h.scenes.halfN.snapshot().tDays, 2);
});

test('autoplay fallback without IntersectionObserver respects the motion preference', () => {
  const reduced = harness(true, false);
  reduced.advance(800);
  checkStill(reduced);
  const normal = harness(false, false);
  normal.advance(800);
  assert.equal(normal.scenes.dice.snapshot().throwsDone, 1);
  assert.equal(normal.scenes.halfN.snapshot().tDays, 1.6);
  assert.equal(normal.scenes.countbg.snapshot().tH, 4);
});
