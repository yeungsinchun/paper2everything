import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { roles } from './accounts.mjs';
import { DAY, KEEP, database, fingerprint, id, store, valid } from './core.mjs';
import { state } from './history.mjs';
import { lockPassage, scrubReports } from './moderation.mjs';
import { knownRollback } from './release.mjs';
import { scrubProposals } from './proposals.mjs';
import { checkedCandidate, readStageManifest, stageCandidate } from './candidate.mjs';

const known = () => new Error('Invalid operator action or account');
async function accountFor(tx, actorKey) {
  if (!valid('Id')(actorKey)) throw known();
  const rows = await tx.list('accounts', { where: [['actorKey', '==', actorKey]], limit: 2 });
  if (rows.length !== 1 || rows[0].deleted) throw known();
  return rows[0];
}
function audit(tx, operator, action, target, now, details = {}) {
  const key = id();
  tx.create('operatorAudit', key, { id: key, operator, action, target, createdAt: now, ...details });
}
export async function bootstrap(tx, key, operator, now) {
  const already = await tx.get('operatorState', 'bootstrap');
  const a = await accountFor(tx, key);
  if (already || a.roles.length || a.suspended) throw known();
  tx.create('operatorState', 'bootstrap', { createdAt: now });
  tx.set('accounts', a.id, { ...a, roles: ['admin'], generation: a.generation + 1 });
  audit(tx, operator, 'bootstrap_admin', a.id, now);
}
export async function changeAccount(tx, { adminKey, targetKey, action, role, pages = [], operator, now }) {
  const a = await accountFor(tx, adminKey), target = await accountFor(tx, targetKey);
  if (!a.roles.includes('admin') || a.suspended || a.id === target.id || !['grant', 'revoke', 'invite', 'uninvite', 'suspend', 'resume'].includes(action)) throw known();
  const next = { ...target, generation: target.generation + 1 };
  if (action === 'grant' || action === 'revoke') {
    if (!roles.includes(role)) throw known();
    next.roles = action === 'grant' ? [...new Set([...target.roles, role])] : target.roles.filter(value => value !== role);
    if (role === 'teacher') {
      const live = await state(tx);
      if (action === 'grant' && (!pages.length || pages.length > 30 || pages.includes('*') && pages.length !== 1 ||
        pages.some(p => p !== '*' && (!valid('PageId')(p) || !live?.pages[p])))) throw known();
      next.pages = action === 'grant' ? [...new Set(pages)] : [];
    }
  } else if (['suspend', 'resume'].includes(action)) next.suspended = action === 'suspend';
  else next.invited = action === 'invite';
  tx.set('accounts', next.id, next);
  audit(tx, operator, action, next.id, now, { admin: a.id, role: role ?? null, pages: next.pages });
}
export async function beginRollout(tx, releaseId, operator, now) {
  if (!valid('Id')(releaseId)) throw known();
  const stage = await tx.get('releaseCandidates', releaseId), live = await state(tx);
  if (!stage || (live?.releaseId ?? null) !== stage.manifest.previousReleaseId || await tx.get('releases', releaseId) ||
    live?.hold && live.hold !== releaseId && stage.manifest.operation === 'publish' || !await knownRollback(tx, stage.manifest)) throw known();
  tx.set('editorState', 'live', { ...live, hold: releaseId });
  audit(tx, operator, 'begin_rollout', releaseId, now);
}
export async function sweep(tx, now) {
  const proposals = await scrubProposals(tx, now), reports = await scrubReports(tx, now);
  const accounts = await tx.list('deletionQueue', { limit: 1 });
  let removed = 0;
  if (accounts.length) {
    const { id: account } = accounts[0];
    const all = await tx.list('proposals', { where: [['owner', '==', account]], limit: 50 });
    const reports = await tx.list('reports', { where: [['reporter', '==', account]], limit: 50 });
    const sessions = await tx.list('sessions', { where: [['account', '==', account]], limit: 50 });
    // Avoid writing any of the same documents that expiry cleanup may have touched in this transaction.
    for (const row of all) if (!row.purgeAt || row.purgeAt > now) { tx.remove('proposals', row.id); removed++; }
    for (const row of reports) if (row.purgeAt > now) { tx.remove('reports', row.id); removed++; }
    for (const row of sessions) { tx.remove('sessions', row.id); removed++; }
    if (!all.length && !reports.length && !sessions.length) tx.remove('deletionQueue', account);
  }
  return { proposals, reports, removed };
}
export async function sweepTtl(tx, now) {
  let count = 0;
  for (const name of ['challenges', 'sessions', 'retries', 'limits', 'passageLocks']) {
    const stale = await tx.list(name, { where: [['expiresAt', '<=', new Date(now)]], limit: 50 });
    for (const row of stale) { tx.remove(name, row.id); count++; }
  }
  return count;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [command, ...args] = process.argv.slice(2);
  const env = process.env, now = Date.now(), operator = env.EDITOR_OPERATOR;
  let db;
  try {
    const local = env.EDITOR_MODE === 'local';
    const project = env.EDITOR_PROJECT_ID ?? '';
    if (!operator || !/^[\w.-]{1,48}$/.test(operator) || !/^[a-z][a-z0-9-]{4,29}$/.test(project) ||
      (local ? !project.startsWith('demo-') || !/^127\.0\.0\.1:\d+$/.test(env.FIRESTORE_EMULATOR_HOST ?? '') :
        env.EDITOR_OPERATOR_ENABLED !== '1' || Boolean(env.FIRESTORE_EMULATOR_HOST))) throw known();
    db = database(project, env.EDITOR_DATABASE_ID);
    const run = store(db);
    let summary = { ok: true };
    if (command === 'bootstrap-admin' && args.length === 1) await run(tx => bootstrap(tx, args[0], operator, now));
    else if (command === 'account' && args.length >= 3) {
      const [adminKey, targetKey, action, role, scope] = args;
      await run(tx => changeAccount(tx, { adminKey, targetKey, action, role, pages: scope?.split(',') ?? [], operator, now }));
    } else if (command === 'lock' && args.length === 3) {
      const [adminKey, passageId, days] = args;
      const length = Number(days) * DAY;
      if (!Number.isSafeInteger(length) || length < 0 || length > KEEP) throw known();
      await run(async tx => {
        const a = await accountFor(tx, adminKey);
        if (a.suspended || !a.roles.some(role => role === 'admin' || role === 'moderator')) throw known();
        await lockPassage(tx, passageId, length ? now + length : 0, now, operator);
      });
    } else if (command === 'stage-release' && args.length >= 1 && args.length <= 2) {
      const { manifest, editIds } = readStageManifest(args[0]);
      const git = (...a) => execFileSync('git', a, { cwd: new URL('../../', import.meta.url), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (git('rev-parse', 'HEAD') !== manifest.sourceCommit || git('status', '--porcelain', '--untracked-files=normal')) throw known();
      const candidate = checkedCandidate({ previous: args[1] });
      if (manifest.previousReleaseId && manifest.operation === 'publish' && !args[1]) throw known();
      await run(async tx => {
        await stageCandidate(tx, manifest, candidate, now, editIds);
        audit(tx, operator, 'stage_release', manifest.releaseId, now, { digest: fingerprint(manifest) });
      });
    } else if (command === 'begin-rollout' && args.length === 1) await run(tx => beginRollout(tx, args[0], operator, now));
    else if (command === 'sweep' && !args.length) summary = { ...await run(tx => sweep(tx, now)), ephemeral: await run(tx => sweepTtl(tx, now)) };
    else throw known();
    console.log(JSON.stringify(summary));
  } catch {
    console.error('Operator action refused or unavailable. No private data was printed.');
    process.exitCode = 1;
  } finally { await db?.terminate(); }
}
