/* A finite chapter-2 path trace. Unenhanced SVG and the final frame are the
   same diagram. There is no auto-repeat and no motion in reduced-motion/print. */
(function () {
  "use strict";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const clamp = (n) => Math.min(1, Math.max(0, n));
  document.querySelectorAll(".medical-trace").forEach((stage) => {
    const replay = stage.querySelector(".stage-replay");
    const traces = Array.from(stage.querySelectorAll("[data-trace],[data-appear]"), (el) => {
      const [start,end] = (el.dataset.trace || el.dataset.appear).split(",").map(Number);
      return {el,start,end,draw: el.hasAttribute("data-trace")};
    });
    const token = getComputedStyle(stage).getPropertyValue("--fig-anim").trim();
    const ms = parseFloat(token) * (token.endsWith("ms") ? 1 : 1000);
    const duration = ms > 0 ? ms : 1400;
    let visible = false, started = false, active = false;
    let elapsed = 0, last = null, raf = 0;
    function paint(p) {
      for (const {el,start,end,draw} of traces) {
        const fraction = clamp((p-start)/(end-start));
        if (draw) {
          if (fraction === 1) {
            el.removeAttribute("pathLength");
            el.removeAttribute("stroke-dasharray");
            el.removeAttribute("stroke-dashoffset");
          } else {
            el.setAttribute("pathLength","1");
            el.setAttribute("stroke-dasharray","1 1");
            el.setAttribute("stroke-dashoffset",String(1-fraction));
          }
        } else {
          el.setAttribute("opacity",String(fraction));
        }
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
    replay.addEventListener("click", start);
    if (typeof IntersectionObserver === "function") {
      stage.setAttribute("data-motion-ready","");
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
        else { replay.hidden = false; }
      });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) pause();
        else resume();
      });
      addEventListener("beforeprint", settle);
    }
  });
})();
