import { PAGE, conflict, fingerprint, missing, ok, order, pageResult, readCursor, unavailable } from './core.mjs';
import { compatible, validWords } from './content.mjs';

export const WITHHELD_REASON = 'Withheld after moderation.';
export const state = tx => tx.get('editorState', 'live');
export const isLive = live => live?.releaseId && !live.hold;
export const currentRevision = (tx, live, passage) => live?.passages?.[passage] ? tx.get('revisions', live.passages[passage]) : null;
export async function lock(tx, passage, now = Date.now()) {
  return (await tx.get('passageLocks', passage))?.until > now;
}
export const withheldKey = (passageId, words) => fingerprint([passageId,
  words.map(word => word.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase())]);
export const withheldWords = (tx, passageId, words) => tx.get('suppressedWords', withheldKey(passageId, words));
export async function suppressed(tx, revision) {
  const direct = await tx.get('suppressedRevisions', revision.id);
  if (direct) return direct;
  const byText = await withheldWords(tx, revision.passageId, revision.private.words);
  return byText ? { id: revision.id, passageId: revision.passageId, state: 'suppressed',
    suppressedAt: byText.suppressedAt, reason: WITHHELD_REASON } : null;
}
export async function proposalWithholdings(tx, proposals) {
  const checks = proposals.map(proposal => ({ id: proposal.id,
    revisions: [proposal.baseRevisionId, proposal.restoredFrom].filter(Boolean),
    page: proposal.restoredFromPageVersionId,
    words: [proposal.before.parts.filter(part => part.kind === 'text').map(part => part.text), proposal.words]
      .map(words => withheldKey(proposal.passageId, words)) }));
  const [revisions, pages, wording] = await Promise.all([
    tx.getMany('suppressedRevisions', checks.flatMap(row => row.revisions)),
    tx.getMany('suppressedPages', checks.map(row => row.page).filter(Boolean)),
    tx.getMany('suppressedWords', checks.flatMap(row => row.words)),
  ]);
  return new Map(checks.map(row => [row.id, [pages.get(row.page), ...row.revisions.map(id => revisions.get(id)),
    ...row.words.map(id => wording.get(id))].filter(Boolean).map(marker => marker.suppressedAt).sort()[0] ?? null]));
}
export const proposalWithheld = async (tx, proposal) => (await proposalWithholdings(tx, [proposal])).get(proposal.id);
export const forgotten = async (tx, account) => account && (await tx.get('accounts', account))?.deleted !== false;
export const pageSuppression = (tx, page) => tx.get('suppressedPages', page.id);
const gone = marker => [410, marker];

