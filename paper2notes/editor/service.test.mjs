import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as grpcServer } from 'node:http2';
import { once } from 'node:events';
import { test } from 'node:test';
import { OAuth2Client } from 'google-auth-library';
import { loadLayout } from '../scripts/build-books.mjs';
import { sourceFields } from '../scripts/editable-source.mjs';
import { compilePassages } from '../scripts/passage-registry.mjs';
import { checkedCandidate, packCandidate, stageCandidate } from './candidate.mjs';
import { DAY, KEEP, database, sha, store, valid } from './core.mjs';
import { beginRollout, bootstrap, changeAccount, sweep } from './operator.mjs';
import { service, settings } from './server.mjs';

const local = /^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '');
const project = `demo-p2n-editor-${randomBytes(4).toString('hex')}`;
const origin = 'https://notes.example.test';
const clientId = 'notes-editor.apps.googleusercontent.com';
const pageId = 'page-0019', figure = 'passage-0019', definition = 'passage-0020';
const figureWords = ['Givens: the mouse begins at A'];
const definitionWords = ['Vector — specify both magnitude and direction.'];
const privateFeedback = 'Mention the direction convention before the example.';
const summary = 'Clarify how to read the displacement example.';
const token = () => randomBytes(32).toString('base64url');
const envelope = request => ({ 'content-type': 'application/json', ...request });
const lookup = (e, passageId) => e.pages.find(p => p.id === pageId).passages.find(r => r.id === passageId);
const spec = (e, passageId, words, reason = summary) => ({ pageId, passageId, baseVersion: lookup(e, passageId).version,
  baseHash: lookup(e, passageId).baseHash, words, reason });
const wire = (name, value) => assert.ok(valid(name)(value), `${name} matches the v1 wire schema`);
const approval = (p, decision = 'approve', reason) => ({ decision, proposalDigest: p.digest, baseVersion: p.baseVersion,
  baseHash: p.baseHash, ...(reason ? { reason } : {}) });

async function listen(server, t) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  }));
  return `http://127.0.0.1:${server.address().port}`;
}
function client(url) {
  const jar = new Map();
  let csrf;
  const call = async (path, { method = 'GET', body, key, headers, sendCookie = true } = {}) => {
    const init = { method, headers: { ...(method === 'GET' ? {} : { origin }),
      ...(csrf ? { 'x-csrf-token': csrf } : {}), ...(key ? { 'idempotency-key': key } : {}),
      ...(sendCookie && jar.size ? { cookie: [...jar.values()].join('; ') } : {}), ...headers } };
    for (const name of Object.keys(init.headers)) if (init.headers[name] === undefined) delete init.headers[name];
    if (body !== undefined) { init.body = JSON.stringify(body); init.headers = envelope(init.headers); }
    const r = await fetch(`${url}/api/v1${path}`, init);
    for (const cookie of r.headers.getSetCookie()) {
      const raw = cookie.split(';', 1)[0];
      const name = raw.split('=', 1)[0];
      if (cookie.includes('Max-Age=0')) jar.delete(name);
      else jar.set(name, raw);
    }
    const data = r.status === 204 ? null : await r.json();
    if (r.ok && data?.csrfToken) csrf = data.csrfToken;
    assert.equal(r.headers.get('cache-control'), 'private, no-store');
    return { status: r.status, data, cookies: r.headers.getSetCookie() };
  };
  return { call, jar };
}
function revisedCandidate(changes) {
  const layout = loadLayout();
  const file = new URL('../layout/editable-passages.json', import.meta.url);
  const registry = JSON.parse(readFileSync(file));
  const verified = JSON.parse(readFileSync(new URL('../../paper2db/metadata/pointers/notes.json', import.meta.url)));
  const previous = structuredClone(registry);
  for (const [passageId, words] of changes) {
    const compiler = compilePassages(layout.pages, registry, verified);
    const edit = spec(compiler.edition, passageId, words);
    const { reason, ...input } = edit;
    const output = compiler.preview(input);
    layout.pages.find(p => p.route === output.route).content = output.content;
    const entry = registry.passages.find(p => p.id === passageId);
    const old = entry.revisions.at(-1);
    const replacement = sourceFields(output.content, []).find(f => f.anchor === old.anchor && f.kind === old.kind &&
      f.parts.some(p => p.public.kind === 'text' && p.public.text.includes(words[0])));
    assert.ok(replacement);
    entry.revisions.push({ ...old, baseHash: replacement.baseHash, ...(old.only ? { only: words[0] } : {}) });
  }
  return packCandidate(compilePassages(layout.pages, registry, verified, { previous }));
}

