export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function button(text, activate, className) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', activate);
  return node;
}

export function filterChips(container, filters, clear) {
  container.replaceChildren();
  for (const [key, label] of Object.entries(filters)) {
    if (!label) continue;
    const chip = button(`${label} ×`, () => clear(key));
    chip.setAttribute('aria-label', `Remove ${label}`);
    container.append(chip);
  }
  if (container.children.length) container.append(button('Reset', () => clear(), 'browse-flat'));
}

// Scans load lazily. Immediately after Back a short list may not yet be tall
// enough to reach the saved position. Never fight a new reading gesture.
export function restorePosition(container, top) {
  if (!top) return;
  const events = new AbortController();
  const observer = new ResizeObserver(restore);
  function stop() {
    observer.disconnect();
    events.abort();
  }
  function restore() {
    window.scrollTo({ top, behavior: 'instant' });
    if (Math.abs(scrollY - top) < 1) stop();
  }
  for (const name of ['pointerdown', 'wheel', 'keydown', 'pagehide']) {
    window.addEventListener(name, stop, { signal: events.signal, passive: true });
  }
  observer.observe(container);
  restore();
}

export function pager(container, page, total, change) {
  container.replaceChildren();
  if (total <= 1) return;
  const prev = button('← Prev', () => change(page - 1));
  const next = button('Next →', () => change(page + 1), 'browse-primary');
  prev.disabled = page === 0;
  next.disabled = page === total - 1;
  container.append(prev, element('span', 'p2n-num', `${page + 1} / ${total}`), next);
}

// Publisher crops carry internal tag lines; the manifest rows mark the strips to show.
export function publisherScan(img, rows) {
  const { naturalWidth: width, naturalHeight: height } = img;
  if (!Array.isArray(rows) || !rows.length || rows.some((row, i) =>
    !Number.isInteger(row) || row <= (rows[i - 1] ?? 0) || row > height || (i % 2 === 0 && row === height))) return null;
  const strips = [];
  for (let i = 0; i < rows.length; i += 2) strips.push([rows[i], (rows[i + 1] ?? height) - rows[i]]);
  const canvas = element('canvas');
  canvas.width = width;
  canvas.height = strips.reduce((sum, [, size]) => sum + size, 0);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', img.alt);
  const context = canvas.getContext('2d');
  if (!context) return null;
  let y = 0;
  for (const [top, size] of strips) {
    context.drawImage(img, 0, top, width, size, 0, y, width, size);
    y += size;
  }
  return canvas;
}
