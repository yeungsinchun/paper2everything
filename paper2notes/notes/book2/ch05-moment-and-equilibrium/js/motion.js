/* Autoplay a finite comparison once per figure. Static SVG survives JS/WebGL failures. */
(function () {
  "use strict";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  document.querySelectorAll(".moment-diagram.stage").forEach(stage => {
    const button = stage.querySelector(".stage-replay");
    const finishingElement = stage.querySelector(".lever-moving, .plumb-second");
    let played = false;
    function finish() {
      stage.classList.remove("running");
      button.hidden = reduced.matches;
    }
    function play() {
      if (reduced.matches) { finish(); return; }
      stage.classList.remove("running");
      void stage.offsetWidth;
      button.hidden = true;
      stage.classList.add("running");
      played = true;
    }
    finishingElement.addEventListener("animationend", finish);
    button.addEventListener("click", play);
    if (typeof IntersectionObserver === "function" && !reduced.matches) {
      const observer = new IntersectionObserver(entries => {
        if (!played && entries.some(entry => entry.isIntersecting)) {
          observer.disconnect();
          play();
        }
      }, { threshold: 0.35 });
      observer.observe(stage);
    } else {
      finish();
    }
    reduced.addEventListener("change", finish);
  });
})();
