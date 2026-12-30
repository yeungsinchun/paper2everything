import { eligible } from './accounts.mjs';
import { PAGE, bad, canonical, conflict, fingerprint, missing, ok, order, pageResult, readCursor, retry,
  unavailable, valid } from './core.mjs';
import { safePublic } from './content.mjs';
import { currentRevision, isLive, lock, proposalWithheld, state, suppressed, withheldKey } from './history.mjs';
import { matchesSavedBase, proposalDigest } from './proposals.mjs';

export const maxEdits = 50;
const receiptSchema = valid('ReleaseReceipt'), manifestSchema = valid('LiveReleaseManifest');
const statusFor = (releaseId, state, liveEditionId) => ({ releaseId, state, liveEditionId });
const manifestFor = ({ editIds, ...receipt }) => ({ schema: 'paper2notes.live-release.v1', ...receipt });


export async function readLiveManifest(url) {
  const r = await fetch(url, { redirect: 'error', cache: 'no-store', headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(5000) });
  if (!r.ok || !r.body || r.headers.get('content-type')?.split(';', 1)[0].trim() !== 'application/json') return null;
  let text = '';
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for await (const chunk of r.body) {
    text += decoder.decode(chunk, { stream: true });
    if (text.length > 4096) return null;
  }
  return JSON.parse(text + decoder.decode());
}
async function approved(tx, live, p, c) {
  if (!p || !['approved', 'publication_failed'].includes(p.status) || p.purgeAt <= c.now || p.digest !== proposalDigest(p) || !p.decisionId) return false;
  const decision = await tx.get('decisions', p.decisionId);
  if (!decision || decision.proposalId !== p.id || decision.owner !== p.owner || decision.teacher === p.owner ||
    decision.decision !== 'approve' || decision.digest !== p.digest || decision.baseHash !== p.baseHash ||
    decision.baseVersion !== p.baseVersion || decision.baseRevisionId !== p.baseRevisionId) return false;
  const a = await tx.get('accounts', p.owner);
  const current = await currentRevision(tx, live, p.passageId);
  return a && eligible(a, c) && matchesSavedBase(current, p) && !await lock(tx, p.passageId, c.now) && !await suppressed(tx, current) && !await proposalWithheld(tx, p);
}
export async function exportApproved(tx, c) {
  const live = await state(tx);
  if (!isLive(live) || live.operation === 'withdraw') return unavailable();
  if (live.editionId !== c.query.editionId) return conflict('edition_mismatch');
  const scope = ['export', live.releaseId];
  const rows = await tx.list('proposals', { where: [['status', 'in', ['approved', 'publication_failed']]], sort: order, start: readCursor(c, scope) });
  const items = [];
  for (const p of rows.slice(0, PAGE)) {
    if (await approved(tx, live, p, c)) {
      const { id, words, reason, pageId, passageId, baseVersion, baseHash } = p;
      items.push({ id, words, reason, pageId, passageId, baseVersion, baseHash, proposalDigest: p.digest });
    }
  }
  return ok(pageResult(c, scope, rows, items));
}
const unverified = () => conflict('release_unverified');
const checkoutKey = ({ sourceCommit, editionId }) => fingerprint([sourceCommit, editionId]);
export const knownRollback = async (tx, manifest) => manifest.operation !== 'rollback' ||
  Boolean(await tx.get('verifiedEditions', checkoutKey(manifest)));