export async function publicRevision(tx, revision) {
  const { id, pageId, passageId, parentId, releaseId, publishedAt, reason, restoredFrom, snapshot } = revision;
  return { id, pageId, passageId, parentId, releaseId, publishedAt, reason, restoredFrom, snapshot, state: 'published',
    authorAlias: await forgotten(tx, revision.account) ? null : revision.authorAlias };
}
export async function publicPage(tx, live, page) {
  const marker = await pageSuppression(tx, page);
  if (marker) return marker;
  const { id, pageId, releaseId, publishedAt } = page;
  const flags = await Promise.all(Object.values(page.passages).map(async r => suppressed(tx, await tx.get('revisions', r))));
  const containsWithheldChanges = flags.some(Boolean);
  return { id, pageId, releaseId, publishedAt, current: live.pages[pageId] === id, state: 'published', containsWithheldChanges,
    reason: containsWithheldChanges ? 'Some changes withheld.' : page.reason,
    authorAlias: containsWithheldChanges || await forgotten(tx, page.account) ? null : page.authorAlias };
}
export async function edition(tx) {
  const live = await state(tx);
  if (!isLive(live) || live.editionBlocked || live.operation === 'withdraw') return unavailable();
  const release = await tx.get('releases', live.releaseId);
  return release?.editionJson ? ok(JSON.parse(release.editionJson)) : unavailable();
}
export async function pageHistory(tx, c) {
  const live = await state(tx);
  if (!isLive(live)) return unavailable();
  if (!live.pages[c.params.pageId]) return missing();
  const scope = ['history', c.params.pageId];
  const rows = await tx.list('pageVersions', { where: [['pageId', '==', c.params.pageId]], sort: order, start: readCursor(c, scope) });
  return ok(pageResult(c, scope, rows, await Promise.all(rows.slice(0, PAGE).map(row => publicPage(tx, live, row)))));
}
async function findPage(tx, pageId, versionId) {
  const p = await tx.get('pageVersions', versionId);
  return p?.pageId === pageId ? p : null;
}
async function findRevision(tx, passageId, revisionId) {
  const r = await tx.get('revisions', revisionId);
  return r?.passageId === passageId ? r : null;
}
export async function pageVersion(tx, c) {
  const live = await state(tx);
  if (!isLive(live)) return unavailable();
  const row = await findPage(tx, c.params.pageId, c.params.pageVersionId);
  if (!row) return missing();
  const view = await publicPage(tx, live, row);
  return view.state === 'suppressed' ? gone(view) : ok(view);
}
export async function revision(tx, c) {
  const live = await state(tx);
  if (!isLive(live)) return unavailable();
  const row = await findRevision(tx, c.params.passageId, c.params.revisionId);
  if (!row) return missing();
  const hidden = await suppressed(tx, row);
  return hidden ? gone(hidden) : ok(await publicRevision(tx, row));
}
export async function comparePassage(tx, c) {
  const live = await state(tx);
  if (!isLive(live)) return unavailable();
  const [from, to] = await Promise.all([c.query.from, c.query.to].map(id => findRevision(tx, c.params.passageId, id)));
  if (!from || !to) return missing();
  const hidden = await suppressed(tx, from) ?? await suppressed(tx, to);
  return hidden ? gone(hidden) : ok({ from: await publicRevision(tx, from), to: await publicRevision(tx, to) });
}
export async function comparePage(tx, c) {
  const live = await state(tx);
  if (!isLive(live)) return unavailable();
  const [a, b] = await Promise.all([c.query.from, c.query.to].map(id => findPage(tx, c.params.pageId, id)));
  if (!a || !b) return missing();
  const [first, second] = await Promise.all([publicPage(tx, live, a), publicPage(tx, live, b)]);
  if (first.state === 'suppressed' || second.state === 'suppressed') return gone(first.state === 'suppressed' ? first : second);
  const ids = [...new Set([...a.passageIds, ...b.passageIds])].sort();
  const changes = [], omittedPassageIds = [];
  for (const passageId of ids) {
    const pair = await Promise.all([a, b].map(p => p.passages[passageId] ? tx.get('revisions', p.passages[passageId]) : null));
    const [before, after] = pair;
    if (!before || !after || await suppressed(tx, before) || await suppressed(tx, after)) { omittedPassageIds.push(passageId); continue; }
    if (before.id === after.id) continue;
    const latest = await currentRevision(tx, live, passageId);
    changes.push({ passageId, before: await publicRevision(tx, before), after: await publicRevision(tx, after),
      canRestore: live.operation !== 'withdraw' && Boolean(compatible(latest, before) && !await suppressed(tx, latest) && !await lock(tx, passageId, c.now)) });
  }
  return ok({ pageId: c.params.pageId, first, second, changes, omittedPassageIds });
}
export async function restoreTarget(tx, c, pageId, versionId) {
  const live = await state(tx);
  if (!isLive(live) || live.operation === 'withdraw') throw unavailable();
  const { passageId } = c.params;
  const page = await findPage(tx, pageId, versionId);
  if (!page) throw missing();
  if (!page.passages[passageId]) throw missing();
  const hiddenPage = await pageSuppression(tx, page);
  if (hiddenPage) throw gone({ id: page.passages[passageId], passageId, state: 'suppressed',
    suppressedAt: hiddenPage.suppressedAt, reason: hiddenPage.reason });
  const from = await findRevision(tx, passageId, page.passages[passageId]);
  const current = await currentRevision(tx, live, passageId);
  if (!current || !from) throw missing();
  const hidden = await suppressed(tx, from) ?? await suppressed(tx, current);
  if (hidden) throw gone(hidden);
  if (await lock(tx, passageId, c.now)) throw conflict('passage_locked');
  if (!compatible(current, from) || !validWords(current, from.private.words)) throw conflict('locked_structure_changed');
  return { from, current, pageVersionId: page.id };
}
export async function restorePreview(tx, c) {
  const { pageId, pageVersionId } = c.query;
  const { current, from } = await restoreTarget(tx, c, pageId, pageVersionId);
  return ok({ pageId, currentPageId: current.pageId, pageVersionId, passageId: c.params.passageId,
    current: current.snapshot, original: from.snapshot });
}
