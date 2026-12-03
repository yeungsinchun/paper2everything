import { readFileSync } from 'node:fs';

const catalogFile = new URL('../notes/qb/data/electives.json', import.meta.url);
const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

export function loadAtomicWorld() {
  const { atomic, schemes } = JSON.parse(readFileSync(catalogFile, 'utf8'));
  const byRoute = new Map();
  for (const item of atomic) {
    for (const route of item.routes) {
      if (!byRoute.has(route)) byRoute.set(route, { mc: [], lq: [] });
      byRoute.get(route)[item.type].push({ ...item, scheme: schemes[item.year] });
    }
  }
  return byRoute;
}

function scan(crop, caption, root) {
  const href = escape(root + crop.path);
  return `<figure class="dse-paper">
          <figcaption>${escape(caption)}</figcaption>
          <a href="${href}" target="_blank" rel="noopener"><img src="${href}" alt="${escape(caption)}" width="${crop.width}" height="${crop.height}" loading="lazy"></a>
        </figure>`;
}

function slide(item, root) {
  const id = `atomic-world-${item.id}`;
  const label = `HKDSE Physics · ${item.year} Paper 2 · Section B · ${item.label}`;
  const key = item.type === 'mc' && item.scheme?.mcKeys[item.number - 1];
  const stems = item.crops.map((crop, index) => scan(crop, label + (index ? ' (continued)' : ''), root));
  const answer = item.type === 'lq' && item.scheme ? `
        <details class="worked" id="${id}-answer">
          <summary>Show marking scheme</summary>
          <div class="worked-body">${scan(item.scheme.crop, `${item.year} Section B marking scheme`, root)}</div>
        </details>` : '';
  const gap = item.scheme ? '' : '<p>No marking scheme is available here for this paper.</p>';
  const notice = item.note ? `<p data-practice-notice>${escape(item.note)}</p>\n        ` : '';
  return `      <article class="quiz-slide" hidden id="${id}" data-practice-source="hkdse"${key ? ` data-quiz-answer="${key}"` : ''}>
        ${notice}${stems.join('\n        ')}${answer}${gap ? `\n        ${gap}` : ''}
      </article>`;
}

// The lesson owns the decks. Only its explicit slots receive the reviewed Paper 2 slides.
export function renderAtomicWorld(content, route, root, byRoute) {
  const selection = byRoute.get(route);
  const used = new Set();
  const html = content.replace(/^[ \t]*<!-- atomic-world:(mc|lq) -->$/gm, (_, kind) => {
    if (used.has(kind)) throw new Error(`${route}: duplicate Atomic World ${kind} slot`);
    used.add(kind);
    return (selection?.[kind] || []).map(item => slide(item, root)).join('\n');
  });
  for (const kind of ['mc', 'lq']) {
    if (selection?.[kind].length && !used.has(kind)) throw new Error(`${route}: missing Atomic World ${kind} slot`);
  }
  return html;
}
