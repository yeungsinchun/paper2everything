/* One timeline renders each finite SVG clip; continuous figures suspend off screen. */
(function () {
  "use strict";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const canObserve = typeof IntersectionObserver === "function";
  const ease = (p, type) => type === "quadratic" ? p * p :
    type === "out" ? 1 - (1 - p) ** 2 : p;
  const clamp = (x) => Math.max(0, Math.min(1, x));
  document.querySelectorAll(".physics-figure[data-motion]").forEach(stage => {
    const continuous = stage.dataset.motion === "continuous";
    const clip = parseFloat(getComputedStyle(stage).getPropertyValue("--fig-anim")) * 1000 || 1400;
    const duration = continuous ? Number(stage.dataset.period) || 4000 : clip;
    const button = stage.querySelector(".stage-replay");
    const parts = Array.from(stage.querySelectorAll("[data-move],[data-rotate],[data-reveal],[data-fade]"));
    let frameId = 0, last = 0, elapsed = 0, started = false, visible = !canObserve;
    function paint(p) {
      for (const part of parts) {
        const start = Number(part.dataset.start || 0);
        const end = Number(part.dataset.end || 1);
        const phase = clamp((p - start) / Math.max(0.001, end - start));
        if (part.hasAttribute("data-move")) {
          const [x, y] = part.dataset.move.split(",").map(Number);
          part.setAttribute("transform", "translate(" + x * ease(phase, part.dataset.easeX) + " " + y * ease(phase, part.dataset.easeY) + ")");
        }
        if (part.hasAttribute("data-rotate")) {
          const [angle, x, y] = part.dataset.rotate.split(",").map(Number);
          part.setAttribute("transform", "rotate(" + angle * phase + " " + x + " " + y + ")");
        }
        if (part.hasAttribute("data-reveal")) {
          part.setAttribute("pathLength", "1");
          part.setAttribute("stroke-dasharray", "1");
          part.setAttribute("stroke-dashoffset", String(1 - phase));
        }
        if (part.hasAttribute("data-fade")) part.setAttribute("opacity", String(phase));
      }
    }
    function stop() {
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
      last = 0;
    }
    function tick(now) {
      if (last) elapsed += now - last;
      last = now;
      const p = continuous ? (elapsed % duration) / duration : clamp(elapsed / duration);
      paint(p);
      if (!continuous && p >= 1) {
        frameId = 0; last = 0;
        if (button) button.hidden = reduced.matches;
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }
    function start(reset) {
      if (reduced.matches) return;
      if (reset) { stop(); elapsed = 0; paint(0); }
      if (!continuous && elapsed >= duration) return;
      started = true;
      if (button) button.hidden = true;
      if (!frameId && visible && !document.hidden) frameId = requestAnimationFrame(tick);
    }
    function settle() {
      stop();
      paint(continuous ? 0.125 : 1);
      if (button) button.hidden = reduced.matches;
      if (!continuous) elapsed = duration;
    }
    if (button) button.addEventListener("click", () => start(true));
    // Without visibility information, stay settled until the reader explicitly replays.
    if (reduced.matches || !canObserve) settle();
    if (canObserve) {
      const observer = new IntersectionObserver(entries => {
        visible = entries.some(entry => entry.intersectionRatio >= 0.35);
        if (!visible) stop();
        else start(!started);
      }, {threshold: 0.35});
      observer.observe(stage);
    }
    reduced.addEventListener("change", () => {
      started = false;
      if (!reduced.matches && canObserve && visible) start(true);
      else settle();
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else if (visible && started) start(false); });
    addEventListener("beforeprint", settle);
  });
})();
