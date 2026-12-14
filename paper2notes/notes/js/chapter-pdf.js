/* Single-chapter website PDF exporter and interactive preview studio.
 *
 * Shared across all nine books (46 chapters, 195 routes). Resolves one chapter's
 * real website routes from js/path-manifest.json (never combining chapters and
 * never linking past-paper PDFs), captures settled KaTeX/SVG/WebGL/2D-canvas
 * diagrams per section in isolated offscreen frames, and builds a redesigned A4
 * editorial PDF document previewable inline and printable via Save as PDF.
 *
 * Plain classic UMD script (like js/path-picker.js) so generated pages load it
 * with one <script src> and node --test can import pure functions directly.
 */
(function (root, factory) {
  if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory();
  } else {
    root.P2NChapterPdf = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STRIP_SELECTOR = [
    '.p2n-top', '.topbar', '.p2n-foot',
    '.page-tools', '.p2n-page-tools', '.p2n-chapter-pdf-card',
    '.section-dse', '.lo-quiz', '#quiz', '.elective-practice',
    '.quiz-slides', '.quiz-nav',
    '.next', '.pager', '.idea-jump', '.idea-nav', '.idea-chips',
    '.stage-replay', '[data-circuit-replay]', '.question-notes-control',
    '.deploy-commit-footer', '.orbit-hint', '.stage-controls', '.scene-toolbar',
    'button[data-reveal]', 'script'
  ].join(',');

  var DOC_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/></svg>';

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ------------------------------------------------------------------ *
   * Pure logic (testable in Node without a DOM).
   * ------------------------------------------------------------------ */

  function resolveChapterPlan(manifest, chapterId) {
    if (!Array.isArray(manifest)) throw new Error('Expected navigation manifest array');
    var chapter = manifest.find(function (n) { return n.kind === 'chapter' && n.id === chapterId; });
    if (!chapter) throw new Error('Unknown chapter: ' + chapterId);
    var book = manifest.find(function (n) { return n.kind === 'book' && n.id === chapter.parent; }) || {
      id: chapter.parent,
      label: 'Book ' + String(chapter.parent || '').replace(/^book/, ''),
      title: ''
    };
    var sections = manifest.filter(function (n) { return n.parent === chapter.id && n.kind === 'section'; });
    var summary = manifest.find(function (n) { return n.parent === chapter.id && n.kind === 'summary'; }) || null;
    var parts = sections.concat(summary ? [summary] : []);
    var isSinglePage = parts.length === 0;
    var sourcePages = isSinglePage
      ? [{ id: chapter.id, kind: 'chapter', label: chapter.label, title: chapter.title, route: chapter.route }]
      : parts;
    return {
      bookId: book.id,
      bookLabel: book.label,
      bookTitle: book.title || book.label,
      chapterId: chapter.id,
      chapterLabel: chapter.label,
      chapterTitle: chapter.title,
      chapterRoute: chapter.route,
      isSinglePage: isSinglePage,
      sectionCount: sections.length,
      hasSummary: !!summary,
      sourcePages: sourcePages,
      sourceRoutes: sourcePages.map(function (p) { return p.route; })
    };
  }

  function chapterFilename(plan) {
    var slug = String(plan.chapterId || 'chapter')
      .toLowerCase()
      .replace(/\//g, '-')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return slug + '.pdf';
  }

  function stripExcludedMarkupString(html) {
    // Pure-string safeguard for unit tests and non-DOM assembly paths:
    // removes past-paper decks, quiz blocks, and page-tools buttons.
    var out = String(html || '');
    out = out.replace(/<script\b[\s\S]*?<\/script>/gi, '');
    out = out.replace(/<section\b[^>]*\bclass="[^"]*\b(?:section-dse|lo-quiz|elective-practice)\b[^"]*"[^>]*>[\s\S]*?<\/section>/gi, '');
    out = out.replace(/<(?:section|div)\b[^>]*\bid="quiz"[^>]*>[\s\S]*?<\/(?:section|div)>/gi, '');
    out = out.replace(/<p\b[^>]*\bclass="[^"]*\b(?:page-tools|p2n-page-tools)\b[^"]*"[^>]*>[\s\S]*?<\/p>/gi, '');
    out = out.replace(/<section\b[^>]*\bclass="[^"]*\bp2n-chapter-pdf-card\b[^"]*"[^>]*>[\s\S]*?<\/section>/gi, '');
    out = out.replace(/<footer\b[^>]*\bclass="[^"]*\bdeploy-commit-footer\b[^"]*"[^>]*>[\s\S]*?<\/footer>/gi, '');
    return out;
  }

  function buildChapterPrintDocument(plan, sections, options) {
    var opts = options || {};
    var stylesheets = Array.isArray(opts.stylesheets) ? opts.stylesheets : [];
    var inlineStyles = Array.isArray(opts.inlineStyles) ? opts.inlineStyles : [];
    var printStylesheet = opts.printStylesheet || '';
    var includeAnswers = opts.includeCheckAnswers !== false;
    var docBaseName = chapterFilename(plan).replace(/\.pdf$/i, '');
    var runningTitle = (plan.bookLabel + ' · ' + plan.chapterLabel + ' — ' + plan.chapterTitle).toUpperCase();
    var editionLabel = plan.isSinglePage
      ? 'Complete chapter · Website notes'
      : (plan.sectionCount + (plan.sectionCount === 1 ? ' section' : ' sections') + (plan.hasSummary ? ' + summary' : '') + ' · Website notes');

    var tocItems = [];
    if (Array.isArray(opts.tocItems) && opts.tocItems.length) {
      tocItems = opts.tocItems;
    } else if (!plan.isSinglePage) {
      tocItems = (sections || []).map(function (sec) {
        return {
          num: sec.kind === 'summary' ? 'Σ' : sec.label,
          title: sec.kind === 'summary' ? 'Chapter summary' : sec.title
        };
      });
    }

    var tocHtml = tocItems.length
      ? '<ol class="p2n-pdf-toc">' + tocItems.map(function (item) {
          return '<li><span class="p2n-pdf-toc-num">' + escapeHtml(item.num) + '</span><span>' + escapeHtml(item.title) + '</span></li>';
        }).join('') + '</ol>'
      : '';

    var ledeHtml = opts.lede ? '<p class="p2n-pdf-cover-lede">' + escapeHtml(opts.lede) + '</p>' : '';

    var bodySections = (sections || []).map(function (sec) {
      var cleanBody = stripExcludedMarkupString(sec.bodyHtml || '');
      if (plan.isSinglePage) {
        return '<article class="p2n-pdf-section p2n-pdf-section--complete"><div class="p2n-pdf-section-body">' + cleanBody + '</div></article>';
      }
      var isSummary = sec.kind === 'summary';
      var badge = isSummary ? 'Σ' : sec.label;
      var heading = isSummary ? 'Chapter summary' : sec.title;
      return '<article class="p2n-pdf-section' + (isSummary ? ' p2n-pdf-section--summary' : '') + '">' +
        '<header class="p2n-pdf-sec-banner">' +
        '<span class="p2n-pdf-sec-num">' + escapeHtml(badge) + '</span>' +
        '<h2 class="p2n-pdf-sec-heading">' + escapeHtml(heading) + '</h2>' +
        '</header>' +
        '<div class="p2n-pdf-section-body">' + cleanBody + '</div>' +
        '</article>';
    }).join('\n');

    var sheetLinks = stylesheets.map(function (href) {
      return '<link rel="stylesheet" href="' + escapeHtml(href) + '">';
    }).join('\n');
    var styleBlocks = inlineStyles.map(function (css) {
      return '<style>' + css + '</style>';
    }).join('\n');
    var printLink = printStylesheet
      ? '<link rel="stylesheet" href="' + escapeHtml(printStylesheet) + '">'
      : '';

    return '<!DOCTYPE html>\n' +
      '<html lang="en" class="p2n-pdf-doc">\n' +
      '<head>\n' +
      '<meta charset="utf-8">\n' +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      '<title>' + escapeHtml(docBaseName) + '</title>\n' +
      '<link rel="preconnect" href="https://fonts.googleapis.com">\n' +
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Nunito:wght@400;600;700;800&family=JetBrains+Mono:wght@500;700&display=swap">\n' +
      sheetLinks + '\n' +
      styleBlocks + '\n' +
      printLink + '\n' +
      '</head>\n' +
      '<body class="p2n-pdf-body" data-pdf-book="' + escapeHtml(plan.bookId) + '" data-pdf-chapter="' + escapeHtml(plan.chapterId) + '" data-pdf-answers="' + (includeAnswers ? 'show' : 'hide') + '">\n' +
      '<div class="p2n-pdf-running-source" data-running-title="' + escapeHtml(runningTitle) + '" aria-hidden="true"></div>\n' +
      '<div class="p2n-pdf-sheet">\n' +
      '<header class="p2n-pdf-cover">\n' +
      '<div class="p2n-pdf-cover-top">' +
      '<span class="p2n-pdf-brand-pill">' + escapeHtml(plan.bookLabel + ' · ' + plan.chapterLabel) + '</span>' +
      '<span class="p2n-pdf-edition">' + escapeHtml(editionLabel) + '</span>' +
      '</div>\n' +
      '<h1 class="p2n-pdf-cover-title">' + escapeHtml(plan.chapterTitle) + '</h1>\n' +
      ledeHtml + '\n' +
      tocHtml + '\n' +
      '</header>\n' +
      bodySections + '\n' +
      '<footer class="p2n-pdf-footer-end">' +
      '<span>paper2notes · ' + escapeHtml(plan.bookLabel + ' · ' + plan.chapterLabel) + '</span>' +
      '<span>' + escapeHtml(chapterFilename(plan)) + '</span>' +
      '</footer>\n' +
      '</div>\n' +
      '</body>\n' +
      '</html>\n';
  }

  /* ------------------------------------------------------------------ *
   * Browser capture & interactive Studio modal.
   * ------------------------------------------------------------------ */

  var api = {
    resolveChapterPlan: resolveChapterPlan,
    chapterFilename: chapterFilename,
    stripExcludedMarkupString: stripExcludedMarkupString,
    buildChapterPrintDocument: buildChapterPrintDocument,
    openChapterPdf: null
  };

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return api;
  }

  var scriptEl = document.currentScript;
  var manifestUrl = scriptEl && scriptEl.getAttribute('data-manifest')
    ? new URL(scriptEl.getAttribute('data-manifest'), location.href).href
    : new URL('../js/path-manifest.json', location.href).href;
  var notesRootUrl = new URL('../', manifestUrl).href;
  var printCssUrl = new URL('css/chapter-pdf-print.css', notesRootUrl).href;
  var manifestPromise = null;
  var modalState = null;

  function loadManifest() {
    if (!manifestPromise) {
      manifestPromise = fetch(manifestUrl).then(function (res) {
        if (!res.ok) throw new Error('Manifest HTTP ' + res.status);
        return res.json();
      });
    }
    return manifestPromise;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function nextFrames(count) {
    return new Promise(function (resolve) {
      var remaining = count || 2;
      function step() {
        remaining -= 1;
        if (remaining <= 0) resolve();
        else requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    });
  }

  function resolveRelativeUrls(rootEl, baseUrl) {
    rootEl.querySelectorAll('[src]').forEach(function (el) {
      var val = el.getAttribute('src');
      if (!val || /^(?:data:|blob:|https?:|\/\/)/i.test(val)) return;
      try { el.setAttribute('src', new URL(val, baseUrl).href); } catch (e) {}
    });
    rootEl.querySelectorAll('a[href]').forEach(function (el) {
      var val = el.getAttribute('href');
      if (!val || val.charAt(0) === '#' || /^(?:mailto:|tel:|javascript:|https?:|\/\/)/i.test(val)) return;
      try { el.setAttribute('href', new URL(val, baseUrl).href); } catch (e) {}
    });
  }

  function snapshotCanvases(liveMain, clonedMain) {
    var liveCanvases = Array.prototype.slice.call(liveMain.querySelectorAll('canvas'));
    var clonedCanvases = Array.prototype.slice.call(clonedMain.querySelectorAll('canvas'));
    for (var i = 0; i < liveCanvases.length && i < clonedCanvases.length; i += 1) {
      var liveCanvas = liveCanvases[i];
      var cloneCanvas = clonedCanvases[i];
      try {
        if (!liveCanvas.width || !liveCanvas.height) continue;
        var dataUrl = liveCanvas.toDataURL('image/png');
        if (!dataUrl || dataUrl === 'data:,') continue;
        var img = document.createElement('img');
        img.className = 'p2n-pdf-canvas-img';
        img.src = dataUrl;
        img.alt = liveCanvas.getAttribute('aria-label') || 'Chapter diagram';
        var rect = liveCanvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          img.style.aspectRatio = Math.round(rect.width) + ' / ' + Math.round(rect.height);
        }
        cloneCanvas.parentNode.replaceChild(img, cloneCanvas);
      } catch (e) {
        // Keep original canvas element if tainted or unsupported
      }
    }
  }

  function releaseWebglContexts(liveDoc) {
    try {
      liveDoc.querySelectorAll('canvas').forEach(function (c) {
        var gl = c.getContext('webgl2') || c.getContext('webgl');
        if (gl) {
          var ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        }
      });
    } catch (e) {}
  }

  function extractFromDocument(doc, pageUrl, pageMeta) {
    var liveMain = doc.querySelector('main') || doc.body;
    var stylesheets = [];
    var inlineStyles = [];

    doc.querySelectorAll('link[rel="stylesheet"]').forEach(function (link) {
      var href = link.getAttribute('href');
      if (!href) return;
      if (/chapter-pdf(?:-print)?\.css|book-practice\.css|book-layout\.css|question-notes\.css/i.test(href)) return;
      try {
        stylesheets.push(new URL(href, pageUrl).href);
      } catch (e) {}
    });

    doc.querySelectorAll('head style').forEach(function (style) {
      if (style.textContent && style.textContent.trim()) {
        inlineStyles.push(style.textContent);
      }
    });

    var clone = liveMain.cloneNode(true);
    snapshotCanvases(liveMain, clone);

    clone.querySelectorAll(STRIP_SELECTOR).forEach(function (el) {
      if (el.parentNode) el.parentNode.removeChild(el);
    });
    clone.querySelectorAll('details.worked').forEach(function (d) {
      d.setAttribute('open', '');
    });
    resolveRelativeUrls(clone, pageUrl);

    var ledeEl = liveMain.querySelector(':scope > p.lede');
    var lede = ledeEl ? ledeEl.textContent.replace(/\s+/g, ' ').trim() : '';

    var ideaToc = [];
    if (pageMeta.kind === 'chapter') {
      clone.querySelectorAll('section.idea > header h2, section.idea > h2').forEach(function (h2) {
        var copy = h2.cloneNode(true);
        var numEl = copy.querySelector('.sec-num');
        var num = numEl ? numEl.textContent.trim() : '';
        if (numEl && numEl.parentNode) numEl.parentNode.removeChild(numEl);
        // Drop KaTeX's hidden MathML annotation so headings keep only visible text.
        copy.querySelectorAll('.katex-mathml, annotation').forEach(function (m) {
          if (m.parentNode) m.parentNode.removeChild(m);
        });
        var title = copy.textContent.replace(/\s+/g, ' ').trim();
        if (title) ideaToc.push({ num: num || '•', title: title });
      });
    }

    return {
      label: pageMeta.label,
      title: pageMeta.title,
      kind: pageMeta.kind,
      bodyHtml: clone.innerHTML,
      stylesheets: stylesheets,
      inlineStyles: inlineStyles,
      lede: lede,
      ideaToc: ideaToc
    };
  }

  function captureRouteInOffscreenFrame(pageMeta) {
    var pageUrl = new URL(pageMeta.route, notesRootUrl).href;
    return new Promise(function (resolve, reject) {
      var frame = document.createElement('iframe');
      frame.className = 'p2n-pdf-offscreen';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;

      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        if (frame.parentNode) frame.parentNode.removeChild(frame);
        reject(new Error('Timed out loading ' + pageMeta.route));
      }, 20000);

      frame.addEventListener('load', function () {
        var win = frame.contentWindow;
        var doc = frame.contentDocument;
        if (!win || !doc) {
          clearTimeout(timer);
          if (frame.parentNode) frame.parentNode.removeChild(frame);
          reject(new Error('Cannot access frame for ' + pageMeta.route));
          return;
        }
        Promise.resolve(doc.fonts ? doc.fonts.ready : null)
          .catch(function () {})
          .then(function () {
            // Expand frame height so IntersectionObserver mounts every figure on the page.
            var fullH = Math.max(960, doc.documentElement.scrollHeight || 0, doc.body ? doc.body.scrollHeight : 0);
            frame.style.height = Math.min(fullH + 120, 14000) + 'px';
            return sleep(140);
          })
          .then(function () {
            // Scroll through stages so lazy observers always fire even on tall chapters.
            var stages = doc.querySelectorAll('.stage, canvas, figure.fig');
            stages.forEach(function (el) {
              try { el.scrollIntoView({ behavior: 'instant', block: 'center' }); } catch (e) {}
            });
            try { win.dispatchEvent(new Event('beforeprint')); } catch (e) {}
            return nextFrames(3);
          })
          .then(function () { return sleep(220); })
          .then(function () {
            var extracted = extractFromDocument(doc, pageUrl, pageMeta);
            releaseWebglContexts(doc);
            clearTimeout(timer);
            if (frame.parentNode) frame.parentNode.removeChild(frame);
            if (!settled) {
              settled = true;
              resolve(extracted);
            }
          })
          .catch(function (err) {
            releaseWebglContexts(doc);
            clearTimeout(timer);
            if (frame.parentNode) frame.parentNode.removeChild(frame);
            if (!settled) {
              settled = true;
              reject(err);
            }
          });
      });

      frame.src = pageUrl;
      document.body.appendChild(frame);
    });
  }

  function fetchChapterLede(plan) {
    if (plan.isSinglePage) return Promise.resolve('');
    var mapUrl = new URL(plan.chapterRoute, notesRootUrl).href;
    return fetch(mapUrl).then(function (r) { return r.ok ? r.text() : ''; }).then(function (html) {
      var m = html.match(/<p\s+class="lede"[^>]*>([\s\S]*?)<\/p>/i);
      return m ? m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
    }).catch(function () { return ''; });
  }

  function ensureModal() {
    if (modalState) return modalState;
    var backdrop = document.createElement('div');
    backdrop.className = 'p2n-pdf-backdrop';
    backdrop.hidden = true;
    backdrop.innerHTML =
      '<div class="p2n-pdf-dialog" role="dialog" aria-modal="true" aria-labelledby="p2n-pdf-dialog-title">' +
        '<div class="p2n-pdf-head">' +
          '<div class="p2n-pdf-head-info">' +
            '<div class="p2n-pdf-head-kicker">' +
              '<span class="p2n-pdf-pill" data-pdf-pill>Chapter PDF</span>' +
              '<span class="p2n-pdf-file" data-pdf-file></span>' +
            '</div>' +
            '<h2 id="p2n-pdf-dialog-title" data-pdf-title>Preparing chapter PDF…</h2>' +
          '</div>' +
          '<button type="button" class="p2n-pdf-close" data-pdf-close aria-label="Close PDF preview">Close</button>' +
        '</div>' +
        '<div class="p2n-pdf-bar">' +
          '<div class="p2n-pdf-status">' +
            '<div class="p2n-pdf-progress" aria-hidden="true"><span data-pdf-bar></span></div>' +
            '<span data-pdf-status-text>Loading chapter pages…</span>' +
          '</div>' +
          '<div class="p2n-pdf-controls">' +
            '<label class="p2n-pdf-toggle"><input type="checkbox" data-pdf-answers-toggle checked><span>Quick-check answers</span></label>' +
            '<button type="button" class="p2n-pdf-btn p2n-pdf-btn--secondary" data-pdf-open-tab disabled>Open full view</button>' +
            '<button type="button" class="p2n-pdf-btn p2n-pdf-btn--primary" data-pdf-save disabled>' + DOC_ICON_SVG + '<span>Save as PDF</span></button>' +
          '</div>' +
        '</div>' +
        '<div class="p2n-pdf-stage">' +
          '<iframe class="p2n-pdf-preview-frame" title="Chapter PDF preview"></iframe>' +
        '</div>' +
      '</div>';

    document.body.appendChild(backdrop);

    var state = {
      backdrop: backdrop,
      pill: backdrop.querySelector('[data-pdf-pill]'),
      file: backdrop.querySelector('[data-pdf-file]'),
      title: backdrop.querySelector('[data-pdf-title]'),
      bar: backdrop.querySelector('[data-pdf-bar]'),
      statusText: backdrop.querySelector('[data-pdf-status-text]'),
      answersToggle: backdrop.querySelector('[data-pdf-answers-toggle]'),
      openTabBtn: backdrop.querySelector('[data-pdf-open-tab]'),
      saveBtn: backdrop.querySelector('[data-pdf-save]'),
      closeBtn: backdrop.querySelector('[data-pdf-close]'),
      previewFrame: backdrop.querySelector('.p2n-pdf-preview-frame'),
      lastDocHtml: '',
      lastPlan: null,
      lastTrigger: null,
      runToken: 0
    };

    function close() {
      state.runToken += 1;
      state.backdrop.hidden = true;
      document.body.style.overflow = '';
      if (state.lastTrigger && typeof state.lastTrigger.focus === 'function') {
        state.lastTrigger.focus();
      }
    }

    state.closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', function (ev) {
      if (ev.target === backdrop) close();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !state.backdrop.hidden) close();
    });

    state.answersToggle.addEventListener('change', function () {
      var mode = state.answersToggle.checked ? 'show' : 'hide';
      if (state.previewFrame.contentDocument && state.previewFrame.contentDocument.body) {
        state.previewFrame.contentDocument.body.setAttribute('data-pdf-answers', mode);
      }
      if (state.lastDocHtml) {
        state.lastDocHtml = state.lastDocHtml.replace(/data-pdf-answers="(?:show|hide)"/, 'data-pdf-answers="' + mode + '"');
      }
    });

    state.saveBtn.addEventListener('click', function () {
      if (!state.previewFrame.contentWindow) return;
      state.previewFrame.contentWindow.focus();
      state.previewFrame.contentWindow.print();
    });

    state.openTabBtn.addEventListener('click', function () {
      if (!state.lastDocHtml) return;
      var blob = new Blob([state.lastDocHtml], { type: 'text/html;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
    });

    modalState = state;
    return state;
  }

  function openChapterPdf(chapterId, triggerEl) {
    var state = ensureModal();
    state.runToken += 1;
    var token = state.runToken;
    state.lastTrigger = triggerEl || document.activeElement;
    state.lastDocHtml = '';
    state.saveBtn.disabled = true;
    state.openTabBtn.disabled = true;
    state.bar.style.width = '10%';
    state.statusText.textContent = 'Reading chapter map…';
    state.previewFrame.srcdoc = '<!doctype html><html lang="en"><body style="margin:0;display:grid;place-items:center;min-height:100vh;font:600 15px/1.4 Nunito,system-ui,sans-serif;color:#475467;background:#ffffff">Preparing chapter PDF preview…</body></html>';
    state.backdrop.hidden = false;
    document.body.style.overflow = 'hidden';
    state.closeBtn.focus();

    return loadManifest().then(function (manifest) {
      if (token !== state.runToken) return null;
      var plan = resolveChapterPlan(manifest, chapterId);
      state.lastPlan = plan;
      state.pill.textContent = plan.bookLabel + ' · ' + plan.chapterLabel;
      state.file.textContent = chapterFilename(plan);
      state.title.textContent = plan.chapterTitle;

      var collected = [];
      var stylesSet = new Set();
      var inlineSet = new Set();
      var total = plan.sourcePages.length;

      var chain = fetchChapterLede(plan).then(function (mapLede) {
        var idx = 0;
        function next() {
          if (token !== state.runToken) return null;
          if (idx >= total) return mapLede;
          var pageMeta = plan.sourcePages[idx];
          idx += 1;
          var pct = Math.round(12 + (idx - 1) / total * 78);
          state.bar.style.width = pct + '%';
          state.statusText.textContent = 'Rendering ' + (pageMeta.kind === 'summary' ? 'Summary' : pageMeta.label) + ' (' + idx + ' of ' + total + ')…';
          return captureRouteInOffscreenFrame(pageMeta).then(function (sec) {
            if (token !== state.runToken) return null;
            collected.push(sec);
            sec.stylesheets.forEach(function (href) { stylesSet.add(href); });
            sec.inlineStyles.forEach(function (css) { inlineSet.add(css); });
            return next();
          });
        }
        return next();
      });

      return chain.then(function (mapLede) {
        if (token !== state.runToken) return null;
        var lede = mapLede || (collected[0] && collected[0].lede) || '';
        var tocItems = plan.isSinglePage && collected[0] ? collected[0].ideaToc : [];
        var docHtml = buildChapterPrintDocument(plan, collected, {
          stylesheets: Array.from(stylesSet),
          inlineStyles: Array.from(inlineSet),
          printStylesheet: printCssUrl,
          includeCheckAnswers: state.answersToggle.checked,
          lede: lede,
          tocItems: tocItems
        });
        state.lastDocHtml = docHtml;
        state.bar.style.width = '100%';
        state.statusText.textContent = 'Ready · ' + (plan.isSinglePage ? 'Complete chapter' : (plan.sectionCount + ' sections' + (plan.hasSummary ? ' + summary' : '')));
        state.previewFrame.srcdoc = docHtml;
        state.saveBtn.disabled = false;
        state.openTabBtn.disabled = false;
        return { plan: plan, docHtml: docHtml };
      });
    }).catch(function (err) {
      if (token !== state.runToken) return null;
      state.statusText.textContent = 'Could not prepare PDF: ' + (err && err.message ? err.message : String(err));
      return null;
    });
  }

  function wirePageButtons() {
    document.querySelectorAll('[data-chapter-pdf]').forEach(function (btn) {
      if (btn.getAttribute('data-chapter-pdf-ready')) return;
      btn.setAttribute('data-chapter-pdf-ready', 'true');
      var chapterId = btn.getAttribute('data-chapter-pdf');
      if (btn.hasAttribute('data-notes-export') && !btn.querySelector('svg')) {
        btn.innerHTML = DOC_ICON_SVG + '<span>Chapter PDF</span>';
      }
      btn.addEventListener('click', function (ev) {
        ev.preventDefault();
        openChapterPdf(chapterId, btn);
      });
    });
  }

  api.openChapterPdf = openChapterPdf;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wirePageButtons);
  } else {
    wirePageButtons();
  }

  return api;
});
