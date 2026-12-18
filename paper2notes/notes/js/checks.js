/* Concept checks and end-of-section DSE decks, shared by every book.
   Markup contract:
   - .check[data-check="mc"][data-answer="B"] > .choices > button[data-choice] ; .feedback ; .explain[hidden]
   - .check[data-check="tf"] > .tf-item[data-answer="true|false"] > button[data-tf] ; .feedback ; .explain[hidden]
   - .check > button[data-reveal] ; .model[hidden] (or .explain[hidden]) — full reasoning stays
     behind an explicit Show answer toggle, whatever the check type; it can be a
     retryable multiple-choice check and still keep its complete working hidden.
   - [data-notes-export] button: prints the page (Save as PDF in the dialog).
   - section[data-quiz="mc|lq"] > .quiz-slides > article.quiz-slide ; .quiz-status ;
     [data-quiz-prev] / [data-quiz-next]. Elective MC slides can supply a single
     data-quiz-answer letter (A–D) when no book key applies. Missing keys leave picks ungraded.
     LQ decks and slides marked data-practice-incomplete never add answer tiles.
     Optional deck attributes:
       data-quiz-pdf / data-quiz-section-pdf  link the whole-chapter and this-section PDFs;
       data-quiz-scan-export                  adds "Export PDF", printing the section's question scans;
       data-quiz-topic                        labels practice when no learning-objective list exists.
   - Each .quiz-slide also receives a .question-notes-control (.question-notes-toggle +
     .question-notes panel) from js/question-notes.mjs; see docs/QUESTION_NOTES.md.
   A wrong pick leaves the remaining choices live. After success, keep the original
   buttons for Retry and the full authored explanation for print. A data-summary on the
   check can introduce a separate worked solution or the detail behind a static figure.
   Optional book data: load js/quiz-data.js to set
     window.P2N_QUIZ = { paperLos: { "<paper id>": [syllabus LO stems] },
                         quizKeys: { "<paper id>": { option: "A-D", pct: <percent correct> } } }
   paperLos orders a deck by learning objective; quizKeys grades DSE MC picks.
   Read window.P2N_QUIZ lazily so pages that load quiz-data.js after checks.js still grade. */
