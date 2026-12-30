import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest, limitField, replaceWords, sourceFields } from './editable-source.mjs';

const registrySchema = 'paper2notes.passage-registry.v1';
const editionSchema = 'paper2notes.passage-edition.v1';
const pageId = /^page-[0-9]{4,}$/;
const passageId = /^passage-[0-9]{4,}$/;
const routePattern = /^book[1-9]\d*\/ch[\w-]+\/[\w-]+\.html$/;
const anchorPattern = /^[a-zA-Z][\w.:-]*$/;
const sha256 = /^[a-f0-9]{64}$/;
const kinds = new Set(['prose', 'definition', 'more']);
const lesson = page => ['section', 'summary'].includes(page.type);
const location = ({ route, anchor }) => ({ route: '/' + route, anchor });
const ownKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const order = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function unique(map, key, value, label) {
  if (map.has(key)) throw new Error(`${label}: duplicate ${key}`);
  map.set(key, value);
}

function readRegistry(registry) {
  if (!ownKeys(registry, ['schema', 'pages', 'passages']) || registry.schema !== registrySchema ||
      !Array.isArray(registry.pages) || !Array.isArray(registry.passages)) throw new Error('Invalid passage registry');
  const pages = new Map(), routes = new Map(), passages = new Map();
  for (const page of registry.pages) {
    if (!ownKeys(page, ['id', 'routes']) || !matches(pageId, page.id) || !Array.isArray(page.routes) || !page.routes.length) {
      throw new Error(`Invalid registered page ${page?.id}`);
    }
    unique(pages, page.id, page, 'Page');
    for (const route of page.routes) {
      if (!matches(routePattern, route)) throw new Error(`${page.id}: invalid route`);
      unique(routes, route, page.id, 'Historical or current route');
    }
  }
  for (const passage of registry.passages) {
    if (!ownKeys(passage, ['id', 'revisions']) || !matches(passageId, passage.id) ||
        !Array.isArray(passage.revisions) || !passage.revisions.length) throw new Error(`Invalid passage ${passage?.id}`);
    unique(passages, passage.id, passage, 'Passage');
    for (const [i, revision] of passage.revisions.entries()) {
      const keys = ['pageId', 'route', 'anchor', 'kind', 'baseHash'];
      if (revision && Object.hasOwn(revision, 'only')) keys.push('only');
      if (!ownKeys(revision, keys) || (keys.includes('only') && (typeof revision.only !== 'string' || !revision.only)) || !routes.has(revision.route) ||
          routes.get(revision.route) !== revision.pageId || !matches(anchorPattern, revision.anchor) ||
          !kinds.has(revision.kind) || !matches(sha256, revision.baseHash)) throw new Error(`${passage.id}: invalid binding at version ${i + 1}`);
      if (i && sameBinding(passage.revisions[i - 1], revision)) throw new Error(`${passage.id}: unchanged binding at version ${i + 1}`);
    }
  }
  return { pages, routes, passages };
}

const sameBinding = (a, b) => ['pageId', 'route', 'anchor', 'kind', 'baseHash', 'only'].every(key => a[key] === b[key]);

export function verifyRegistryExtension(previous, current) {
  const before = readRegistry(previous), after = readRegistry(current);
  for (const [id, old] of before.pages) {
    if (!old.routes.every((route, index) => route === after.pages.get(id)?.routes[index])) {
      throw new Error(`${id}: published route records must be kept in order`);
    }
  }
  for (const [id, old] of before.passages) {
    if (!old.revisions.every((binding, index) => {
      const candidate = after.passages.get(id)?.revisions[index];
      return candidate && sameBinding(binding, candidate);
    })) throw new Error(`${id}: published bindings must be kept in order`);
  }
}

function verifiedByRoute(pointerStore) {
  if (pointerStore?.schema !== 'paper2db.notes-pointer.v1' || !Array.isArray(pointerStore.items)) {
    throw new Error('Expected the canonical verified-reference store');
  }
  const found = new Map();
  for (const item of pointerStore.items) {
    if (!Array.isArray(item.passages)) throw new Error('Invalid verified-reference record');
    for (const { page, anchor, tier } of item.passages) {
      if (tier !== 'verified' || !matches(routePattern, page) || !matches(anchorPattern, anchor)) {
        throw new Error('Invalid verified reference target');
      }
      if (!found.has(page)) found.set(page, new Set());
      found.get(page).add(anchor);
    }
  }
  return found;
}

function lockedStructure(field) {
  const parts = field.parts.map(part => part.public.kind === 'text' ? ['text'] : [part.public.kind, part.raw]);
  return digest(JSON.stringify(['paper2notes.locked-structure.v1', field.opening, parts, field.closing]));
}

function previousLocations(revisions) {
  const current = revisions.at(-1);
  const seen = new Set([`${current.route}#${current.anchor}`]);
  const previous = [];
  for (const revision of revisions) {
    const key = `${revision.route}#${revision.anchor}`;
    if (seen.has(key)) continue;
    seen.add(key);
    previous.push(location(revision));
  }
  return previous;
}

