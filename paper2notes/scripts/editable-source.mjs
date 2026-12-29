import { createHash } from 'node:crypto';

export const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');

const voidElements = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
const rawElements = new Set('script style textarea title xmp iframe noembed noframes noscript'.split(' '));
const attributes = /([^\s=/<>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>"'`=]+)))?/gy;
const markup = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-z][\w:-]*(?:\s+(?:[^>"']|"[^"]*"|'[^']*')*)?\s*\/?>/gi;
const classNames = node => (node.attrs.get('class') ?? '').split(/\s+/);
const is = (node, tag, cls) => node?.tag === tag && (!cls || classNames(node).includes(cls));

function attributesOf(text) {
  const attrs = new Map();
  for (let i = 0; i < text.length;) {
    if (/\s/.test(text[i])) { i++; continue; }
    attributes.lastIndex = i;
    const match = attributes.exec(text);
    if (!match) return null;
    const name = match[1].toLowerCase();
    if (attrs.has(name)) return null;
    attrs.set(name, match[2] ?? match[3] ?? match[4] ?? '');
    i = attributes.lastIndex;
  }
  return attrs;
}

// Only explicit source spans can be edited. Nodes implicitly closed by malformed
// or omitted end tags never become candidate spans.
function elements(html) {
  const stack = [], nodes = [];
  const tokens = new RegExp(markup);
  for (let token; (token = tokens.exec(html));) {
    const match = /^<(\/?)([\w:-]+)([\s\S]*?)>$/.exec(token[0]);
    if (!match) continue;
    const [, close, name, tail] = match;
    const tag = name.toLowerCase();
    if (close) {
      const index = stack.findLastIndex(node => node.tag === tag);
      if (index < 0) continue;
      for (const node of stack.slice(index + 1)) node.incomplete = true;
      stack[index].end = token.index;
      stack[index].after = tokens.lastIndex;
      stack.length = index;
      continue;
    }
    const parent = stack.at(-1);
    const selfClose = /\/\s*$/.test(tail) && (tag === 'svg' || parent?.foreign);
    const attrs = attributesOf(selfClose ? tail.replace(/\/\s*$/, '') : tail);
    const node = { tag, attrs: attrs ?? new Map(), validAttrs: attrs !== null, start: token.index,
      begin: tokens.lastIndex, parent, children: [], foreign: tag === 'svg' || tag === 'math' || parent?.foreign };
    parent?.children.push(node);
    nodes.push(node);
    if (rawElements.has(tag)) {
      const end = new RegExp(`</${tag}\\s*>`, 'gi');
      end.lastIndex = node.begin;
      const rawEnd = end.exec(html);
      if (!rawEnd) break;
      tokens.lastIndex = end.lastIndex;
    } else if (!selfClose && !voidElements.has(tag)) stack.push(node);
  }
  return nodes;
}

const entityText = new Map(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  deg: '°', times: '×', minus: '−', ndash: '–', mdash: '—', middot: '·', rsquo: '’', lsquo: '‘',
  ldquo: '“', rdquo: '”', mu: 'μ', alpha: 'α', beta: 'β', gamma: 'γ', theta: 'θ' }));

const entities = /&(?:#(x[0-9a-f]+|\d+);|([a-z][\da-z]+);?)/gi;
function decodeEntities(raw) {
  let unknown = false;
  const decoded = raw.replace(entities, (_, number, name) => {
    const code = number && Number(number.startsWith('x') || number.startsWith('X') ? `0x${number.slice(1)}` : number);
    const char = name ? entityText.get(name) : code > 0 && code <= 0x10ffff && !(code >= 0x80 && code <= 0x9f)
      ? String.fromCodePoint(code) : undefined;
    if (!char) unknown = true;
    return char ?? '';
  });
  return unknown ? null : decoded;
}

const unsafeText = /[<>\\$\p{Cc}\p{Cf}\p{Cs}]/u;
function plainText(raw) {
  const text = decodeEntities(raw)?.replace(/[\t\n\f\r ]+/g, ' ');
  return text === undefined || unsafeText.test(text) ? null : text;
}

const inline = /<(b|strong|em|i|sub|sup|code)(?:\s*)>([^<>]+)<\/\1\s*>|<span class="sym">([^<>]+)<\/span>|\\\(([^<]*?)\\\)/g;

function splitField(raw) {
  const parts = [];
  function addText(bytes) {
    if (!bytes) return true;
    const text = plainText(bytes);
    if (text === null || [...text].length > 2000) return false;
    parts.push({ raw: bytes, public: { kind: text.trim() ? 'text' : 'literal', text } });
    return true;
  }
  let offset = 0;
  for (const token of raw.matchAll(inline)) {
    if (!addText(raw.slice(offset, token.index))) return null;
    const [, tag, inlineText, symbol, tex] = token;
    const text = tex === undefined ? plainText(inlineText ?? symbol) : decodeEntities(tex);
    if (text === null || !text.trim()) return null;
    parts.push({ raw: token[0], public: tex === undefined ? { kind: 'literal', text, style: tag ?? 'sym' } : { kind: 'math', tex: text } });
    offset = token.index + token[0].length;
  }
  return addText(raw.slice(offset)) && parts.some(p => p.public.kind === 'text' && /\p{L}{2}/u.test(p.public.text)) ? parts : null;
}

const hidden = node => !node.validAttrs || node.foreign || node.end === undefined || node.incomplete ||
  [...node.attrs.keys()].some(key => key === 'hidden' || key === 'aria-hidden' || key === 'inert' || key.startsWith('on') ||
    /^data-(?:answer|check|quiz|scene|question|solution|item|readout)(?:-|$)/.test(key)) ||
  classNames(node).some(cls => /^(?:check|lo-quiz|quiz|answer|solution|explain|worked|model|stage|visual|fig-frame|equation|eq|quote)(?:-|$)/.test(cls));

function chainOf(node) {
  const chain = [];
  for (let current = node; current; current = current.parent) chain.push(current);
  return chain;
}

function fieldKind(field, insideIdea, idea) {
  const [parent, grandparent, wrapper] = insideIdea.slice(1);
  const attrs = [...field.attrs.keys()];
  const hasOnly = (...names) => attrs.every(name => names.includes(name));
  if (is(field, 'p') && hasOnly('id', 'class')) {
    const cls = field.attrs.get('class') ?? '';
    if (insideIdea.length === 1 && ['', 'lead'].includes(cls)) return 'prose';
    if (insideIdea.length === 3 && is(parent, 'details', 'fig-more') && is(grandparent, 'figure', 'fig') && cls === '') return 'more';
    if (insideIdea.length === 2 && is(parent, 'div', 'def') && ['', 'def-note'].includes(cls)) return 'definition';
    if (insideIdea.length === 3 && ((is(parent, 'article', 'formula-card') && is(grandparent, 'div', 'formula-cards') && cls === 'when') ||
        (is(parent, 'div', 'trap') && is(grandparent, 'div', 'trap-grid') && cls === ''))) return 'prose';
  }
  if (is(field, 'li') && hasOnly('id') && insideIdea.length === 2 && is(parent, 'ul')) {
    if (idea.attrs.get('id') === 'summary-definitions' && !parent.attrs.size) return 'definition';
    if (is(parent, 'ul', 'points')) return 'prose';
  }
  if (is(field, 'dd') && hasOnly('id') && insideIdea.length <= 4 &&
      ((is(parent, 'div', 'p2n-def') && is(grandparent, 'dl', 'p2n-defs')) ||
       (is(parent, 'div', 'def-row') && is(grandparent, 'dl', 'def-rows') && is(wrapper, 'div', 'def')))) return 'definition';
  if (is(field, 'td') && hasOnly('id') && is(parent, 'tr') && is(grandparent, 'tbody') &&
      is(wrapper, 'table', 'notes') && insideIdea.length === 4) return 'prose';
  return null;
}

export function sourceFields(html, verifiedAnchors) {
  const nodes = elements(html);
  const byId = new Map();
  for (const node of nodes) {
    const id = node.attrs.get('id');
    if (id) byId.set(id, [...(byId.get(id) ?? []), node]);
  }
  const verified = verifiedAnchors.map(id => {
    const matches = byId.get(id) ?? [];
    if (matches.length !== 1 || matches[0].end === undefined) throw new Error(`missing or ambiguous verified anchor ${id}`);
    return matches[0];
  });
  const fields = [];
  for (const field of nodes) {
    if (!['p', 'dd', 'li', 'td'].includes(field.tag)) continue;
    const chain = chainOf(field);
    const idea = chain.findIndex(node => is(node, 'section', 'idea'));
    if (idea <= 0 || chain.some(hidden) || chain.slice(idea + 1).some(node => !['article', 'section', 'div'].includes(node.tag))) continue;
    const kind = fieldKind(field, chain.slice(0, idea), chain[idea]);
    if (!kind || verified.some(node => node.start < field.after && field.start < node.after)) continue;
    const anchorNode = chain.slice(0, idea + 1).find(node => node.attrs.has('id'));
    const anchor = anchorNode?.attrs.get('id');
    if (!anchor || !/^[a-zA-Z][\w.:-]*$/.test(anchor) || byId.get(anchor).length !== 1) continue;
    const raw = html.slice(field.begin, field.end);
    const parts = splitField(raw);
    const exactMore = kind !== 'more' || (anchorNode === field.parent.parent &&
      anchorNode.children.filter(node => is(node, 'details', 'fig-more')).length === 1 &&
      field.parent.children.filter(node => is(node, 'p')).length === 1);
    if (parts) fields.push({ anchor, kind, exactMore, baseHash: digest(html.slice(field.start, field.after)),
      opening: html.slice(field.start, field.begin), closing: html.slice(field.end, field.after),
      start: field.begin, end: field.end, parts });
  }
  return fields;
}

export function limitField(field, only) {
  if (only === undefined) return field;
  const raw = field.parts.map(part => part.raw).join('');
  const start = raw.indexOf(only);
  const text = plainText(only);
  if (start < 0 || raw.indexOf(only, start + 1) >= 0 || !text || !/\p{L}{2}/u.test(text)) {
    throw new Error('invalid or ambiguous prose excerpt');
  }
  const end = start + only.length;
  let offset = 0;
  const ownsExcerpt = field.parts.some(part => {
    const from = offset;
    offset += part.raw.length;
    if (part.public.kind !== 'text' || start < from || end > offset) return false;
    // An excerpt may not split an entity, a word, or a Unicode surrogate pair.
    const before = part.raw.slice(0, start - from), after = part.raw.slice(end - from);
    return ![...part.raw.matchAll(entities)].some(match => {
      const begin = from + match.index, finish = begin + match[0].length;
      return (begin < start && start < finish) || (begin < end && end < finish);
    }) &&
      !(/[\p{L}\p{M}\p{N}\p{Cs}]$/u.test(before) && /^[\p{L}\p{M}\p{N}]/u.test(only)) &&
      !(/[\p{L}\p{M}\p{N}]$/u.test(only) && /^[\p{L}\p{M}\p{N}\p{Cs}]/u.test(after));
  });
  if (!ownsExcerpt) throw new Error('excerpt is not wholly inside one prose segment');
  const omit = bytes => bytes ? [{ raw: bytes, public: { kind: 'omitted' } }] : [];
  return { ...field, excerpt: true, parts: [...omit(raw.slice(0, start)), { raw: only, public: { kind: 'text', text } }, ...omit(raw.slice(end))] };
}

export function replaceWords(content, field, words) {
  const wordCount = field.parts.filter(part => part.public.kind === 'text').length;
  if (!Array.isArray(words) || words.length !== wordCount) throw new Error('invalid_words');
  for (const word of words) {
    if (typeof word !== 'string' || !word.trim() || [...word].length > 2000 || unsafeText.test(word) || / {2}/.test(word)) {
      throw new Error('invalid_words');
    }
  }
  let index = 0, excerpt;
  const replacement = field.parts.map(part => {
    if (part.public.kind !== 'text') return part.raw;
    const text = words[index++];
    excerpt = text === part.public.text ? part.raw : text.replaceAll('&', '&amp;');
    return excerpt;
  }).join('');
  const parsed = splitField(replacement);
  if (!parsed) throw new Error('invalid_words');
  if (field.excerpt) {
    try { limitField({ parts: parsed }, excerpt); }
    catch { throw new Error('invalid_words'); }
  }
  return content.slice(0, field.start) + replacement + content.slice(field.end);
}
