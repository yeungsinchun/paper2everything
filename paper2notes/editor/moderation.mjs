import { DAY, KEEP, PAGE, bad, conflict, fingerprint, forbidden, id, iso, limited, missing, ok, order, pageResult, rate, readCursor, retry } from './core.mjs';
import { WITHHELD_REASON, currentRevision, state } from './history.mjs';

const feedbackSafe = text => text.trim() && !/[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/u.test(text);
export async function report(tx, c, { a }) {
  const b = c.body;
  return retry(tx, c, 'report', a.id, b, async () => {
    if (!feedbackSafe(b.reason)) return { response: bad() };
    if (!await rate(tx, 'report', a.id, c.now, 10, DAY)) return { response: limited() };
    let revisionId = b.revisionId;
    if (b.pageVersionId) {
      const version = await tx.get('pageVersions', b.pageVersionId);
      if (version?.pageId !== b.pageId || !version.passages[b.passageId]) return { response: missing() };
      revisionId = version.passages[b.passageId];
    }
    const target = await tx.get('revisions', revisionId);
    if (target?.passageId !== b.passageId) return { response: missing() };
    const ref = id();
    tx.create('reports', ref, { id: ref, reporter: a.id, passageId: b.passageId, revisionId, category: b.category,
      reason: b.reason, status: 'received', createdAt: c.now, purgeAt: c.now + KEEP });
    return { ref, response: [201, { id: ref, status: 'received' }] };
  }, async ref => {
    const row = await tx.get('reports', ref);
    return row ? [201, { id: ref, status: 'received' }] : missing();
  });
}
export async function listReports(tx, c, { a }) {
  if (!a.roles.includes('moderator')) return forbidden();
  const scope = ['reports', a.id];
  const rows = await tx.list('reports', { where: [['status', '==', 'received']], sort: order, start: readCursor(c, scope) });
  const items = rows.slice(0, PAGE).filter(r => r.purgeAt > c.now).map(r => ({ id: r.id, passageId: r.passageId,
    revisionId: r.revisionId, category: r.category, reason: r.reason, createdAt: iso(r.createdAt) }));
  return ok(pageResult(c, scope, rows, items));
}
export async function suppressRevision(tx, revision, now) {
  const marker = { id: revision.id, passageId: revision.passageId, state: 'suppressed', suppressedAt: iso(now), reason: WITHHELD_REASON };
  const contentKey = fingerprint([revision.passageId, revision.private.words]);
  const live = await state(tx);
  const active = await currentRevision(tx, live, revision.passageId);
  if (active && contentKey === fingerprint([active.passageId, active.private.words])) {
    tx.set('editorState', 'live', { ...live, editionBlocked: true });
  }
  if (!await tx.get('suppressedRevisions', revision.id)) tx.create('suppressedRevisions', revision.id, marker);
  if (!await tx.get('suppressedWords', contentKey)) tx.create('suppressedWords', contentKey, { suppressedAt: marker.suppressedAt });
}
export async function decideReport(tx, c, { a }) {
  if (!a.roles.includes('moderator')) return forbidden();
  const { reportId } = c.params;
  const b = c.body;
  return retry(tx, c, `moderate:${reportId}`, a.id, b, async () => {
    if (!feedbackSafe(b.privateReason) || b.publicReason && b.publicReason !== WITHHELD_REASON) return { response: bad() };
    const r = await tx.get('reports', reportId);
    if (!r || r.purgeAt <= c.now) return { response: missing() };
    if (r.status !== 'received') return { response: conflict('approval_changed') };
    const target = await tx.get('revisions', r.revisionId);
    if (!target) return { response: missing() };
    if (b.decision === 'suppress') await suppressRevision(tx, target, c.now);
    const status = b.decision === 'suppress' ? 'suppressed' : 'dismissed';
    const auditId = id();
    tx.create('moderationAudit', auditId, { id: auditId, reportId, actor: a.id, target: target.id, status, createdAt: c.now });
    tx.set('reports', reportId, { ...r, status, privateReason: b.privateReason, purgeAt: c.now + KEEP });
    return { ref: reportId, response: ok({ id: reportId, status }) };
  }, async ref => {
    const row = await tx.get('reports', ref);
    return row ? ok({ id: ref, status: row.status }) : missing();
  });
}

export async function lockPassage(tx, passageId, until, now, operator) {
  const live = await state(tx);
  if (!live?.passages[passageId] || !Number.isSafeInteger(until) || until < 0 || until > now + KEEP) throw bad();
  if (until > now) tx.set('passageLocks', passageId, { id: passageId, until, expiresAt: new Date(until) });
  else tx.remove('passageLocks', passageId);
  const key = id();
  tx.create('operatorAudit', key, { id: key, operator, action: 'passage_lock', passageId, until, createdAt: now });
}
export async function scrubReports(tx, now) {
  const rows = await tx.list('reports', { where: [['purgeAt', '<=', now]], limit: 100 });
  for (const row of rows) tx.remove('reports', row.id);
  return rows.length;
}
