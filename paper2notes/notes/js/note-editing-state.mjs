const token = v => typeof v === 'string' && /^[a-zA-Z0-9._:-]{1,160}$/.test(v);
const text = (v, max) => typeof v === 'string' && v.length <= max;
export const SUMMARY_LIMIT = 120;
export const FEEDBACK_LIMIT = 240;
const FIELD_LIMIT = 4000;

export function account(value) {
  if (!token(value?.actorKey) || !text(value.alias, 100) || !value.alias.trim()) return null;
  return { actorKey: value.actorKey, alias: value.alias, canEdit: value.canEdit === true, canReview: value.canReview === true };
}

export function passageIndex(value) {
  if (!token(value?.id) || !Array.isArray(value.passages)) return null;
  const passages = new Map();
  for (const p of value.passages) {
    if (!token(p?.id) || passages.has(p.id) || !text(p.anchor, 200) || !p.anchor || !text(p.label, 200) || !p.label.trim()) return null;
    passages.set(p.id, { id: p.id, anchor: p.anchor, label: p.label, kind: p.kind === 'more' ? 'more' : null });
  }
  return { id: value.id, passages };
}

export function snapshot(value, expectedPassage) {
  if (value?.passageId !== expectedPassage || !token(value?.version) || !text(value.base, 256) || !value.base || !Array.isArray(value.parts)) return null;
  const ids = new Set();
  const parts = [];
  for (const part of value.parts) {
    if (!token(part?.id) || ids.has(part.id) || !['prose', 'locked'].includes(part.kind) || !text(part.text, FIELD_LIMIT)) return null;
    if (part.kind === 'prose' && (!Number.isSafeInteger(part.limit) || part.limit < part.text.length || part.limit < 1 || part.limit > FIELD_LIMIT)) return null;
    ids.add(part.id);
    parts.push({ id: part.id, kind: part.kind, text: part.text, limit: part.kind === 'prose' ? part.limit : 0 });
  }
  if (!parts.some(p => p.kind === 'prose')) return null;
  return { passageId: expectedPassage, version: value.version, base: value.base, parts };
}

export function checkDraft(base, values, summary) {
  const problems = new Map();
  const changes = [];
  for (const part of base.parts) {
    if (part.kind !== 'prose') continue;
    const value = values.get(part.id);
    if (typeof value !== 'string' || !value.trim()) {
      problems.set(part.id, 'Enter some text.');
    } else if (value.length > part.limit) {
      problems.set(part.id, `Use ${part.limit} characters or fewer.`);
    } else if (value !== part.text) changes.push({ id: part.id, text: value });
  }
  const reason = typeof summary === 'string' ? summary.trim() : '';
  if (!reason || reason.length > SUMMARY_LIMIT) problems.set(null, 'Add a short public summary.');
  if (!changes.length && !problems.size) problems.set(base.parts.find(p => p.kind === 'prose').id, 'Change some passage text before previewing.');
  return { changes, reason, problems };
}

export function proposal(session, draft) {
  if (session?.canEdit !== true || !draft || session.actorKey !== draft.owner || !draft.previewed || draft.conflict) return null;
  const { changes, reason, problems } = checkDraft(draft.base, draft.values, draft.summary);
  if (problems.size) return null;
  return {
    passageId: draft.base.passageId, baseVersion: draft.base.version, base: draft.base.base,
    changes, summary: reason, retryKey: draft.retryKey, ...(draft.revises ? { revises: draft.revises } : {}),
    ...(draft.restore && keepsRestoreWords(draft) ? { restores: draft.restore.version } : {}),
  };
}

function keepsRestoreWords(draft) {
  return draft.base.parts.every(part => part.kind !== 'prose' || draft.values.get(part.id) === draft.restore.values.get(part.id));
}

export function compatibleFields(before, latest) {
  if (before.passageId !== latest.passageId || before.parts.length !== latest.parts.length) return false;
  return before.parts.every((p, i) => p.id === latest.parts[i].id && p.kind === latest.parts[i].kind);
}

