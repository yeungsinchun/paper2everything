/* One finite CT viewing-angle clip. The authored final SVG is also the
   accessible static fallback; the same pair rotates around a fixed slice. */
(function () {
  "use strict";
  const stage = document.querySelector(".ct-motion");
  if (!stage || typeof IntersectionObserver !== "function") return;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const pair = stage.querySelector("[data-ct-pair]");
  const replay = stage.querySelector(".stage-replay");
  const samples = Array.from(stage.querySelectorAll("[data-sample]"), el => {
    const [start,end] = el.dataset.sample.split(",").map(Number);
    return {el,start,end};
  });
  const clamp = n => Math.min(1, Math.max(0,n));
  const token = getComputedStyle(stage).getPropertyValue("--fig-anim").trim();
  const ms = parseFloat(token) * (token.endsWith("ms") ? 1 : 1000);
  const duration = ms > 0 ? ms : 1400;
  let raf = 0, last = null, elapsed = 0;
  let visible = false, active = false, started = false;
  function paint(p) {
    pair.setAttribute("transform", "rotate(" + (150*p) + " 240 160)");
    for (const {el,start,end} of samples) {
      el.setAttribute("opacity", String(clamp((p-start)/(end-start))));
    }
  }
  function pause() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    last = null;
  }
  function settle() {
    pause();
    started = true;
    active = false;
    elapsed = duration;
    paint(1);
    replay.hidden = reduced.matches;
  }
  function tick(now) {
    raf = 0;
    if (reduced.matches) { settle(); return; }
    if (!active || !visible || document.hidden) { pause(); return; }
    if (last !== null) elapsed += Math.min(now-last,100);
    last = now;
    if (elapsed >= duration) settle();
    else {
      paint(elapsed/duration);
      raf = requestAnimationFrame(tick);
    }
  }
  function resume() {
    if (!raf && active && visible && !document.hidden && !reduced.matches) {
      raf = requestAnimationFrame(tick);
    }
  }
  function start() {
    if (reduced.matches) { settle(); return; }
    pause();
    started = true;
    active = true;
    elapsed = 0;
    replay.hidden = true;
    paint(0);
    resume();
  }
  stage.setAttribute("data-motion-ready","");
  replay.addEventListener("click", start);
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && entry.intersectionRatio >= 0.35;
    if (!visible) pause();
    else if (!started) start();
    else resume();
  }, {threshold: 0.35});
  if (reduced.matches) settle();
  observer.observe(stage);
  reduced.addEventListener("change", () => {
    if (reduced.matches) settle();
    else replay.hidden = false;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
    else resume();
  });
  addEventListener("beforeprint", settle);
})();
