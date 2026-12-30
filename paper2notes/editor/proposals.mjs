import { assigned, eligible } from './accounts.mjs';
import { DAY, KEEP, PAGE, bad, conflict, fingerprint, forbidden, id, iso, limited, missing, ok, order,
  pageResult, rate, readCursor, retry, unavailable } from './core.mjs';
import { invalidWords, matches, safePublic, validWords, withWords } from './content.mjs';
import { currentRevision, forgotten, isLive, lock, proposalWithheld, proposalWithholdings, restoreTarget, state, suppressed, withheldWords } from './history.mjs';

const unfinished = ['submitted', 'needs_changes', 'stale', 'approved', 'publication_failed'];
export const proposalDigest = p => fingerprint([p.pageId, p.passageId, p.baseVersion, p.baseHash, p.before, p.after,
  p.words, p.reason, p.restoredFrom, p.restoredFromPageVersionId, p.supersedes, p.baseRevisionId]);
export const matchesSavedBase = (current, p) => matches(current, p) && current.id === p.baseRevisionId;
const expired = (p, now) => p.status === 'expired' || p.purgeAt !== null && p.purgeAt <= now;
const expiry = (p, now) => ({ id: p.id, pageId: p.pageId, passageId: p.passageId, owner: p.owner,
  status: 'expired', createdAt: p.createdAt, expiredAt: p.purgeAt ?? now, purgeAt: null });
const ownOrReview = (a, p, now) => p.owner === a.id || (!expired(p, now) && assigned(a, p.pageId));
export const canDecide = (a, p, current, now) => p.owner !== a.id && p.status === 'submitted' && !expired(p, now) &&
  assigned(a, p.pageId) && matchesSavedBase(current, p);

async function proposalView(tx, c, a, p) {
  if (!p || !ownOrReview(a, p, c.now)) return null;
  const { id, pageId, passageId } = p;
  const isOwn = p.owner === a.id;
  const author = isOwn ? a : await tx.get('accounts', p.owner);
  if (!author || author.deleted) return null;
  if (expired(p, c.now)) return { id, pageId, passageId, status: 'expired', expiredAt: iso(p.expiredAt ?? p.purgeAt), isOwn: true };
  const withheldAt = await proposalWithheld(tx, p);
  if (withheldAt) return { id, pageId, passageId, status: 'withheld', withheldAt, isOwn };
  const live = unfinished.includes(p.status) ? await state(tx) : null;
  const current = isLive(live) ? await currentRevision(tx, live, passageId) : null;
  const { baseVersion, baseHash, words, reason, digest, feedback, restoredFrom, restoredFromPageVersionId, supersedes, before, after,
    publishedPageVersionId } = p;
  const status = current && !matchesSavedBase(current, p) ? 'stale' : p.status;
  const canReview = eligible(author, c) && status === 'submitted' && isLive(live) && live.operation !== 'withdraw' && canDecide(a, p, current, c.now) &&
    !await lock(tx, passageId, c.now) && !await suppressed(tx, current);
  return { id, pageId, passageId, baseVersion, baseHash, words, reason, digest, status, feedback, restoredFrom, restoredFromPageVersionId, supersedes,
    before, after, publishedPageVersionId, createdAt: iso(p.createdAt), isOwn, canDecide: Boolean(canReview),
    authorAlias: p.authorAlias };
}
export async function getProposal(tx, c, { a }) {
  const p = await tx.get('proposals', c.params.proposalId);
  const view = await proposalView(tx, c, a, p);
  return view ? ok(view) : missing();
}
export async function listProposals(tx, c, { a }) {
  const { scope, pageId } = c.query;
  const where = [];
  if (scope === 'mine') where.push(['owner', '==', a.id]);
  else {
    if (!a.roles.includes('teacher') || !a.pages.length || pageId && !assigned(a, pageId)) return forbidden();
    where.push(['status', '==', 'submitted']);
    if (!pageId && !a.pages.includes('*')) where.push(['pageId', 'in', a.pages]);
  }
  if (pageId) where.push(['pageId', '==', pageId]);
  const namespace = [scope, a.id, pageId ?? null];
  const rows = await tx.list('proposals', { where, sort: order, start: readCursor(c, namespace) });
  const items = [];
  for (const row of rows.slice(0, PAGE)) {
    if (scope === 'review' && row.owner === a.id) continue;
    const view = await proposalView(tx, c, a, row);
    if (view) items.push(view);
  }
  return ok(pageResult(c, namespace, rows, items));
}
const details = (p, current) => ({ proposalId: p.id, base: p.before, current: current.snapshot, words: p.words, reason: p.reason });
async function earlierBase(tx, current, base) {
  if (matches(current, base)) return current;
  const where = [['baseKey', '==', fingerprint([base.pageId, base.passageId, base.baseVersion, base.baseHash])]];
  const [old] = await tx.list('revisions', { where, sort: order, limit: 1 });
  return old && !await suppressed(tx, old) ? old : null;
}

