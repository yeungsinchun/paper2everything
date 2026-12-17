// Keep the lesson's native links as the desktop and no-script navigation. The
// book scripts measure those strips and mark them as the reader scrolls.
(() => {
  const strip = document.querySelector('main :is(.idea-nav, .idea-chips, .idea-jump)');
  const topics = [...strip.querySelectorAll('a[href^="#"]')];
  const wheel = document.createElement('nav');
  wheel.className = 'topic-wheel';
  wheel.setAttribute('aria-label', 'Topics on this page');
  wheel.innerHTML = `<button type="button" class="topic-toggle" aria-label="Lesson topics" aria-expanded="false" aria-controls="topic-options">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <path d="M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11"/><path d="M6 6l12 12M6 18L18 6"/>
    </svg></button><div id="topic-options" hidden></div>`;
  const button = wheel.querySelector('button');
  const options = wheel.querySelector('#topic-options');
  topics.forEach((source, i) => {
    const link = document.createElement('a');
    link.href = source.hash;
    const mark = document.createElement('b');
    mark.textContent = source.firstElementChild.textContent;
    const label = document.createElement('span');
    label.textContent = source.textContent.trim().slice(mark.textContent.length).trim();
    link.append(mark, label);
    // Put the letter targets on a shallow arc; long labels wrap away from the thumb.
    const angle = (i + 1) * Math.PI / (topics.length + 1);
    link.style.setProperty('--inset', `${Math.round(60 * Math.sin(angle))}px`);
    options.append(link);
  });
  const narrow = matchMedia('(max-width: 620px)');
  let preview = false;
  function show(hover = false) {
    preview = hover;
    const line = document.querySelector('.p2n-top').getBoundingClientRect().bottom + 24;
    const current = topics.filter(a => document.getElementById(a.hash.slice(1)).getBoundingClientRect().top <= line).pop();
    for (const link of options.children) {
      if (link.hash === current?.hash) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    options.hidden = false;
    button.setAttribute('aria-expanded', 'true');
  }
  function close() {
    preview = false;
    options.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  }
  button.addEventListener('click', () => {
    if (options.hidden) show();
    else if (preview) preview = false;
    else close();
  });
  wheel.addEventListener('pointerenter', e => {
    if (e.pointerType === 'mouse' && options.hidden) show(true);
  });
  wheel.addEventListener('pointerleave', () => {
    if (preview && !wheel.contains(document.activeElement)) close();
  });
  wheel.addEventListener('focusout', e => {
    if (!wheel.contains(e.relatedTarget)) close();
  });
  options.addEventListener('click', e => {
    const link = e.target.closest('a');
    if (!link) return;
    const target = document.getElementById(link.hash.slice(1));
    if (!target.hasAttribute('tabindex')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    close();
  });
  document.addEventListener('pointerdown', e => { if (!options.hidden && !wheel.contains(e.target)) close(); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || options.hidden) return;
    close();
    button.focus({ preventScroll: true });
  });
  narrow.addEventListener('change', close);
  const original = strip.closest('nav');
  original.after(wheel);
  original.classList.add('topic-strip');
})();
