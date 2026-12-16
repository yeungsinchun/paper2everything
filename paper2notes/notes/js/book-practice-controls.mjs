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

export function pager(container, page, total, change) {
  container.replaceChildren();
  if (total <= 1) return;
  const prev = button('← Prev', () => change(page - 1));
  const next = button('Next →', () => change(page + 1), 'browse-primary');
  prev.disabled = page === 0;
  next.disabled = page === total - 1;
  container.append(prev, element('span', 'p2n-num', `${page + 1} / ${total}`), next);
}