async function submit(tx, c, a, base, restoredFrom = null, restoredFromPageVersionId = null) {
  if (!safePublic(base.reason)) return { response: invalidWords() };
  const live = await state(tx);
  if (!isLive(live) || live.operation === 'withdraw') return { response: unavailable() };
  const current = await currentRevision(tx, live, base.passageId);
  if (!current) return { response: missing() };
  if (await lock(tx, base.passageId, c.now) || await suppressed(tx, current)) return { response: conflict('passage_locked') };
  const old = await earlierBase(tx, current, base);
  if (!old) return { response: conflict('stale_base') };
  if (!validWords(old, base.words) || fingerprint(old.private.words) === fingerprint(base.words)) return { response: invalidWords() };
  if (await withheldWords(tx, base.passageId, base.words)) return { response: conflict('passage_locked') };
  const superseded = base.supersedes ? await tx.get('proposals', base.supersedes) : null;
  if (base.supersedes && (!superseded || superseded.owner !== a.id || superseded.passageId !== base.passageId ||
    !(['stale', 'needs_changes', 'publication_failed'].includes(superseded.status) || await proposalWithheld(tx, superseded) ||
      unfinished.includes(superseded.status) && !matchesSavedBase(current, superseded)) || expired(superseded, c.now))) return { response: missing() };
  const open = await tx.list('proposals', { where: [['owner', '==', a.id], ['status', 'in', unfinished]], limit: 100 });
  if (open.length >= 100) return { response: limited() };
  const active = open.filter(p => !expired(p, c.now) && p.id !== superseded?.id);
  if (active.length >= 10) {
    const withheld = await proposalWithholdings(tx, active);
    if (active.filter(p => !withheld.get(p.id)).length >= 10) return { response: limited() };
  }
  if (!await rate(tx, 'submit', a.id, c.now, 12, DAY)) return { response: limited() };
  const stale = !matches(current, base);
  const p = { id: id(), owner: a.id, authorAlias: a.alias, pageId: base.pageId, passageId: base.passageId,
    baseVersion: base.baseVersion, baseHash: base.baseHash, baseRevisionId: old.id, words: base.words, reason: base.reason, restoredFrom, restoredFromPageVersionId,
    supersedes: base.supersedes ?? null, status: stale ? 'stale' : 'submitted', createdAt: c.now, purgeAt: c.now + KEEP,
    feedback: null, before: old.snapshot, after: withWords(old.snapshot, base.words), publishedPageVersionId: null };
  p.digest = proposalDigest(p);
  tx.create('proposals', p.id, p);
  if (superseded && !stale) tx.set('proposals', superseded.id, { ...superseded, status: 'withdrawn' });
  return { ref: p.id, meta: { status: p.status, revisionId: current.id, ...(stale ? { code: 'stale_base' } : {}) }, response: stale ? conflict('stale_base', details(p, current)) : [201, await proposalView(tx, c, a, p)] };
}
async function replayProposal(tx, c, a, ref, status, saved) {
  const p = await tx.get('proposals', ref);
  const view = await proposalView(tx, c, a, p);
  if (!view) return missing();
  if (status !== 409) {
    if (['expired', 'withheld'].includes(view.status)) return [status, view];
    return [status, { ...view, status: saved.status, canDecide: false, publishedPageVersionId: null,
      feedback: status === 201 ? null : view.feedback }];
  }
  const current = saved.revisionId && await tx.get('revisions', saved.revisionId);
  const mayShow = !['expired', 'withheld'].includes(view.status) && current && !await suppressed(tx, current);
  return conflict(saved.code, mayShow ? details(p, current) : undefined);
}
export async function createProposal(tx, c, { a }) {
  if (!eligible(a, c)) return forbidden();
  return retry(tx, c, 'proposal', a.id, c.body, () => submit(tx, c, a, c.body),
    (ref, status, saved) => replayProposal(tx, c, a, ref, status, saved));
}
export async function restore(tx, c, { a }) {
  if (!eligible(a, c)) return forbidden();
  const b = c.body;
  const { passageId } = c.params;
  return retry(tx, c, `restore:${passageId}`, a.id, b, async () => {
    const { from, current, pageVersionId } = await restoreTarget(tx, c, b.pageId, b.fromPageVersionId);
    const base = { pageId: current.pageId, passageId, baseVersion: b.baseVersion, baseHash: b.baseHash,
      words: from.private.words, reason: b.reason };
    return submit(tx, c, a, base, from.id, pageVersionId);
  }, (ref, status, saved) => replayProposal(tx, c, a, ref, status, saved));
}
export async function decide(tx, c, { a }) {
  const { proposalId } = c.params;
  return retry(tx, c, `decision:${proposalId}`, a.id, c.body, async () => {
    const p = await tx.get('proposals', proposalId);
    if (!p || !ownOrReview(a, p, c.now) || await forgotten(tx, p.owner)) return { response: missing() };
    if (!assigned(a, p.pageId) || p.owner === a.id) return { response: forbidden() };
    if (p.status !== 'submitted' || expired(p, c.now)) return { response: conflict('approval_changed') };
    const live = await state(tx), current = await currentRevision(tx, live, p.passageId);
    if (!isLive(live) || live.operation === 'withdraw') return { response: unavailable() };
    if (await lock(tx, p.passageId, c.now) || current && await suppressed(tx, current)) return { response: conflict('passage_locked') };
    if (await proposalWithheld(tx, p)) return { response: conflict('passage_locked') };
    const { proposalDigest: digest, baseVersion, baseHash, decision, reason } = c.body;
    if (reason && (!reason.trim() || /[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/u.test(reason))) return { response: bad() };
    if (p.digest !== digest || p.digest !== proposalDigest(p) || p.baseHash !== baseHash || p.baseVersion !== baseVersion) {
      return { response: conflict('approval_changed') };
    }
    if (!matchesSavedBase(current, p)) {
      tx.set('proposals', p.id, { ...p, status: 'stale' });
      const code = 'approval_changed';
      return { ref: p.id, meta: { revisionId: current?.id ?? null, code }, response: conflict(code, current ? details(p, current) : undefined) };
    }
    const author = await tx.get('accounts', p.owner);
    if (!author || !eligible(author, c)) return { response: conflict('approval_changed') };
    const next = { ...p, status: decision === 'approve' ? 'approved' : 'needs_changes',
      feedback: reason ?? null, purgeAt: c.now + KEEP };
    const decisionId = id();
    tx.create('decisions', decisionId, { id: decisionId, proposalId: p.id, teacher: a.id, owner: p.owner, decision,
      digest, baseVersion, baseHash, baseRevisionId: p.baseRevisionId, reason: reason ? 'private_feedback' : 'approved_exact_text', createdAt: c.now });
    next.decisionId = decisionId;
    tx.set('proposals', p.id, next);
    return { ref: p.id, meta: { status: next.status }, response: ok(await proposalView(tx, c, a, next)) };
  }, (ref, status, saved) => replayProposal(tx, c, a, ref, status, saved));
}
export async function scrubProposals(tx, now) {
  const rows = await tx.list('proposals', { where: [['purgeAt', '<=', now], ['purgeAt', '>', 0]], limit: 100 });
  for (const p of rows) tx.set('proposals', p.id, expiry(p, now));
  return rows.length;
}
