(function () {
  "use strict";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  for (const stage of document.querySelectorAll(".state-motion")) {
    const replay = stage.querySelector(".stage-replay");
    const target = stage.querySelector(".trace");
    let played = false;
    function finish() { stage.classList.remove("running"); replay.hidden = reduced.matches; }
    function play() {
      if (reduced.matches) { finish(); return; }
      played = true; stage.classList.remove("running"); void stage.offsetWidth;
      replay.hidden = true; stage.classList.add("running");
    }
    target.addEventListener("animationend", finish);
    replay.addEventListener("click", play);
    reduced.addEventListener("change", finish);
    if (typeof IntersectionObserver === "function" && !reduced.matches) {
      const observer = new IntersectionObserver(entries => {
        if (!played && entries.some(entry => entry.intersectionRatio >= 0.35)) { observer.disconnect(); play(); }
      }, { threshold:0.35 });
      observer.observe(stage);
    } else finish();
  }
})();