async function recordRelease(tx, c, receipt, checked) {
  if (!checked || !manifestSchema(checked) || canonical(checked) !== canonical(manifestFor(receipt))) return unverified();
  const { releaseId, previousReleaseId, editionId, operation, editIds } = receipt;
  const prior = await tx.get('releases', releaseId);
  if (prior) return prior.signature === fingerprint(receipt) ? ok(prior.result) : unverified();
  const stage = await tx.get('releaseCandidates', releaseId);
  if (!stage || canonical(stage.manifest) !== canonical(checked) ||
    canonical(stage.editIds) !== canonical([...editIds].sort())) return unverified();
  const live = await state(tx);
  if ((live?.releaseId ?? null) !== previousReleaseId || live?.hold !== releaseId ||
    editIds.length > maxEdits || operation !== 'publish' && (!previousReleaseId || editIds.length) ||
    operation === 'withdraw' && live.editionId !== editionId || !await knownRollback(tx, checked)) return unverified();
  const candidateIds = stage.pageIds.map(p => fingerprint([releaseId, p]));
  const pageRefs = Object.values(live?.pages ?? {}), revisionRefs = Object.values(live?.passages ?? {});
  const [byEdit, staged, previousPages, parents, hiddenRevisions] = await Promise.all([
    tx.getMany('proposals', editIds), tx.getMany('candidatePages', candidateIds),
    tx.getMany('pageVersions', pageRefs), tx.getMany('revisions', revisionRefs),
    tx.getMany('suppressedRevisions', revisionRefs),
  ]);
  if (staged.size !== candidateIds.length || previousPages.size !== pageRefs.length || parents.size !== revisionRefs.length ||
    Object.keys(live?.pages ?? {}).some(p => !stage.pageIds.includes(p))) return unverified();
  const decisions = await Promise.all(editIds.map(id => approved(tx, live, byEdit.get(id), c)));
  if (decisions.some(allowed => !allowed)) return conflict('approval_changed');
  const proposals = new Map([...byEdit.values()].map(p => [p.passageId, p]));
  if (proposals.size !== editIds.length) return conflict('approval_changed');
  const candidates = candidateIds.map(id => staged.get(id));
  const wordKeys = candidates.flatMap(p => p.passages.map(f => withheldKey(f.snapshot.id, f.private.words)));
  const hiddenWords = await tx.getMany('suppressedWords', wordKeys);
  // Withdrawal adds text-free page markers; it never makes the staged wording readable.
  if (operation !== 'withdraw' && hiddenWords.size) return unverified();
  const passages = {}, pages = {}, used = new Set(), pending = [];
  const createdAt = Math.max(c.now, (live?.createdAt ?? 0) + 1);
  const publishedAt = new Date(createdAt).toISOString();
  for (const candidate of candidates) {
    const { passages: fields, ...metadata } = candidate;
    const pageId = metadata.id;
    const previousPage = previousPages.get(live?.pages?.[pageId]);
    const refs = {}, changed = [];
    for (const field of fields) {
      const { snapshot } = field, passageId = snapshot.id;
      if (passages[passageId]) return unverified();
      const parent = parents.get(live?.passages?.[passageId]), parentId = parent?.id ?? null;
      const p = proposals.get(passageId);
      if (parent && parent.pageId === pageId && canonical(parent.snapshot) === canonical(snapshot) &&
        parent.private.lockedStructure === field.private.lockedStructure) {
        if (p) return conflict('approval_changed');
        if (operation !== 'withdraw' && hiddenRevisions.has(parentId)) return unverified();
        passages[passageId] = refs[passageId] = parentId;
        continue;
      }
      if (p && (p.pageId !== pageId || snapshot.version !== p.baseVersion + 1 || snapshot.baseHash === p.baseHash ||
        canonical(field.private.words) !== canonical(p.words) || field.private.lockedStructure !== parent.private.lockedStructure ||
        !safePublic(p.reason))) return conflict('approval_changed');
      if (p) used.add(p.id);
      const id = fingerprint([releaseId, passageId]);
      passages[passageId] = refs[passageId] = id;
      const row = { ...field, id, pageId, passageId, parentId, releaseId, publishedAt, createdAt,
        account: p?.owner ?? null, authorAlias: p?.authorAlias ?? null, restoredFrom: p?.restoredFrom ?? null,
        reason: p?.reason ?? (operation === 'rollback' ? 'Release rollback.' : operation === 'withdraw' ? 'Edition withdrawn.' : 'Published lesson wording.'),
        baseKey: fingerprint([pageId, passageId, snapshot.version, snapshot.baseHash]) };
      pending.push(['revisions', id, row]);
      changed.push(p ?? null);
    }
    if (operation !== 'withdraw' && previousPage && canonical(previousPage.metadata) === canonical(metadata) && canonical(previousPage.passages) === canonical(refs)) {
      pages[pageId] = previousPage.id;
      continue;
    }
    const id = fingerprint([releaseId, pageId]);
    pages[pageId] = id;
    const only = changed.length === 1 && changed[0];
    pending.push(['pageVersions', id, { id, pageId, releaseId, publishedAt, createdAt, metadata, passages: refs,
      passageIds: fields.map(f => f.snapshot.id), account: only ? only.owner : null, authorAlias: only ? only.authorAlias : null,
      reason: only ? only.reason : operation === 'rollback' ? 'Release rollback.' : operation === 'withdraw' ? 'Edition withdrawn.' : 'Published lesson update.' }]);
    if (operation === 'withdraw') pending.push(['suppressedPages', id, { id, pageId, state: 'suppressed', suppressedAt: publishedAt, reason: 'Edition withdrawn.' }]);
  }
  if (used.size !== proposals.size || (live?.passages && Object.keys(live.passages).some(p => !passages[p])) || pending.length + used.size > 490) return unverified();
  for (const [collection, id, row] of pending) tx.create(collection, id, row);
  for (const p of proposals.values()) {
    tx.set('proposals', p.id, { ...p, status: 'published', purgeAt: null, publishedPageVersionId: pages[p.pageId] });
  }
  const result = statusFor(releaseId, { publish: 'published', rollback: 'rolled_back', withdraw: 'withdrawn' }[operation], editionId);
  if (operation === 'publish') tx.set('verifiedEditions', checkoutKey(receipt), { releaseId });
  tx.create('releases', releaseId, { id: releaseId, signature: fingerprint(receipt), receipt, result, editionJson: stage.editionJson });
  tx.set('editorState', 'live', { releaseId, editionId, createdAt, pages, passages, operation, hold: null, editionBlocked: false });
  return ok(result);
}
export async function receive(tx, c) {
  const receipt = c.body;
  if (!receiptSchema(receipt)) return bad();
  return retry(tx, c, 'receipt', 'receipt', receipt, async () => {
    const existing = await tx.get('releases', receipt.releaseId);
    const result = existing ? (existing.signature === fingerprint(receipt) ? ok(existing.result) : unverified()) :
      await recordRelease(tx, c, receipt, c.checkedManifest);
    return { ref: result[0] === 200 ? receipt.releaseId : null, response: result };
  }, async releaseId => {
    const row = await tx.get('releases', releaseId);
    return row ? ok(row.result) : unavailable();
  });
}
export async function failRelease(tx, c) {
  const { releaseId } = c.params;
  return retry(tx, c, `failure:${releaseId}`, 'receipt', c.body, async () => {
    const live = await state(tx);
    const stage = await tx.get('releaseCandidates', releaseId);
    if (!stage) return { response: missing() };
    const existing = await tx.get('releases', releaseId);
    const result = await tx.get('releaseFailures', releaseId);
    if (result) return { response: canonical(result.request) === canonical(c.body) ? ok(result.response) : unverified() };
    if (existing || (live?.releaseId ?? null) !== stage.manifest.previousReleaseId ||
      (live?.hold && live.hold !== releaseId) ||
      (c.body.liveState === 'previous_verified') !== (c.body.reason === 'build_failed')) return { response: unverified() };
    const hold = c.body.liveState === 'needs_reconciliation';
    for (const id of stage.editIds) {
      const p = await tx.get('proposals', id);
      if (await approved(tx, live, p, c)) tx.set('proposals', id, { ...p, status: 'publication_failed' });
    }
    const response = statusFor(releaseId, hold ? 'reconciliation_required' : 'failed', live?.editionId ?? null);
    tx.create('releaseFailures', releaseId, { request: c.body, response, createdAt: c.now });
    if (hold || live?.hold === releaseId) tx.set('editorState', 'live', { ...live, hold: hold ? releaseId : null });
    return { ref: releaseId, response: ok(response) };
  }, async key => ok((await tx.get('releaseFailures', key)).response));
}
