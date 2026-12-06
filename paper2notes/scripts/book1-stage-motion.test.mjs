import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const runner = readFileSync(new URL('../notes/book1/js/diagrams3d.js', import.meta.url), 'utf8');

// Use the actual runner with simple canvas scenes and a deterministic frame clock.
function stage({ reduced = false, observer = true, continuous = false, still = false, legacyMedia = false } = {}) {
  const events = () => new EventTarget();
  const classes = new Set();
  const media = Object.assign(events(), { matches: reduced });
  let legacyChange;
  if (legacyMedia) {
    media.addEventListener = undefined;
    media.addListener = fn => { legacyChange = fn; };
  }
  let button = Object.assign(events(), { hidden: false, style: {} });
  button.parentNode = { removeChild() { button = null; } };
  const attributes = new Map([['data-scene', 'test']]);
  const canvas = {
    width: 320, height: 240, clientWidth: 320, clientHeight: 240,
    getContext: () => ({ setTransform() {}, clearRect() {}, fillRect() {} }),
  };
  const host = Object.assign(events(), {
    id: 'test-vis',
    getAttribute: name => attributes.get(name),
    setAttribute: (name, value) => attributes.set(name, value),
    querySelector: selector => selector === 'canvas.scene-canvas' ? canvas : button,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name) },
  });
  const doc = Object.assign(events(), {
    readyState: 'loading',
    querySelectorAll: selector => selector === '.stage[data-scene]' ? [host] : [],
  });
  let frames = new Map(), now = 0, nextId = 0, reportIntersection;
  const wnd = Object.assign(events(), {
    matchMedia: () => media,
    performance: { now: () => now },
    requestAnimationFrame: fn => { frames.set(++nextId, fn); return nextId; },
    cancelAnimationFrame: id => frames.delete(id),
    setTimeout: fn => { fn(); return 1; },
    clearTimeout() {},
  });
  runInNewContext(runner, {
    window: wnd, document: doc,
    IntersectionObserver: observer ? class {
      constructor(report) { reportIntersection = report; }
      observe(element) { assert.equal(element, host); }
    } : undefined,
  });
  let painted, controlValue = 1;
  const settle = still ? 0 : continuous ? 0.8 : 0.2;
  wnd.Book1Stage.register('test', {
    build: () => ({
      still, settle, duration: continuous || still ? undefined : 0.2,
      draw(t) { painted = { t, controlValue }; },
      set(_, value) { controlValue = value; },
    }),
  });
  doc.dispatchEvent(new Event('DOMContentLoaded'));
  return {
    get button() { return button; },
    get painting() { return painted; },
    get queued() { return frames.size; },
    settle,
    intersect(ratio) { reportIntersection?.([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]); },
    preference(value) {
      media.matches = value;
      const event = Object.assign(new Event('change'), { matches: value });
      if (legacyChange) legacyChange(event);
      else media.dispatchEvent(event);
    },
    changeControl(value) { host.dispatchEvent(Object.assign(new Event('stage-set'), { detail: { key: 'value', value } })); },
    print() { wnd.dispatchEvent(new Event('beforeprint')); },
    afterPrint() { wnd.dispatchEvent(new Event('afterprint')); },
    resize() { wnd.dispatchEvent(new Event('resize')); },
    replay() { button.dispatchEvent(new Event('click')); },
    elapse(ms = 50) {
      now += ms;
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(now);
    },
  };
}
function replayVisible(s, visible) {
  assert.equal(s.button.hidden, !visible);
}
function finish(s) {
  assert.equal(s.queued, 1);
  replayVisible(s, false);
  s.elapse(50);
  assert.ok(s.painting.t > 0 && s.painting.t < s.settle);
  for (let i = 0; i < 5; i++) s.elapse(50);
  assert.equal(s.painting.t, s.settle);
  assert.equal(s.queued, 0);
  replayVisible(s, true);
}

