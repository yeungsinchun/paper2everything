/* KaTeX auto-render for every book page: \(...\) inline, \[...\] and $$...$$ display.
   A single $ is not a delimiter, so prices such as $1.2/kW h stay text.
   Load after vendor/katex/katex.min.js and auto-render.min.js. */
(function () {
  "use strict";

  function renderMath(root) {
    if (!window.renderMathInElement) return;
    window.renderMathInElement(root, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "\\[", right: "\\]", display: true },
        { left: "\\(", right: "\\)", display: false }
      ],
      throwOnError: false,
      ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"]
    });
  }

  function bindPaperImages() {
    Array.from(document.querySelectorAll(".dse-paper")).forEach(function (fig) {
      var img = fig.querySelector("img");
      if (!img) return;
      function loaded() {
        fig.classList.add("is-loaded");
      }
      function missing() {
        fig.classList.remove("is-loaded");
        img.hidden = true;
      }
      img.addEventListener("load", loaded);
      img.addEventListener("error", missing);
      if (img.complete) {
        if (img.naturalWidth > 0) loaded();
        else missing();
      }
    });
  }

  window.renderNotesMath = renderMath;
  renderMath(document.body);
  bindPaperImages();
})();