export function compilePassages(pages, registry, pointerStore, { previous } = {}) {
  if (previous) verifyRegistryExtension(previous, registry);
  const index = readRegistry(registry);
  const verified = verifiedByRoute(pointerStore);
  const sources = new Map();
  const liveRoutes = new Set(pages.map(p => p.route));
  for (const page of pages.filter(lesson)) {
    const id = index.routes.get(page.route);
    if (!id || index.pages.get(id).routes.at(-1) !== page.route) throw new Error(`${page.route}: missing active page mapping`);
    unique(sources, id, page, 'Active lesson');
  }
  for (const entry of index.pages.values()) {
    if (!sources.has(entry.id)) throw new Error(`${entry.id}: active mapping does not name a lesson`);
    for (const old of entry.routes.slice(0, -1)) {
      if (liveRoutes.has(old)) throw new Error(`${entry.id}: historical route still serves another page: ${old}`);
    }
  }
  for (const route of verified.keys()) {
    if (!liveRoutes.has(route)) throw new Error(`${route}: verified reference does not name a compiled page`);
  }
  const fieldsByPage = new Map([...sources].map(([id, page]) => {
    try { return [id, sourceFields(page.content, [...(verified.get(page.route) ?? [])])]; }
    catch (error) { throw new Error(`${page.route}: ${error.message}`); }
  }));
  const registeredFields = new Map(), publicPages = new Map(), owners = new Set();
  for (const page of [...index.pages.values()].sort(order)) {
    const { type, title } = sources.get(page.id);
    publicPages.set(page.id, { id: page.id, route: '/' + page.routes.at(-1), kind: type, title,
      previousRoutes: page.routes.slice(0, -1).map(route => '/' + route), passages: [] });
  }
  for (const passage of [...index.passages.values()].sort(order)) {
    const binding = passage.revisions.at(-1);
    const page = sources.get(binding.pageId);
    if (page.route !== binding.route) throw new Error(`${passage.id}: move requires an explicit current binding`);
    const candidates = fieldsByPage.get(binding.pageId).filter(field => field.anchor === binding.anchor && field.kind === binding.kind);
    const matching = candidates.filter(field => field.baseHash === binding.baseHash);
    if (matching.length !== 1) {
      const reason = matching.length ? 'ambiguous target' : candidates.length ? 'stale target' : 'missing or protected target';
      throw new Error(`${passage.id}: ${reason} at ${binding.route}#${binding.anchor}`);
    }
    if (!matching[0].exactMore) throw new Error(`${passage.id}: ambiguous More disclosure or paragraph`);
    let field;
    try { field = limitField(matching[0], binding.only); }
    catch (error) { throw new Error(`${passage.id}: ${error.message}`); }
    const key = `${binding.pageId}:${field.start}`;
    if (owners.has(key)) throw new Error(`${passage.id}: target already belongs to another passage`);
    owners.add(key);
    const entry = { id: passage.id, anchor: binding.anchor, kind: binding.kind, version: passage.revisions.length,
      baseHash: binding.baseHash, parts: field.parts.map(part => ({ ...part.public })), previousLocations: previousLocations(passage.revisions) };
    registeredFields.set(passage.id, { route: page.route, content: page.content, field, version: entry.version,
      pageId: binding.pageId, lockedStructure: lockedStructure(field) });
    publicPages.get(binding.pageId).passages.push(entry);
  }
  const projection = [...publicPages.values()];
  for (const page of projection) {
    if (!page.passages.length) throw new Error(`${page.id}: lesson has no allowed passage`);
  }
  const body = { schema: editionSchema, pages: projection };
  const edition = { schema: editionSchema, editionId: digest(JSON.stringify(body)), pages: projection };
  function resolve(base) {
    const target = registeredFields.get(base.passageId);
    if (!target || base.pageId !== target.pageId) throw new Error('target_not_found');
    if (base.baseVersion !== target.version || base.baseHash !== target.field.baseHash) throw new Error('stale_base');
    return target;
  }
  const baseKeys = ['pageId', 'passageId', 'baseVersion', 'baseHash'];
  return {
    edition,
    preview(edit) {
      if (!ownKeys(edit, [...baseKeys, 'words'])) throw new Error('invalid_edit');
      const target = resolve(edit);
      return { route: target.route, content: replaceWords(target.content, target.field, edit.words) };
    },
    privateSnapshot(base) {
      if (!ownKeys(base, baseKeys)) throw new Error('invalid_edit');
      const target = resolve(base);
      return { passageId: base.passageId, lockedStructure: target.lockedStructure,
        words: target.field.parts.filter(part => part.public.kind === 'text').map(part => part.public.text) };
    },
    privateValidator(base) {
      if (!ownKeys(base, baseKeys)) throw new Error('invalid_edit');
      const { field } = resolve(base);
      // Offsets stay relative to the field so the review service does not need the surrounding lesson source.
      return { start: 0, end: field.end - field.start, excerpt: field.excerpt === true,
        parts: field.parts.map(part => ({ raw: part.raw, public: { ...part.public } })) };
    },
    restoreWords(base, historical) {
      if (!ownKeys(base, baseKeys)) throw new Error('invalid_edit');
      const target = resolve(base);
      if (historical?.passageId !== base.passageId || historical.lockedStructure !== target.lockedStructure) {
        throw new Error('locked_structure_changed');
      }
      replaceWords(target.content, target.field, historical.words);
      return [...historical.words];
    },
  };
}

export function checkPublishedEdition(edition, readPage) {
  for (const page of edition.pages) {
    const html = readPage(page.route.slice(1));
    const main = /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html);
    if (!main) throw new Error(`${page.route}: generated page has no main content`);
    const fields = sourceFields(main[1], []);
    for (const passage of page.passages) {
      const matches = fields.filter(field => field.anchor === passage.anchor && field.kind === passage.kind && field.baseHash === passage.baseHash);
      if (matches.length !== 1 || !matches[0].exactMore) {
        throw new Error(`${passage.id}: registered field not unique and current in generated ${page.route}`);
      }
    }
  }
}

export function loadPassageEdition({ pages, layout, pointerStore, previous }) {
  const registry = json(join(layout, 'editable-passages.json'));
  return compilePassages(pages, registry, json(pointerStore), { previous: previous && json(previous) });
}