test('normal finite clip plays, offers Replay at its end, and can replay', () => {
  const s = stage();
  assert.equal(s.painting.t, s.settle);
  s.intersect(1);
  finish(s);
  s.replay(); finish(s);
});

test('initial reduced motion has a static still and hiding Replay; disabling it starts the visible clip', () => {
  const s = stage({ reduced: true });
  s.intersect(1); s.elapse();
  assert.equal(s.queued, 0);
  assert.equal(s.painting.t, s.settle);
  replayVisible(s, false);
  s.preference(false);
  finish(s);
});

test('enabling reduced motion stops a running finite clip; disabling offscreen keeps the teaching still until re-entry', () => {
  const s = stage();
  s.intersect(1); s.elapse();
  assert.ok(s.painting.t < s.settle);
  s.preference(true); s.elapse();
  assert.equal(s.queued, 0);
  assert.equal(s.painting.t, s.settle);
  replayVisible(s, false);
  s.intersect(0); s.preference(false); s.resize();
  assert.equal(s.queued, 0);
  assert.equal(s.painting.t, s.settle);
  s.intersect(1); finish(s);
});

test('continuous scenes settle and resume with the live preference but never acquire Replay', () => {
  const s = stage({ continuous: true });
  assert.equal(s.button, null);
  s.intersect(1); s.elapse();
  assert.notEqual(s.painting.t, s.settle);
  s.preference(true); s.changeControl(2); s.elapse();
  assert.deepEqual(s.painting, { t: s.settle, controlValue: 2 });
  assert.equal(s.queued, 0);
  s.preference(false); s.elapse();
  assert.equal(s.queued, 1);
  assert.ok(s.painting.t < s.settle);
});

test('missing viewport observation leaves finite clips manual-only and continuous scenes still', () => {
  const s = stage({ observer: false });
  assert.equal(s.queued, 0);
  assert.equal(s.painting.t, s.settle);
  replayVisible(s, true);
  s.replay(); finish(s);
  s.preference(true); replayVisible(s, false);
  s.preference(false); replayVisible(s, true);
  assert.equal(s.queued, 0);
  s.replay(); finish(s);
  const motion = stage({ observer: false, continuous: true });
  motion.preference(true); motion.preference(false); motion.resize(); motion.elapse();
  assert.equal(motion.queued, 0);
  assert.equal(motion.painting.t, motion.settle);
  assert.equal(motion.button, null);
});

test('control-only scenes stay interactive without a frame loop in both motion modes', () => {
  const s = stage({ still: true, reduced: true });
  s.intersect(1); s.changeControl(2);
  assert.deepEqual(s.painting, { t: 0, controlValue: 2 });
  s.preference(false); s.changeControl(3); s.resize();
  assert.deepEqual(s.painting, { t: 0, controlValue: 3 });
  assert.equal(s.queued, 0);
  assert.equal(s.button, null);
});

test('legacy media query change listeners also honor the current preference', () => {
  const s = stage({ reduced: true, legacyMedia: true });
  s.intersect(1); s.preference(false); finish(s);
});

test('printing renders the teaching still; leaving print restores manual replay and continuous motion', () => {
  const s = stage({ observer: false });
  s.replay(); s.elapse();
  s.print(); s.elapse();
  assert.equal(s.queued, 0);
  assert.equal(s.painting.t, s.settle);
  replayVisible(s, false);
  s.afterPrint(); replayVisible(s, true);
  s.replay(); finish(s);
  const loop = stage({ continuous: true });
  loop.intersect(1); loop.elapse(); loop.print();
  assert.equal(loop.queued, 0);
  assert.equal(loop.painting.t, loop.settle);
  loop.intersect(0); loop.intersect(1); loop.preference(true); loop.preference(false);
  assert.equal(loop.queued, 0);
  assert.equal(loop.painting.t, loop.settle);
  loop.afterPrint(); loop.elapse();
  assert.equal(loop.queued, 1);
  assert.ok(loop.painting.t < loop.settle);
});