(function () {
  "use strict";

  var questionNotesModule = new URL("question-notes.mjs", document.currentScript.src).href;

  function paperLos() {
    return (window.P2N_QUIZ && window.P2N_QUIZ.paperLos) || {};
  }

  function quizKeys() {
    return (window.P2N_QUIZ && window.P2N_QUIZ.quizKeys) || {};
  }

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function $all(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  function setFeedback(el, ok, text) {
    if (!el) return;
    el.textContent = text;
    el.className = "feedback " + (ok ? "ok" : "no");
  }

  function reveal(box) {
    $all(".explain[hidden]", box).forEach(function (ex) {
      if (ex.closest(".tf-item") && ex.closest(".tf-item") !== box) return;
      ex.hidden = false;
    });
  }

  function optionTable(reason) {
    var table = $(':scope > .reason-table', reason);
    return table?.tHead?.rows[0].cells[0].textContent === 'Option' ? table : null;
  }

  function otherChoices(box, buttons, table) {
    var panel = document.createElement('div');
    var rows = table ? Array.from(table.tBodies[0].rows) : [];
    // A single explanation can cover several letters. Keep those choices together
    // and do not guess a correction for letters explained only in the lead text.
    var groups = new Map();
    buttons.forEach(function (button) {
      var letter = button.dataset.choice;
      if (letter === box.dataset.answer) return;
      var row = rows.find(r => r.cells[0].textContent.includes(letter));
      var key = row || button;
      if (!groups.has(key)) {
        var group = document.createElement('div');
        group.className = 'mc-group';
        panel.append(group);
        groups.set(key, group);
      }
      var option = document.createElement('div');
      option.dataset.option = letter;
      // Preserve inline equations and superscripts without cloning a live button.
      option.append(...button.cloneNode(true).childNodes);
      groups.get(key).append(option);
    });
    rows.forEach(function (row) {
      var correction = document.createElement('div');
      correction.append(row.cells[0].textContent + ' ', ...row.cells[1].childNodes);
      groups.get(row).append(correction);
    });
    if (table) table.remove();
    return panel;
  }

  function prepareMcReview(box, buttons) {
    var reason = $(':scope > .explain', box);
    if (!reason) {
      // Two checks keep full working behind Show answer, even after a correct pick.
      reason = document.createElement('div');
      reason.className = 'explain';
      $('.feedback', box).after(reason);
    }
    var tools = document.createElement('div');
    tools.className = 'reason-tools mc-actions';
    var panels = new Map();
    function show(active) {
      panels.forEach(function (panel, toggle) {
        panel.hidden = toggle !== active;
        toggle.setAttribute('aria-expanded', String(!panel.hidden));
      });
    }
    function addPanel(name, label, panel) {
      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = name;
      toggle.textContent = label;
      panel.id = box.id + '-' + name;
      toggle.setAttribute('aria-controls', panel.id);
      toggle.addEventListener('click', () => show(panel.hidden ? toggle : null));
      panels.set(toggle, panel);
      tools.append(toggle);
    }
    addPanel('mc-others', 'Other choices', otherChoices(box, buttons, optionTable(reason)));
    var link = $('.reason-tools a', reason);
    var steps = $('.reason-tools', reason);
    if (link) {
      link.textContent = link.textContent.replace(/^View /, '');
      link.className = 'mc-figure';
      var figure = document.getElementById(link.hash.slice(1));
      var svg = $('.svg-fig > svg[viewBox]', figure);
      if (svg && box.dataset.summary) {
        // Reuse the static figure without duplicating its IDs. Animated figures
        // stay at their lesson anchors with their original controls and state.
        var detail = document.createElement('div');
        detail.className = 'visual svg-fig svg-narrow';
        var copy = document.createElementNS(svg.namespaceURI, 'svg');
        copy.setAttribute('viewBox', svg.getAttribute('viewBox'));
        copy.setAttribute('role', 'img');
        copy.setAttribute('aria-label', $('title', svg).textContent);
        var use = document.createElementNS(svg.namespaceURI, 'use');
        if (!svg.id) svg.id = figure.id + '-graphic';
        use.setAttribute('href', '#' + svg.id);
        copy.append(use);
        detail.append($(':scope > p', reason), copy, link);
        addPanel('mc-figure', link.textContent, detail);
        link.textContent = 'Original figure';
      } else {
        tools.append(link);
      }
      if (!steps.childElementCount) steps.remove();
    }
    if (box.dataset.summary) {
      var summary = document.createElement('p');
      summary.textContent = box.dataset.summary;
      reason.prepend(summary);
    }
    reason.append(tools, ...panels.values());
    show(null);
    return { reason, close: () => show(null) };
  }

  function initMc() {
    $all('.check[data-check="mc"]').forEach(function (box) {
      var choices = $('.choices', box);
      var buttons = $all('button[data-choice]', choices);
      var out = $('.feedback', box);
      out.setAttribute('role', 'status');
      var review;
      var working = $('button[data-reveal]', box);
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'mc-retry';
      retry.textContent = 'Retry';
      retry.hidden = true;
      $('h3', box).after(retry);
      retry.addEventListener('click', function () {
        if (review) {
          review.close();
          review.reason.hidden = true;
        }
        if (working) {
          if (working.getAttribute('aria-expanded') === 'true') working.click();
          if (review) review.reason.after(working);
          labelReveal(working);
        }
        retry.hidden = true;
        choices.removeAttribute('tabindex');
        choices.removeAttribute('aria-label');
        choices.removeAttribute('role');
        out.textContent = '';
        buttons.forEach(function (button) {
          button.hidden = button.disabled = false;
          button.classList.remove('correct', 'wrong');
        });
        buttons[0].focus();
      });
      buttons.forEach(function (btn, index) {
        btn.addEventListener('click', function () {
          retry.hidden = false;
          var focused = document.activeElement === btn;
          if (btn.dataset.choice !== box.dataset.answer) {
            btn.classList.add('wrong');
            btn.disabled = true;
            setFeedback(out, false, 'Not quite. Try another.');
            if (focused) buttons.slice(index + 1).concat(buttons).find(b => !b.disabled).focus({ preventScroll: true });
            return;
          }
          if (!review) review = prepareMcReview(box, buttons);
          buttons.forEach(function (button) {
            button.hidden = button !== btn;
            button.disabled = true;
            button.classList.remove('wrong');
          });
          btn.classList.add('correct');
          out.textContent = '';
          if (working) {
            $('.mc-actions', review.reason).append(working);
            labelReveal(working);
          }
          review.reason.hidden = false;
          choices.setAttribute('role', 'group');
          choices.setAttribute('aria-label', 'Correct answer: ' + btn.dataset.choice);
          choices.tabIndex = -1;
          choices.focus({ preventScroll: true });
          choices.scrollIntoView({ block: 'nearest' });
        });
      });
    });
  }

  function initTf() {
    $all("[data-check='tf']").forEach(function (box) {
      $all(".tf-item", box).forEach(function (item) {
        var answer = item.getAttribute("data-answer") === "true";
        var out = $(".feedback", item);
        $all("button[data-tf]", item).forEach(function (btn) {
          btn.addEventListener("click", function () {
            var pick = btn.getAttribute("data-tf") === "true";
            if (pick === answer) {
              $all("button[data-tf]", item).forEach(function (b) {
                b.disabled = true;
              });
              btn.classList.add("correct");
              setFeedback(out, true, "Right.");
            } else {
              btn.classList.add("wrong");
              btn.disabled = true;
              setFeedback(out, false, "Not quite. Try the other.");
              return;
            }
            reveal(item);
          });
        });
      });
    });
  }

  function labelReveal(btn) {
    var open = btn.getAttribute('aria-expanded') === 'true';
    if (btn.closest('.mc-actions')) btn.textContent = open ? 'Hide working' : 'Show working';
    else btn.textContent = open ? 'Hide answer' : btn.getAttribute('data-label-show');
  }

  function initReveals() {
    $all(".check").forEach(function (box) {
      var btn = $("button[data-reveal]", box);
      var target = $(".model, .explain", box);
      if (!btn || !target || btn.getAttribute("data-reveal-wired")) return;
      btn.setAttribute("data-reveal-wired", "true");
      btn.setAttribute("aria-expanded", "false");
      btn.setAttribute("aria-controls", target.id || (target.id = "reveal-" + Math.random().toString(36).slice(2, 8)));
      btn.setAttribute("data-label-show", btn.textContent.trim() || "Show answer");
      btn.addEventListener("click", function () {
        var open = target.hidden;
        target.hidden = !open;
        btn.setAttribute("aria-expanded", open ? "true" : "false");
        labelReveal(btn);
      });
    });
  }

  function initReasoning() {
    $all('.check .model, .check .explain').forEach(function (answer) {
      if (answer.closest('[data-quiz], #quiz')) return;
      var rows = $all(':scope > .reason-steps > [data-step], :scope > ol > li, :scope > .reason-table > tbody > tr, :scope > .eq', answer);
      var multipleChoice = answer.matches('.check[data-check="mc"] > .explain');
      if (multipleChoice && optionTable(answer)) rows = [];
      var figure = answer.closest('.idea')?.querySelectorAll('figure.fig[id]');
      var label = figure?.length === 1 && $('figcaption b', figure[0])?.textContent.trim();
      if (rows.length < 2 && !label) return;
      var tools = document.createElement('div');
      tools.className = 'reason-tools';
      if (rows.length > 1) {
        var step = -1;
        var note = $(':scope > .note', answer);
        var headers = $all('thead th', answer);
        rows.forEach(function (row, i) {
          if (row.tagName === 'LI') row.value = i + 1;
          $all('td', row).forEach(function (cell) {
            cell.dataset.heading = headers[cell.cellIndex].textContent;
          });
        });
        tools.innerHTML = '<button type="button" aria-pressed="false">Step by step</button>' +
          '<button type="button" hidden>Back</button><span role="status"></span>' +
          '<button type="button" data-next hidden>Next</button>';
        var [mode, back, status, next] = tools.children;
        function display(i) {
          step = i;
          var all = step < 0;
          rows.forEach(function (row, j) { row.hidden = !all && j !== step; });
          if (note) note.hidden = !all && step !== rows.length - 1;
          mode.setAttribute('aria-pressed', String(!all));
          mode.textContent = all ? 'Step by step' : 'Show all';
          back.hidden = next.hidden = all;
          back.disabled = step === 0;
          next.disabled = step === rows.length - 1;
          status.textContent = all ? '' : (step + 1) + ' / ' + rows.length;
        }
        mode.addEventListener('click', function () { display(step < 0 ? 0 : -1); });
        back.addEventListener('click', function () { display(step - 1); });
        next.addEventListener('click', function () { display(step + 1); });
        var initial = multipleChoice || rows.length > 2 ? 0 : -1;
        display(initial);
        $('.mc-retry', answer.closest('.check'))?.addEventListener('click', () => display(initial));
      }
      // Only a single illustration in this idea is unambiguous. Jump to its
      // live controls rather than copying a canvas without its animation state.
      if (label) {
        var link = document.createElement('a');
        link.textContent = 'View ' + (/^Fig\.?\s*\d+(?:\.\d+)*[a-z]?$/i.test(label) ? label : 'figure');
        link.href = '#' + figure[0].id;
        tools.append(link);
      }
      if (multipleChoice) answer.append(tools);
      else answer.prepend(tools);
    });
  }

  function numberChecks() {
    var n = 0;
    $all(".check").forEach(function (box) {
      var h = $("h3", box);
      if (!h || h.getAttribute("data-numbered")) return;
      n += 1;
      var label = box.getAttribute("data-check") === "sa" ? "Write it" : "Quick check";
      h.textContent = label + " " + n;
      h.removeAttribute("data-src");
      h.setAttribute("data-numbered", "true");
    });
  }


  function normalizeLo(text) {
    return (text || "").replace(/extension/gi, " ").replace(/\s+/g, " ").trim();
  }

  function loNumbersFor(paperId, loTexts) {
    var stems = paperLos()[paperId] || [];
    var nums = [];
    var i, j, lo, stem;
    for (i = 0; i < loTexts.length; i += 1) {
      lo = normalizeLo(loTexts[i]);
      for (j = 0; j < stems.length; j += 1) {
        stem = normalizeLo(stems[j]);
        if (stem && (lo.indexOf(stem) !== -1 || stem.indexOf(lo) !== -1)) {
          nums.push(i + 1);
          break;
        }
      }
    }
    if (!nums.length && loTexts.length) nums.push(loTexts.length);
    return nums;
  }

  /* Export notes as PDF: the browser's own print of this page (Save as PDF in
     the dialog). Print styles drop the top bar, page tools and quiz decks, so
     the PDF is the notes themselves. */
  function initNotesExport() {
    $all("[data-notes-export]").forEach(function (btn) {
      if (btn.getAttribute("data-notes-export-ready")) return;
      btn.setAttribute("data-notes-export-ready", "true");
      btn.addEventListener("click", function () { window.print(); });
    });
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  /* Export both decks. Only direct child figures belong to the question:
     include shared context and continuations, never nested answers or notes. */
  function sectionPapersHtml() {
    var title = (document.title || "").trim();
    var questionBank = !!$(".elective-practice[data-quiz]");
    var mixed = !!$("[data-practice-source='hkdse']");
    var sourceLabel = mixed ? "practice question" : questionBank ? "question-bank question" : "classified paper";
    var pages = [];
    var questionCount = 0;
    $all("[data-quiz]").forEach(function (deck) {
      var kind = deck.getAttribute("data-quiz") === "lq" ? "Long question" : "Multiple choice";
      $all(".quiz-slide", deck).forEach(function (slide) {
        var figures = $all(":scope > figure", slide).filter(function (figure) { return !!$("img", figure); });
        if (!figures.length) return;
        questionCount += 1;
        figures.forEach(function (figure, i) {
          var img = $("img", figure);
          var cap = $("figcaption", figure);
          var src = new URL(img.getAttribute("src"), location.href).href;
          var notice = i === 0 && $("[data-practice-notice]", slide);
          pages.push(
            '<section class="paper"><h2>' + escapeHtml(kind) + " · " +
            escapeHtml(cap ? cap.textContent.trim() : "") + "</h2>" +
            (notice ? "<p>" + escapeHtml(notice.textContent.trim()) + "</p>" : "") +
            '<img src="' + escapeHtml(src) + '" alt="' + escapeHtml(img.getAttribute("alt") || "") + '"></section>'
          );
        });
      });
    });
    return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">" +
      "<title>" + escapeHtml(title) + (mixed ? " – question bank and past papers" : questionBank ? " – question bank" : " – classified papers") + "</title>" +
      "<style>" +
      "body{margin:0;font:14px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1b2129;background:#fff}" +
      "h1{font-size:20px;margin:24px 24px 4px}" +
      ".lead{margin:0 24px 16px;color:#5d6673}" +
      ".paper{page-break-after:always;break-after:page;padding:16px 24px}" +
      ".paper:last-child{page-break-after:auto;break-after:auto}" +
      ".paper h2{font-size:15px;margin:0 0 10px;color:#5d6673}" +
      ".paper img{display:block;max-width:100%;height:auto}" +
      "@media print{h1,.lead{margin-top:0}.paper img{max-height:calc(100vh - 70px)}}" +
      "</style></head><body>" +
      "<h1>" + escapeHtml(title) + "</h1>" +
      '<p class="lead">' + questionCount + " " + sourceLabel + (questionCount === 1 ? "" : "s") +
      " for this section. Use Save as PDF in the print dialog.</p>" +
      pages.join("") + "</body></html>";
  }

  function exportSectionPapers() {
    var html = sectionPapersHtml();
    var win = window.open("", "_blank");
    if (!win) return;
    win.document.open();
    win.document.write(html);
    win.document.close();
    var imgs = Array.prototype.slice.call(win.document.images);
    var pending = 0;
    var subscribed = false;
    var printed = false;
    function go() {
      if (!subscribed || pending !== 0 || printed) return;
      printed = true;
      win.focus();
      win.print();
    }
    imgs.forEach(function (img) {
      if (img.complete) return;
      pending += 1;
      var settled = false;
      function done() {
        if (settled) return;
        settled = true;
        pending -= 1;
        go();
      }
      img.addEventListener("load", done);
      img.addEventListener("error", done);
      if (img.complete) done();
    });
    subscribed = true;
    go();
  }

  /* Group papers by their last matching learning objective. Elective decks
     without objectives keep the reviewed order and use the lesson topic. */
  function initQuizDecks() {
    $all("[data-quiz]").forEach(function (deck) {
      if (deck.getAttribute("data-quiz-ready")) return;
      deck.setAttribute("data-quiz-ready", "true");
      var slides = $all(".quiz-slide", deck);
      if (!slides.length) return;
      var status = $(".quiz-status", deck);
      var loTexts = $all(".lo-list li").map(function (li) {
        var p = $("p", li);
        return ((p ? p.textContent : li.textContent) || "").replace(/\s+/g, " ").trim();
      }).filter(Boolean);
      var playlist = slides.map(function (slide) {
        var nums = loNumbersFor(slide.id, loTexts);
        return { slide: slide, primary: nums.length ? nums[nums.length - 1] : 0 };
      }).sort(function (a, b) { return a.primary - b.primary; });
      var index = 0;
      var isLq = deck.getAttribute("data-quiz") === "lq";
      var slidesBox = $(".quiz-slides", deck) || deck;

      slides.forEach(function (slide) {
        $all(".quiz-lo, .quiz-lq, .quiz-also", slide).forEach(function (el) { el.parentNode.removeChild(el); });
        if (isLq || slide.hasAttribute("data-practice-incomplete")) return;
        if ($(".quiz-choices", slide)) return;
        var row = document.createElement("div");
        row.className = "quiz-choices";
        row.setAttribute("role", "group");
        row.setAttribute("aria-label", "Your answer: A, B, C or D");
        ["A", "B", "C", "D"].forEach(function (letter) {
          var b = document.createElement("button");
          b.type = "button";
          b.className = "quiz-letter";
          b.setAttribute("data-quiz-choice", letter);
          b.textContent = letter;
          row.appendChild(b);
        });
        slide.appendChild(row);
        var pct = document.createElement("p");
        pct.className = "quiz-pct";
        pct.setAttribute("aria-live", "polite");
        pct.hidden = true;
        slide.appendChild(pct);
      });

      var chapterPdf = deck.getAttribute("data-quiz-pdf");
      var sectionPdf = deck.getAttribute("data-quiz-section-pdf");
      if ((chapterPdf || sectionPdf) && !$("[data-quiz-export]", deck)) {
        var group = document.createElement("div");
        group.className = "quiz-export-group";
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", isLq ? "Export LQ PDF" : "Export MC PDF");
        if (sectionPdf) {
          var sec = document.createElement("a");
          sec.className = "quiz-export";
          sec.setAttribute("data-quiz-export", isLq ? "lq" : "mc");
          sec.setAttribute("data-quiz-scope", "section");
          sec.href = sectionPdf;
          sec.target = "_blank";
          sec.rel = "noopener";
          sec.textContent = "This section";
          group.appendChild(sec);
        }
        if (chapterPdf && sectionPdf) group.appendChild(document.createTextNode(" \u00b7 "));
        if (chapterPdf) {
          var chap = document.createElement("a");
          chap.className = "quiz-export";
          chap.setAttribute("data-quiz-export", isLq ? "lq" : "mc");
          chap.setAttribute("data-quiz-scope", "chapter");
          chap.href = chapterPdf;
          chap.target = "_blank";
          chap.rel = "noopener";
          chap.textContent = "Whole chapter";
          group.appendChild(chap);
        }
        var head = $("header", deck);
        if (head) head.appendChild(group);
        else deck.insertBefore(group, deck.firstChild);
      } else if (deck.hasAttribute("data-quiz-scan-export") && !$("[data-quiz-export]", deck)) {
        var exp = document.createElement("button");
        exp.type = "button";
        exp.className = "quiz-export";
        exp.setAttribute("data-quiz-export", "true");
        exp.textContent = "Export PDF";
        exp.addEventListener("click", exportSectionPapers);
        var expHead = $("header", deck);
        if (expHead) expHead.appendChild(exp);
        else deck.insertBefore(exp, deck.firstChild);
      }

      var loLabel = $(".quiz-lo", deck);
      if (!loLabel) {
        loLabel = document.createElement("p");
        loLabel.className = "quiz-lo";
        slidesBox.insertBefore(loLabel, slidesBox.firstChild);
      }
      var loNum = document.createElement("b");
      loNum.className = "quiz-lo-num";
      var loText = document.createElement("span");
      loText.className = "quiz-lo-text";
      var paperId = document.createElement("span");
      paperId.className = "quiz-paper-id";
      paperId.setAttribute("aria-hidden", "true");
      loLabel.textContent = "";
      loLabel.appendChild(loNum);
      loLabel.appendChild(document.createTextNode(" "));
      loLabel.appendChild(loText);
      loLabel.appendChild(paperId);

      var dots = null;
      if (status && status.parentNode) {
        var wrap = document.createElement("div");
        wrap.className = "quiz-progress";
        status.parentNode.insertBefore(wrap, status);
        wrap.appendChild(status);
        dots = document.createElement("div");
        dots.className = "quiz-dots";
        dots.setAttribute("aria-hidden", "true");
        wrap.appendChild(dots);
      }

      function paintDots(current) {
        if (!dots) return;
        dots.textContent = "";
        dots.hidden = playlist.length < 2;
        playlist.forEach(function (item) {
          var dot = document.createElement("span");
          var result = item.slide.getAttribute("data-quiz-result");
          dot.className = "quiz-dot" +
            (item === current ? " is-current" : "") +
            (result ? " is-" + result : "");
          dots.appendChild(dot);
        });
      }

      function show() {
        if (!playlist.length) return;
        if (index < 0) index = playlist.length - 1;
        if (index >= playlist.length) index = 0;
        var current = playlist[index];
        slides.forEach(function (slide) {
          var on = slide === current.slide;
          slide.hidden = !on;
          if (on) slide.classList.add("is-current");
          else slide.classList.remove("is-current");
        });
        var desc = loTexts[current.primary - 1] || "";
        loNum.textContent = !loTexts.length && deck.hasAttribute("data-quiz-topic") ? "Practice" : "LO " + current.primary;
        loText.textContent = desc || deck.getAttribute("data-quiz-topic") || "";
        var cap = $("figcaption", current.slide);
        paperId.textContent = cap ? cap.textContent.trim() : "";
        if (status) status.textContent = (index + 1) + " of " + playlist.length;
        paintDots(current);
      }

      function markChoice(letterBtn) {
        var slide = letterBtn.closest(".quiz-slide");
        if (!slide || slide.hasAttribute("data-practice-incomplete") || slide.getAttribute("data-quiz-marked")) return;
        var key = quizKeys()[slide.id] || { option: slide.getAttribute("data-quiz-answer") };
        if (!key || !key.option) {
          /* No key for this paper, so the pick cannot be graded. Keep the
             student's letter and say so, rather than leaving a dead tile. */
          $all("[data-quiz-choice]", slide).forEach(function (b) {
            b.classList.toggle("is-picked", b === letterBtn);
          });
          var un = $(".quiz-pct", slide);
          if (un) {
            un.hidden = false;
            un.className = "quiz-pct is-unkeyed";
            un.textContent = "Answer key not available for this paper.";
          }
          return;
        }
        slide.setAttribute("data-quiz-marked", "true");
        var right = letterBtn.getAttribute("data-quiz-choice") === key.option;
        slide.setAttribute("data-quiz-result", right ? "right" : "wrong");
        $all("[data-quiz-choice]", slide).forEach(function (b) {
          var choice = b.getAttribute("data-quiz-choice");
          b.disabled = true;
          b.classList.remove("is-picked", "correct", "wrong");
          if (choice === key.option) b.classList.add("correct");
          else if (b === letterBtn) b.classList.add("wrong");
        });
        var out = $(".quiz-pct", slide);
        if (out) {
          out.hidden = false;
          out.className = "quiz-pct " + (right ? "is-right" : "is-wrong");
          out.textContent = "";
          var verdict = document.createElement("b");
          verdict.className = "quiz-verdict";
          verdict.textContent = right ? "Right." : ("Not quite. It is " + key.option + ".");
          out.appendChild(verdict);
          if (key.pct != null) {
            out.appendChild(document.createTextNode(" "));
            var stat = document.createElement("span");
            stat.className = "quiz-stat";
            stat.textContent = key.pct + "% got it";
            out.appendChild(stat);
          }
        }
        paintDots(playlist[index]);
      }

      deck.addEventListener("click", function (ev) {
        var prev = ev.target.closest("[data-quiz-prev]");
        var next = ev.target.closest("[data-quiz-next]");
        var letter = ev.target.closest("[data-quiz-choice]");
        if (prev) {
          ev.preventDefault();
          index -= 1;
          show();
          return;
        }
        if (next) {
          ev.preventDefault();
          index += 1;
          show();
          return;
        }
        if (letter && deck.contains(letter)) markChoice(letter);
      });
      show();
    });
  }

  function bootChecks() {
    numberChecks();
    initMc();
    initTf();
    initReveals();
    initReasoning();
    initQuizDecks();
    initNotesExport();
    // Keep the shared deck controls independent from the optional explanation module.
    var slides = $all(".quiz-slide");
    if (!slides.length) return;
    import(questionNotesModule).then(function (notes) {
      slides.forEach(function (slide) {
        var qb = slide.id.match(/^qb-(?:mc|lq)-(PHY[0-9]+)$/);
        notes.attachQuestionNotes(slide, qb ? { corpus: "qb", itemId: qb[1] } : { corpus: "dse", itemId: slide.id });
      });
    }).catch(function (error) {
      console.error("Notes explanations could not load.", error);
    });
  }

  window.NotesQuiz = { sectionPapersHtml: sectionPapersHtml };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootChecks);
  } else {
    bootChecks();
  }
})();
