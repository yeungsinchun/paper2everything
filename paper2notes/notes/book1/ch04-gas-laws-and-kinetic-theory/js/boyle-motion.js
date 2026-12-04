/* At every frame, both graph markers obey pV = constant. */
(function () {
  "use strict";
  const stage = document.getElementById("boyle-motion");
  if (!stage) return;
  const piston = document.getElementById("boyle-piston");
  const particles = Array.from(stage.querySelectorAll("[data-boyle-gas]"));
  const volume = document.getElementById("boyle-volume");
  const pressure = document.getElementById("boyle-pressure");
  const vDot = document.getElementById("boyle-v-dot");
  const inverseDot = document.getElementById("boyle-inverse-dot");
  const replay = stage.querySelector(".stage-replay");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let played = false, frame = 0;
  function paint(progress) {
    const v = 1 - 0.5 * progress;
    const p = 1 / v;
    const x = 50 + 250 * v;
    piston.setAttribute("d", "M" + x + " 30 V130");
    for (const particle of particles) particle.setAttribute("cx", 50 + 250 * v * Number(particle.dataset.boyleGas));
    volume.textContent = "V/V₀ = " + v.toFixed(2);
    pressure.textContent = "p/p₀ = " + p.toFixed(2);
    vDot.setAttribute("cx", 50 + 165 * v);
    vDot.setAttribute("cy", 310 - 55 * p);
    inverseDot.setAttribute("cx", 270 + 70 / v);
    inverseDot.setAttribute("cy", 310 - 55 * p);
  }
  function finish() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    paint(1); replay.hidden = reduced.matches;
  }
  function play() {
    played = true;
    if (reduced.matches) { finish(); return; }
    if (frame) cancelAnimationFrame(frame);
    replay.hidden = true;
    paint(0);
    const start = performance.now();
    const duration = parseFloat(getComputedStyle(stage).getPropertyValue("--fig-anim")) * 1000 || 1400;
    function tick(now) {
      const t = Math.min(1,(now - start) / duration);
      paint(1 - (1 - t) ** 2);
      if (t < 1) frame = requestAnimationFrame(tick);
      else finish();
    }
    frame = requestAnimationFrame(tick);
  }
  if (typeof IntersectionObserver === "function" && !reduced.matches) {
    const observer = new IntersectionObserver(entries => {
      if (!played && entries.some(entry => entry.intersectionRatio >= 0.35)) { observer.disconnect(); play(); }
    }, {threshold:0.35});
    observer.observe(stage);
  } else finish();
  replay.addEventListener("click", play);
  reduced.addEventListener("change", finish);
  addEventListener("beforeprint", finish);
})();