test('approved launch policy: disabled service has no dependency on Google or the database', async t => {
  assert.equal(settings({}), null);
  const url = await listen(service(), t);
  for (const path of ['/edition', '/session', `/pages/${pageId}/history`]) {
    const r = await client(url).call(path);
    assert.deepEqual([r.status, r.data.code], [503, 'temporarily_unavailable']);
  }
});

test('approved service scenarios: real Book 2 review, verified release, history, privacy and recovery', { timeout: 100_000 }, async t => {
  assert.ok(local, 'Set FIRESTORE_EMULATOR_HOST to a loopback Firestore emulator; never run this test against cloud data.');
  const db = database(project);
  t.after(async () => { await db.terminate(); });
  const txn = store(db);
  const now = Date.now();
  let time = now;
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const oauth = new OAuth2Client(clientId);
  const audienceCerts = { isolated: keys.publicKey.export({ type: 'spki', format: 'pem' }) };
  const jwt = (nonce, subject, extra = {}) => {
    const part = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const input = `${part({ alg: 'RS256', kid: 'isolated' })}.${part({ iss: 'https://accounts.google.com', sub: subject,
      aud: clientId, nonce, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600,
      email: 'not-retained@example.test', name: 'Do Not Retain', picture: 'https://example.test/private.png', ...extra })}`;
    return `${input}.${sign('RSA-SHA256', Buffer.from(input), keys.privateKey).toString('base64url')}`;
  };
  const verifyGoogle = async credential => (await oauth.verifySignedJwtWithCertsAsync(credential, audienceCerts, clientId,
    ['accounts.google.com', 'https://accounts.google.com'])).getPayload();
  let manifest;
  const liveManifestUrl = await listen(createServer((req, res) => {
    res.writeHead(manifest ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify(manifest ?? {}));
  }), t);
  const config = settings({ EDITOR_ENABLED: '1', EDITOR_MODE: 'local', EDITOR_ORIGIN: origin,
    EDITOR_LIVE_MANIFEST_URL: `${liveManifestUrl}/live.json`, EDITOR_GOOGLE_CLIENT_ID: clientId, EDITOR_PROJECT_ID: project,
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST, EDITOR_HMAC_KEY: token(),
    EDITOR_EXPORT_KEY: exportKey, EDITOR_RECEIPT_KEY: receiptKey });
  const url = await listen(service({ config, db, now: () => time, verifyGoogle }), t);
  const reader = client(url), author = client(url), teacher = client(url), admin = client(url), peer = client(url);
  const contributor = async (browser, subject) => {
    const challenge = await browser.call('/session/challenge', { method: 'POST' });
    assert.equal(challenge.status, 200);
    wire('Challenge', challenge.data);
    const cred = jwt(challenge.data.nonce, subject);
    const session = await browser.call('/session/google', { method: 'POST', body: { credential: cred } });
    assert.equal(session.status, 200);
    wire('Session', session.data);
    assert.match(session.cookies[0], /^__Host-p2n-session=[\w-]+; Max-Age=86400; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
    return session.data;
  };
  const releaseGet = id => reader.call(`/release/approved-edits?editionId=${id}`, { headers: { authorization: `Bearer ${exportKey}` } });
  const receive = (body, key, access = receiptKey) => reader.call('/release/receipts', { method: 'POST', body, key,
    headers: { origin: undefined, authorization: `Bearer ${access}` } });
  const checkoutOf = releaseId => sha(`checkout ${releaseId}`).slice(0, 40);
  const handoff = async (releaseId, candidate, previousReleaseId, editIds = [], operation = 'publish', sourceCommit = checkoutOf(releaseId)) => {
    const artifactDigests = { notes: sha('isolated HTML inventory'), notesOnlyPdfs: sha('isolated notes-only inventory'),
      withKeyPdfs: sha('isolated keyed inventory') };
    const receipt = { releaseId, operation, sourceCommit, previousReleaseId,
      editionId: candidate.editionId, artifactDigests, editIds };
    const { editIds: _, ...binding } = receipt;
    const checked = { schema: 'paper2notes.live-release.v1', ...binding };
    await txn(tx => stageCandidate(tx, checked, candidate, time, editIds));
    return { receipt, checked };
  };
  const decision = (who, proposal, body = approval(proposal), key = 'decision') => who.call(`/proposals/${proposal.id}/decisions`, { method: 'POST', body, key });
  const create = (who, body, key) => who.call('/proposals', { method: 'POST', body, key });
  const history = () => reader.call(`/pages/${pageId}/history`);

  await t.test('default off until a verified launch receipt; initial publication covers all nine books', async () => {
    assert.equal((await reader.call('/edition')).status, 503);
    const original = checkedCandidate();
    const { receipt, checked } = await handoff('launch', original, null);
    assert.equal((await receive(receipt, 'launch')).status, 409);
    await txn(tx => beginRollout(tx, 'launch', 'isolated-operator', time));
    assert.equal((await history()).status, 503);
    manifest = { ...checked, artifactDigests: { ...checked.artifactDigests, withKeyPdfs: sha('wrong PDF edition') } };
    assert.equal((await receive(receipt, 'launch')).data.code, 'release_unverified');
    manifest = checked;
    assert.equal((await receive(receipt, 'launch', exportKey)).status, 403);
    assert.equal((await receive(receipt, 'launch')).data.state, 'published');
    assert.equal((await receive(receipt, 'launch')).data.state, 'published');
    const edition = (await reader.call('/edition')).data;
    wire('Edition', edition);
    assert.equal(edition.pages.length, 192);
    assert.equal(edition.pages.flatMap(p => p.passages).length, 193);
    assert.deepEqual([...new Set(edition.pages.map(p => p.route.split('/')[1]))].sort(), Array.from({ length: 9 }, (_, i) => `book${i + 1}`));
    assert.doesNotMatch(JSON.stringify(edition), /lockedStructure|validator|candidatePages/);
    assert.equal((await history()).data.items.length, 1);
    console.log('Launch receipt: 192 lesson routes, 193 passages, nine books; mismatched keyed PDF digest refused.');
  });
  const original = (await reader.call('/edition')).data;
  const originalVersion = (await history()).data.items[0].id;
  let authorSession, teacherSession, adminSession;
  await t.test('Google nonce and origin checks, opaque rotation and server-derived roles', async () => {
    assert.equal((await peer.call('/session/challenge', { method: 'POST', headers: { origin: 'https://unrelated.example.test' } })).status, 403);
    const proof = await peer.call('/session/challenge', { method: 'POST' });
    const credential = jwt(proof.data.nonce, 'peer-google');
    const send = (value, headers) => peer.call('/session/google', { method: 'POST', body: { credential: value }, headers });
    assert.equal((await send(credential, { 'x-csrf-token': 'not-the-csrf' })).status, 403);
    assert.equal((await send(jwt('unbound', 'peer-google'))).status, 403);
    assert.equal((await send(jwt(proof.data.nonce, 'peer-google', { aud: 'another-client' }))).status, 401);
    assert.equal((await send(jwt(proof.data.nonce, 'peer-google', { exp: Math.floor(now / 1000) - 10 }))).status, 401);
    const parts = credential.split('.');
    parts[2] = Buffer.alloc(256).toString('base64url');
    assert.equal((await send(parts.join('.'))).status, 401);
    const copies = await Promise.all([send(credential), send(credential)]);
    assert.deepEqual(copies.map(r => r.status).sort(), [200, 403]);
    assert.deepEqual(copies.find(r => r.status === 200).data.roles, ['contributor']);
    authorSession = await contributor(author, 'author-google');
    teacherSession = await contributor(teacher, 'teacher-google');
    adminSession = await contributor(admin, 'operator-google');
    const unauthorizedStore = await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${project}/databases/(default)/documents/accounts`);
    assert.equal(unauthorizedStore.status, 403);
    await unauthorizedStore.arrayBuffer();
    const accounts = await txn(tx => tx.list('accounts'), true);
    assert.ok(accounts.every(a => !Object.hasOwn(a, 'sub') && !Object.hasOwn(a, 'name')));
    assert.doesNotMatch(JSON.stringify(accounts), /example\.test|Do Not Retain|author-google/);
    await txn(tx => bootstrap(tx, adminSession.actorKey, 'isolated-operator', time));
    await assert.rejects(txn(tx => bootstrap(tx, authorSession.actorKey, 'isolated-operator', time)));
    await txn(tx => changeAccount(tx, { adminKey: adminSession.actorKey, targetKey: teacherSession.actorKey,
      action: 'grant', role: 'teacher', pages: [pageId], now: time, operator: 'isolated-operator' }));
    const teacherAgain = await contributor(teacher, 'teacher-google');
    assert.equal(teacherAgain.actorKey, teacherSession.actorKey);
    assert.deepEqual(teacherAgain.roles, ['contributor', 'teacher']);
    const oldSession = author.jar.get('__Host-p2n-session');
    const again = await contributor(author, 'author-google');
    assert.equal(again.actorKey, authorSession.actorKey);
    assert.notEqual(author.jar.get('__Host-p2n-session'), oldSession);
    assert.equal((await reader.call('/session', { headers: { cookie: oldSession } })).data.status, 'anonymous');
    const loggedOut = author.jar.get('__Host-p2n-session');
    assert.equal((await author.call('/session', { method: 'DELETE' })).status, 204);
    assert.equal((await reader.call('/session', { headers: { cookie: loggedOut } })).data.status, 'anonymous');
    assert.equal((await contributor(author, 'author-google')).actorKey, authorSession.actorKey);
    console.log('Sessions: forged, expired, wrong-origin, wrong-CSRF and wrong-nonce credentials refused; concurrent token replay issued one session.');
  });

  let accepted, returnId, staleId, releaseBVersion, releaseCVersion, releasedFigureId, originalFigureId, competing, restoreRequest, restoreId;
  await t.test('author privacy, alert, exact review and idempotent saves and decisions', async () => {
    const input = spec(original, figure, figureWords);
    assert.equal((await reader.call('/proposals', { method: 'POST', body: input, key: 'anonymous', headers: { 'x-csrf-token': 'missing-session' } })).status, 401);
    assert.equal((await create(author, { ...input, reason: 'Write to private.name@example.test' }, 'pii')).data.code, 'invalid_words');
    assert.equal((await create(author, { ...input, words: ['<script>change this</script>'] }, 'markup')).status, 400);
    const saves = await Promise.all([create(author, input, 'figure'), create(author, input, 'figure')]);
    assert.deepEqual(saves.map(r => r.status), [201, 201]);
    assert.equal(saves[0].data.id, saves[1].data.id);
    accepted = saves[0].data;
    wire('Proposal', accepted);
    assert.equal((await create(author, { ...input, reason: 'Explain the starting position.' }, 'figure')).data.code, 'retry_key_reused');
    assert.equal((await peer.call(`/proposals/${accepted.id}`)).status, 404);
    assert.equal((await peer.call('/proposals?scope=review')).status, 403);
    assert.equal((await author.call('/release/approved-edits?editionId=' + original.editionId)).status, 403);
    const peerIdentity = (await peer.call('/session')).data;
    const peerCookies = peer.jar.get('__Host-p2n-session');
    await txn(tx => changeAccount(tx, { adminKey: adminSession.actorKey, targetKey: peerIdentity.actorKey,
      action: 'grant', role: 'teacher', pages: ['page-0001'], now: time, operator: 'isolated-operator' }));
    assert.equal((await reader.call('/session', { headers: { cookie: peerCookies } })).data.status, 'anonymous');
    await contributor(peer, 'peer-google');
    assert.equal((await peer.call(`/proposals/${accepted.id}`)).status, 404);
    assert.equal((await peer.call(`/proposals?scope=review&pageId=${pageId}`)).status, 403);
    const queue = await teacher.call('/proposals?scope=review');
    wire('Proposals', queue.data);
    assert.deepEqual(queue.data.items.map(p => p.id), [accepted.id]);
    assert.equal(queue.data.items[0].canDecide, true);
    assert.deepEqual(queue.data.items[0].before, lookup(original, figure));
    assert.deepEqual(queue.data.items[0].after.parts, [{ kind: 'text', text: figureWords[0] }, { kind: 'omitted' }]);
    assert.equal((await decision(author, accepted)).status, 403);
    assert.equal((await decision(peer, accepted)).status, 404);
    assert.equal((await decision(teacher, accepted, { ...approval(accepted), proposalDigest: sha('different review') })).data.code, 'approval_changed');
    const rv = await create(author, spec(original, definition, ['Vector — size and direction describe it.']), 'definition-return');
    returnId = rv.data.id;
    assert.equal((await decision(teacher, rv.data, approval(rv.data, 'return', privateFeedback))).data.status, 'needs_changes');
    assert.equal((await author.call(`/proposals/${returnId}`)).data.feedback, privateFeedback);
    const own = await create(teacher, input, 'own-teacher');
    assert.equal((await decision(teacher, own.data)).status, 403);
    const results = await Promise.all([decision(teacher, accepted), decision(teacher, accepted)]);
    assert.deepEqual(results.map(r => [r.status, r.data.status ?? r.data.code]), [[200, 'approved'], [200, 'approved']]);
    const decisions = await txn(tx => tx.list('decisions', { where: [['proposalId', '==', accepted.id]] }), true);
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].reason, 'approved_exact_text');
    const approved = await releaseGet(original.editionId);
    wire('ApprovedEdits', approved.data);
    assert.deepEqual(approved.data.items.map(p => [p.id, p.words, p.reason]), [[accepted.id, figureWords, summary]]);
    assert.equal((await history()).data.items.length, 1);
    assert.equal((await author.call(`/proposals/${accepted.id}`)).data.publishedPageVersionId, null);
    console.log('Review: exact before/after words and private returns; conflicting retry, self-approval and unassigned views refused.');
  });

  await t.test('release ordering, atomic stale conflict, stable page-pair comparison and restore', async () => {
    const otherInput = spec(original, figure, ['Givens: the mouse is initially at A']);
    competing = (await create(author, otherInput, 'competing')).data;
    const candidateB = revisedCandidate([[figure, figureWords]]);
    const { receipt, checked } = await handoff('second', candidateB, 'launch', [accepted.id]);
    await txn(tx => beginRollout(tx, 'second', 'isolated-operator', time));
    assert.equal((await decision(teacher, competing)).status, 503);
    assert.equal((await history()).status, 503);
    const fail = await reader.call('/release/second/failure', { method: 'POST', key: 'receipt-delay',
      headers: { origin: undefined, authorization: `Bearer ${receiptKey}` },
      body: { reason: 'receipt_missing', liveState: 'needs_reconciliation' } });
    assert.equal(fail.data.state, 'reconciliation_required');
    assert.equal((await releaseGet(original.editionId)).status, 503);
    manifest = checked;
    assert.equal((await receive({ ...receipt, editIds: [] }, 'wrong-edit-set')).data.code, 'release_unverified');
    const racing = await Promise.all([receive(receipt, 'second'), receive(receipt, 'second')]);
    assert.deepEqual(racing.map(r => r.status), [200, 200]);
    assert.equal((await history()).data.items.length, 2);
    const status = await author.call(`/proposals/${accepted.id}`);
    releaseBVersion = status.data.publishedPageVersionId;
    assert.equal(status.data.status, 'published');
    const changed = await decision(teacher, competing);
    assert.equal(changed.data.code, 'approval_changed');
    assert.deepEqual(changed.data.conflict.words, otherInput.words);
    assert.deepEqual((await decision(teacher, competing)).data, changed.data);
    const stale = await create(author, otherInput, 'stale');
    wire('Conflict', stale.data);
    assert.equal(stale.data.code, 'stale_base');
    staleId = stale.data.conflict.proposalId;
    assert.deepEqual((await author.call(`/proposals/${staleId}`)).data.words, otherInput.words);
    assert.equal((await peer.call(`/proposals/${staleId}`)).status, 404);
    const afterB = (await reader.call('/edition')).data;
    const next = (await create(author, spec(afterB, definition, definitionWords), 'definition')).data;
    assert.equal((await decision(teacher, next)).data.status, 'approved');
    const candidateC = revisedCandidate([[figure, figureWords], [definition, definitionWords]]);
    const third = await handoff('third', candidateC, 'second', [next.id]);
    await txn(tx => beginRollout(tx, 'third', 'isolated-operator', time));
    manifest = third.checked;
    const thirdResult = await receive(third.receipt, 'third');
    assert.equal(thirdResult.status, 200, thirdResult.data.code);
    releaseCVersion = (await history()).data.items[0].id;
    const paired = await reader.call(`/pages/${pageId}/comparison?from=${originalVersion}&to=${releaseCVersion}`);
    wire('PageComparison', paired.data);
    assert.deepEqual(paired.data.changes.map(p => [p.before.passageId, p.after.passageId]), [[figure, figure], [definition, definition]]);
    releasedFigureId = paired.data.changes[0].after.id;
    originalFigureId = paired.data.changes[0].before.id;
    const oldPage = await reader.call(`/pages/${pageId}/versions/${originalVersion}`);
    wire('PageVersion', oldPage.data);
    assert.equal(oldPage.data.releaseId, 'launch');
    assert.equal(oldPage.data.current, false);
    assert.equal((await reader.call(`/pages/page-0001/versions/${originalVersion}`)).status, 404);
    assert.equal((await reader.call(`/passages/${definition}/comparison?from=${releasedFigureId}&to=${releasedFigureId}`)).status, 404);
    const single = await reader.call(`/passages/${figure}/revisions/${releasedFigureId}`);
    wire('PublicRevision', single.data);
    assert.deepEqual(single.data.snapshot.parts[0], { kind: 'text', text: figureWords[0] });
    assert.doesNotMatch(JSON.stringify(single.data), /teacher-google|actorKey|feedback|lockedStructure/);
    const preview = await author.call(`/passages/${figure}/restore-preview?pageId=${pageId}&pageVersionId=${originalVersion}`);
    wire('RestorePreview', preview.data);
    assert.equal(preview.data.original.parts[0].text, lookup(original, figure).parts[0].text);
    restoreRequest = { pageId, fromPageVersionId: originalVersion, baseVersion: preview.data.current.version,
      baseHash: preview.data.current.baseHash, reason: 'Restore the original introductory wording.' };
    const restore = await author.call(`/passages/${figure}/restore`, { method: 'POST', key: 'restore', body: restoreRequest });
    restoreId = restore.data.id;
    assert.equal(restore.data.status, 'submitted');
    assert.equal(restore.data.restoredFrom, paired.data.changes[0].before.id);
    assert.equal(restore.data.publishedPageVersionId, null);
    const shared = await author.call(`/passages/${definition}/restore-preview?pageId=${pageId}&pageVersionId=${releaseBVersion}`);
    const selected = { pageId, fromPageVersionId: releaseBVersion, baseVersion: shared.data.current.version,
      baseHash: shared.data.current.baseHash, reason: 'Restore the definition from the selected page version.' };
    const send = () => author.call(`/passages/${definition}/restore`, { method: 'POST', key: 'restore-definition', body: selected });
    const fromB = await send();
    assert.equal(fromB.status, 201);
    const persisted = (await author.call(`/proposals/${fromB.data.id}`)).data;
    for (const restored of [fromB.data, persisted, (await send()).data]) {
      wire('RetainedProposal', restored);
      assert.equal(restored.restoredFrom, paired.data.changes[1].before.id);
      assert.equal(restored.restoredFromPageVersionId, releaseBVersion);
    }
    console.log('Restore: submission, stored detail and retry each identify the exact selected page version even when another page version shares its passage revision.');
    assert.equal((await history()).data.items.length, 3);
    console.log('Release: a receipt hold blocked edits and history; published snapshots and reviewed-restore draft stayed separate.');
  });

  await t.test('moderation suppression, expiry, account deletion and outage preserve privacy', async () => {
    await txn(tx => changeAccount(tx, { adminKey: adminSession.actorKey, targetKey: teacherSession.actorKey,
      action: 'grant', role: 'moderator', now: time, operator: 'isolated-operator' }));
    await contributor(teacher, 'teacher-google');
    const currentEdition = (await reader.call('/edition')).data;
    const selectedWords = [lookup(original, figure).parts[0].text];
    const ordinary = spec(currentEdition, figure, selectedWords);
    const awaiting = (await create(author, ordinary, 'awaiting-original')).data;
    const quota = client(url);
    await contributor(quota, 'quota-google');
    const unrelated = spec(currentEdition, definition, ['Vector — magnitude and direction describe it.']);
    for (let i = 0; i < 10; i++) assert.equal((await create(quota, ordinary, `active_${i}`)).status, 201);
    assert.equal((await create(quota, unrelated, 'unrelated-before')).status, 429);
    const approvedOriginal = (await create(author, ordinary, 'approved-original')).data;
    assert.equal((await decision(teacher, approvedOriginal)).data.status, 'approved');
    assert.ok((await releaseGet(currentEdition.editionId)).data.items.some(p => p.id === approvedOriginal.id));
    const stagedOriginal = await handoff('held', revisedCandidate([[figure, figureWords], [definition, definitionWords], [figure, selectedWords]]),
      'third', [approvedOriginal.id]);
    const priorReport = await peer.call('/reports', { method: 'POST', key: 'noncurrent-report', body: {
      passageId: figure, revisionId: originalFigureId, category: 'privacy', reason: 'Review the earlier figure introduction.' } });
    assert.equal(priorReport.status, 201);
    const safeReport = { decision: 'suppress', privateReason: 'Withhold the earlier passage wording.' };
    assert.equal((await teacher.call(`/reports/${priorReport.data.id}/decisions`, { method: 'POST', key: 'prior-suppression', body: safeReport })).status, 200);
    for (let i = 0; i < 2; i++) assert.equal((await create(quota, unrelated, `unrelated_${i}`)).status, 201);
    assert.equal((await create(quota, unrelated, 'unrelated-daily-limit')).status, 429);
    console.log('Quota: withholding freed ten outstanding slots; two unrelated edits succeeded and the daily cap refused a thirteenth.');
    const approvalBlocked = await decision(teacher, awaiting);
    assert.deepEqual([approvalBlocked.status, approvalBlocked.data.code], [409, 'passage_locked']);
    const editBlocked = await create(author, { ...ordinary, words: selectedWords.map(word => word.toLowerCase()) }, 'withheld');
    assert.deepEqual([editBlocked.status, editBlocked.data.code], [409, 'passage_locked']);
    const withheldOwn = (await author.call('/proposals?scope=mine')).data.items.find(p => p.id === restoreId);
    const withheldTeacher = (await teacher.call(`/proposals/${restoreId}`)).data;
    const withheldQueue = (await teacher.call('/proposals?scope=review')).data.items.find(p => p.id === restoreId);
    const restoreReplay = await author.call(`/passages/${figure}/restore`, { method: 'POST', key: 'restore', body: restoreRequest });
    for (const marker of [withheldOwn, withheldTeacher, withheldQueue, restoreReplay.data]) wire('WithheldProposal', marker);
    assert.equal(restoreReplay.status, 201);
    const staleReplay = await decision(teacher, competing);
    assert.deepEqual(Object.keys(staleReplay.data).sort(), ['code', 'message']);
    assert.equal(staleReplay.data.code, 'approval_changed');
    const exportedAgain = await releaseGet(currentEdition.editionId);
    assert.ok(!exportedAgain.data.items.some(p => p.id === approvedOriginal.id));
    const draft = await txn(tx => tx.get('proposals', restoreId), true);
    assert.deepEqual(draft.words, selectedWords);
    assert.equal((await author.call(`/proposals/${returnId}`)).data.feedback, privateFeedback);
    await txn(tx => beginRollout(tx, 'held', 'isolated-operator', time));
    manifest = stagedOriginal.checked;
    assert.equal((await receive(stagedOriginal.receipt, 'held')).data.code, 'approval_changed');
    assert.equal((await history()).status, 503);
    console.log('Moderation: withholding non-current wording hid saved drafts and retries, blocked approval and export, and refused the already staged receipt.');
    const unseen = revisedCandidate([[figure, ['Givens: the mouse is initially positioned at A']]]);
    await assert.rejects(handoff('unreleased-rollback', unseen, 'third', [], 'rollback', checkoutOf('second')),
      error => error[0] === 409 && error[1].code === 'release_unverified');
    assert.equal((await history()).status, 503);
    const rejectedRollback = await handoff('unsafe-rollback', checkedCandidate(), 'third', [], 'rollback', checkoutOf('launch'));
    await txn(tx => beginRollout(tx, 'unsafe-rollback', 'isolated-operator', time));
    manifest = rejectedRollback.checked;
    assert.equal((await receive(rejectedRollback.receipt, 'unsafe-rollback')).data.code, 'release_unverified');
    assert.equal((await history()).status, 503);
    const safeCandidate = revisedCandidate([[figure, figureWords]]);
    await assert.rejects(handoff('unverified-checkout', safeCandidate, 'third', [], 'rollback'),
      error => error[0] === 409 && error[1].code === 'release_unverified',
      'a new checkout cannot roll back to a passage edition verified from another checkout');
    const rollback = await handoff('rollback', safeCandidate, 'third', [], 'rollback', checkoutOf('second'));
    await txn(tx => beginRollout(tx, 'rollback', 'isolated-operator', time));
    manifest = rollback.checked;
    assert.equal((await receive(rollback.receipt, 'rollback')).data.state, 'rolled_back');
    assert.equal((await history()).data.items.length, 4);
    assert.equal((await reader.call('/edition')).data.editionId, safeCandidate.editionId);
    assert.equal((await author.call(`/passages/${figure}/restore-preview?pageId=${pageId}&pageVersionId=${originalVersion}`)).status, 410);
    await handoff('interrupted', safeCandidate, 'rollback');
    await txn(tx => beginRollout(tx, 'interrupted', 'isolated-operator', time));
    const problem = await peer.call('/reports', { method: 'POST', key: 'privacy-report', body: {
      pageId, pageVersionId: releaseBVersion, passageId: figure, category: 'privacy', reason: 'Please review potential private wording.' } });
    assert.equal(problem.status, 201);
    assert.equal((await peer.call('/reports')).status, 403);
    const reports = await teacher.call('/reports');
    wire('ModerationReports', reports.data);
    assert.equal(reports.data.items[0].id, problem.data.id);
    assert.ok(!Object.hasOwn(reports.data.items[0], 'reporter'));
    const moderate = await teacher.call(`/reports/${problem.data.id}/decisions`, { method: 'POST', key: 'suppress',
      body: { decision: 'suppress', privateReason: 'Remove the reported contribution from history.' } });
    assert.equal(moderate.data.status, 'suppressed');
    assert.equal((await history()).status, 503);
    const withdrawal = await handoff('withdrawn', safeCandidate, 'rollback', [], 'withdraw');
    await txn(tx => beginRollout(tx, 'withdrawn', 'isolated-operator', time));
    manifest = withdrawal.checked;
    assert.equal((await receive(withdrawal.receipt, 'withdrawn')).data.state, 'withdrawn');
    const afterWithdraw = (await history()).data.items;
    assert.equal(afterWithdraw.length, 5);
    wire('SuppressedPageVersion', afterWithdraw[0]);
    assert.equal((await reader.call(`/pages/${pageId}/versions/${afterWithdraw[0].id}`)).status, 410);
    const earlier = await reader.call(`/pages/${pageId}/versions/${originalVersion}`);
    wire('PageVersion', earlier.data);
    assert.equal(earlier.data.releaseId, 'launch');
    assert.equal((await reader.call('/edition')).status, 503);
    console.log('Recovery: unreleased passage editions, unverified checkouts and suppressed rollbacks were refused; a verified rollback succeeded; withdrawal replaced another hold over suppressed wording and preserved the earlier link.');
    const hidden = await reader.call(`/passages/${figure}/revisions/${releasedFigureId}`);
    assert.equal(hidden.status, 410);
    wire('SuppressedSummary', hidden.data);
    const pair = await reader.call(`/pages/${pageId}/comparison?from=${originalVersion}&to=${releaseCVersion}`);
    wire('PageComparison', pair.data);
    assert.deepEqual(pair.data.omittedPassageIds, [figure]);
    assert.deepEqual(pair.data.changes.map(p => p.passageId), [definition]);
    assert.equal(pair.data.second.authorAlias, null);
    assert.equal(pair.data.second.reason, 'Some changes withheld.');
    assert.equal((await author.call(`/passages/${figure}/restore-preview?pageId=${pageId}&pageVersionId=${releaseBVersion}`)).status, 503);
    time += KEEP + DAY;
    assert.equal((await author.call('/session')).data.status, 'anonymous');
    const swept = await txn(tx => sweep(tx, time));
    assert.ok(swept.proposals > 0);
    time = now;
    const resumed = await contributor(author, 'author-google');
    assert.equal(resumed.actorKey, authorSession.actorKey);
    const expired = await author.call(`/proposals/${returnId}`);
    wire('ExpiredProposal', expired.data);
    assert.doesNotMatch(JSON.stringify(expired.data), /Mention|words|before/);
    const replay = await create(author, spec(original, definition, ['Vector — size and direction describe it.']), 'definition-return');
    assert.equal(replay.data.status, 'expired');
    assert.equal((await txn(tx => tx.get('proposals', staleId), true)).status, 'expired');
    const oldCookie = author.jar.get('__Host-p2n-session');
    assert.equal((await author.call('/account', { method: 'DELETE' })).status, 204);
    assert.equal((await reader.call('/session', { headers: { cookie: oldCookie } })).data.status, 'anonymous');
    const unlinked = await reader.call(`/pages/${pageId}/comparison?from=${originalVersion}&to=${releaseCVersion}`);
    assert.equal(unlinked.data.changes[0].after.authorAlias, null);
    assert.notEqual((await contributor(author, 'author-google')).actorKey, resumed.actorKey);
    const peerSession = (await peer.call('/session')).data;
    await txn(tx => changeAccount(tx, { adminKey: adminSession.actorKey, targetKey: peerSession.actorKey,
      action: 'suspend', operator: 'isolated-operator', now: time }));
    assert.equal((await peer.call('/session')).data.status, 'anonymous');
    const suspendedLogin = await peer.call('/session/challenge', { method: 'POST' });
    assert.equal((await peer.call('/session/google', { method: 'POST', body: { credential: jwt(suspendedLogin.data.nonce, 'peer-google') } })).status, 403);
    const denied = grpcServer();
    const connections = new Set();
    denied.on('session', conn => { connections.add(conn); conn.once('close', () => connections.delete(conn)); });
    denied.on('stream', stream => {
      stream.respond({ ':status': 200, 'content-type': 'application/grpc', 'grpc-status': '7' }, { endStream: true });
    });
    denied.listen(0, '127.0.0.1');
    await once(denied, 'listening');
    t.after(() => new Promise(resolve => {
      denied.close(resolve);
      for (const conn of connections) conn.destroy();
    }));
    const emulator = process.env.FIRESTORE_EMULATOR_HOST;
    let isolatedOutage;
    try {
      process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${denied.address().port}`;
      isolatedOutage = database(project);
    } finally { process.env.FIRESTORE_EMULATOR_HOST = emulator; }
    const broken = client(await listen(service({ db: isolatedOutage, config }), t));
    try { assert.equal((await broken.call('/edition')).status, 503); }
    finally { await isolatedOutage.terminate(); }
    console.log('Privacy: 410 suppression, neutral page metadata and visible sibling; expired retries omit wording, deletion unlinks and revokes, outage gives 503.');
  });
});

const exportKey = token(), receiptKey = token();