const states = new Set(['waiting', 'returned', 'approved', 'publication-failed', 'published']);
export function privateRecord(value) {
  if (!token(value?.id) || !token(value.revision) || !states.has(value.status) || !token(value.passageId) ||
      !text(value.summary, SUMMARY_LIMIT) || !text(value.alias, 100) || (value.status === 'published' && !token(value.released))) return null;
  return {
    id: value.id, revision: value.revision, passageId: value.passageId, status: value.status,
    passageLabel: text(value.passageLabel, 200) ? value.passageLabel : '',
    isOwn: value.isOwn === true, independent: value.isOwn === false,
    canDecide: value.isOwn === false && value.canDecide === true,
    summary: value.summary, alias: value.alias,
    feedback: text(value.feedback, FEEDBACK_LIMIT) ? value.feedback : '',
    released: value.status === 'published' && token(value.released) ? value.released : null,
    before: snapshot(value.before, value.passageId), after: snapshot(value.after, value.passageId),
  };
}

export function reviewDecision(session, item, action, feedback = '') {
  if (session?.canReview !== true || item?.canDecide !== true || item.status !== 'waiting' || !item.before || !item.after) return null;
  if (!['approve', 'return'].includes(action)) return null;
  const reason = typeof feedback === 'string' ? feedback.trim() : '';
  if (action === 'return' && (!reason || reason.length > FEEDBACK_LIMIT)) return null;
  return { id: item.id, revision: item.revision, action, ...(action === 'return' ? { feedback: reason } : {}) };
}

export function publicHistory(value) {
  if (!Array.isArray(value)) return null;
  const ids = new Set();
  const versions = [];
  for (const row of value) {
    if (row?.state !== 'released' || !token(row.id) || ids.has(row.id) ||
        !text(row.when, 35) || !Number.isFinite(Date.parse(row.when)) || typeof row.withheld !== 'boolean' ||
        (row.passageId != null && !token(row.passageId))) continue;
    const omitted = row.withheld === true;
    if (!omitted && (!text(row.label, 80) || !row.label.trim() || !text(row.summary, 500) || !text(row.alias, 100))) continue;
    ids.add(row.id);
    versions.push({ id: row.id, label: omitted ? '' : row.label, when: row.when, withheld: omitted,
      current: !omitted && row.current === true, summary: omitted ? 'Version withheld' : row.summary, alias: omitted ? '' : row.alias,
      ...(row.passageId ? { passageId: row.passageId } : {}) });
  }
  return versions.sort((a, b) => Date.parse(b.when) - Date.parse(a.when) || (a.id < b.id ? -1 : 1));
}

function releasedText(value, id) {
  if (value?.passageId !== id || !Array.isArray(value.parts) || !value.parts.length ||
      value.parts.some(part => !text(part?.text, FIELD_LIMIT))) return null;
  return { parts: value.parts.map(part => ({ text: part.text })) };
}

export function sameVersionScope(first, second) {
  return (first?.passageId ?? null) === (second?.passageId ?? null);
}

export function publicComparison(value, first, second) {
  if (first.id === second.id || first.withheld || second.withheld || !sameVersionScope(first, second) || value?.state !== 'released' ||
      value.first !== first.id || value.second !== second.id || !Array.isArray(value.changes)) return null;
  const changes = [];
  const seen = new Set();
  for (const row of value.changes) {
    if (row?.state !== 'released' || !token(row.passageId) || seen.has(row.passageId) ||
        (first.passageId && first.passageId !== row.passageId)) return null;
    const before = releasedText(row.before, row.passageId);
    const after = releasedText(row.after, row.passageId);
    if (!before || !after) return null;
    seen.add(row.passageId);
    changes.push({ passageId: row.passageId, before, after, canRestore: row.canRestore === true,
      ...(text(row.passageLabel, 200) && row.passageLabel ? { passageLabel: row.passageLabel } : {}) });
  }
  return { changes, omitted: value.omitted === true };
}

// Bound the word diff so old editions with very long passages cannot stall reading.
export function diffWords(before, after) {
  const split = s => s.match(/[\p{L}\p{N}\p{M}]+|\s+|[^\p{L}\p{N}\p{M}\s]/gu) ?? [];
  const a = split(before), b = split(after);
  if (before === after) return [['same', before]];
  if (a.length * b.length > 120_000) return [['del', before], ['ins', after]];
  const length = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      length[i][j] = a[i] === b[j] ? length[i + 1][j + 1] + 1 : Math.max(length[i + 1][j], length[i][j + 1]);
    }
  }
  const parts = [];
  function push(type, word) {
    if (parts.at(-1)?.[0] === type) parts.at(-1)[1] += word;
    else parts.push([type, word]);
  }
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { push('same', a[i]); i++; j++; }
    else if (i < a.length && (j === b.length || length[i + 1][j] >= length[i][j + 1])) push('del', a[i++]);
    else push('ins', b[j++]);
  }
  return parts;
}
