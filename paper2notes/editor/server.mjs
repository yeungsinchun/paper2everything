import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import { api, bad, database, equal, forbidden, keyed, keyedQueue, limited, missing, rate, schema, sha, store, unauthorized, unavailable } from './core.mjs';
import { challenge, checkLogin, claims, currentAccount, deleteAccount, eligible, getSession, googleVerifier,
  login, logout, writeCsrf, writeScope } from './accounts.mjs';
import { comparePage, comparePassage, edition, pageHistory, pageVersion, restorePreview, revision } from './history.mjs';
import { createProposal, decide, getProposal, listProposals, restore } from './proposals.mjs';
import { decideReport, listReports, report } from './moderation.mjs';
import { exportApproved, failRelease, readLiveManifest, receive } from './release.mjs';

const maxBytes = 32768;
const fixedToken = value => typeof value === 'string' && /^[A-Za-z\d_-]{43}$/.test(value);
const operations = new Map([
  ['getEdition', edition], ['getSession', getSession], ['endSession', logout], ['deleteAccount', deleteAccount],
  ['getGoogleChallenge', challenge], ['startGoogleSession', login], ['listPageHistory', pageHistory],
  ['getPageVersion', pageVersion], ['comparePageVersions', comparePage], ['getPublicRevision', revision],
  ['comparePublicRevisions', comparePassage], ['createProposal', createProposal], ['listProposals', listProposals],
  ['getProposal', getProposal], ['decideProposal', decide], ['previewRestore', restorePreview], ['proposeRestore', restore],
  ['reportHistory', report], ['listModerationReports', listReports], ['moderateReport', decideReport], ['listApprovedEdits', exportApproved],
  ['verifyReleaseReceipt', receive], ['recordReleaseFailure', failRelease],
]);
const routes = [];
for (const [path, methods] of Object.entries(api.paths)) {
  for (const [method, spec] of Object.entries(methods)) {
    if (!spec.operationId) continue;
    const handler = operations.get(spec.operationId);
    if (!handler) throw new Error(`Missing editor operation: ${spec.operationId}`);
    const params = [];
    const pattern = path.replace(/\{(\w+)\}/g, (_, name) => { params.push(name); return '([A-Za-z0-9_-]{1,160})'; });
    const parameters = [...(methods.parameters ?? []), ...(spec.parameters ?? [])];
    const body = spec.requestBody?.content['application/json']?.schema;
    routes.push({ method: method.toUpperCase(), path: new RegExp(`^/api/v1${pattern}$`), id: spec.operationId, handler, params,
      query: parameters.filter(p => p.in === 'query'), parameters: parameters.map(p => ({ ...p, check: schema(p.schema) })),
      body: body && schema(body), session: Boolean(spec.security?.some(s => s.session)),
      release: spec.security?.some(s => s.releaseIdentity) });
  }
}

export function settings(env) {
  if (env.EDITOR_ENABLED !== '1') return null;
  const local = env.EDITOR_MODE === 'local';
  const envOrigin = env.EDITOR_ORIGIN;
  const origin = new URL(envOrigin);
  const manifest = new URL(env.EDITOR_LIVE_MANIFEST_URL);
  if (origin.origin !== envOrigin || origin.protocol !== 'https:' && !local || manifest.username || manifest.password || manifest.hash ||
    (local ? manifest.protocol !== 'http:' || manifest.hostname !== '127.0.0.1' : manifest.origin !== origin.origin) || !env.EDITOR_GOOGLE_CLIENT_ID?.endsWith('.apps.googleusercontent.com') ||
    !/^[a-z][a-z0-9-]{4,29}$/.test(env.EDITOR_PROJECT_ID ?? '') ||
    ![env.EDITOR_HMAC_KEY, env.EDITOR_EXPORT_KEY, env.EDITOR_RECEIPT_KEY, ...(local ? [] : [env.EDITOR_PROXY_KEY])].every(fixedToken) ||
    new Set([env.EDITOR_HMAC_KEY, env.EDITOR_EXPORT_KEY, env.EDITOR_RECEIPT_KEY, ...(local ? [] : [env.EDITOR_PROXY_KEY])]).size !== (local ? 3 : 4) ||
    !['open', 'invited'].includes(env.EDITOR_CONTRIBUTORS ?? 'open') ||
    (local ? !env.EDITOR_PROJECT_ID.startsWith('demo-') || !/^127\.0\.0\.1:\d+$/.test(env.FIRESTORE_EMULATOR_HOST ?? '') : Boolean(env.FIRESTORE_EMULATOR_HOST))) {
    throw new Error('Invalid editor configuration');
  }
  return { origin: origin.origin, clientId: env.EDITOR_GOOGLE_CLIENT_ID, contributors: env.EDITOR_CONTRIBUTORS ?? 'open',
    project: env.EDITOR_PROJECT_ID, databaseId: env.EDITOR_DATABASE_ID, key: env.EDITOR_HMAC_KEY,
    exportKey: sha(env.EDITOR_EXPORT_KEY), receiptKey: sha(env.EDITOR_RECEIPT_KEY),
    proxyKey: local ? null : sha(env.EDITOR_PROXY_KEY), manifest: manifest.href, local };
}

async function bodyOf(req, accepts) {
  if (!accepts) {
    if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0)) throw bad();
    return null;
  }
  if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' ||
      Number(req.headers['content-length'] ?? 0) > maxBytes || req.headers['content-encoding']) throw bad();
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw bad();
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
  catch { throw bad(); }
}
function send(res, [status, payload, cookies]) {
  res.writeHead(status, { 'cache-control': 'private, no-store', 'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin',
    ...(cookies ? { 'set-cookie': cookies } : {}), ...(status === 429 || status === 503 ? { 'retry-after': '60' } : {}) });
  res.end(payload === null ? undefined : JSON.stringify(payload));
}
const constantHash = (header, hash) => fixedToken(header) && equal(sha(header), hash);
export function service({ config, db, now = Date.now, verifyGoogle, fetchManifest = readLiveManifest } = {}) {
  const transact = config && store(db);
  const verify = config && (verifyGoogle ?? googleVerifier(config.clientId));
  let inFlight = 0;
  // Avoid local read-to-write lock upgrades racing on the same counter or browser session.
  // Firestore still enforces correctness across service instances and operator jobs.
  const charge = keyedQueue(), write = keyedQueue();
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 10_000, headersTimeout: 5000 }, async (req, res) => {
    if (!config || inFlight >= 48) { req.resume(); send(res, unavailable()); return; }
    inFlight++;
    // A slow dependency must not tie up the HTTP client. Keep counting work until it actually settles.
    const deadline = setTimeout(() => {
      if (!res.headersSent) { res.shouldKeepAlive = false; req.resume(); send(res, unavailable()); }
    }, 15_000);
    try {
      if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\') || req.url.length > 2048) throw bad();
      const url = new URL(req.url, 'https://editor.invalid');
      const route = routes.find(r => r.method === req.method && r.path.test(url.pathname));
      if (!route) throw missing();
      const groups = route.path.exec(url.pathname).slice(1);
      const params = Object.fromEntries(route.params.map((name, i) => [name, groups[i]]));
      const query = Object.fromEntries(url.searchParams);
      if (Array.from(url.searchParams).length !== Object.keys(query).length ||
        Object.keys(query).some(q => !route.query.some(p => p.name === q))) throw bad();
      for (const p of route.parameters) {
        const value = p.in === 'header' ? req.headers[p.name.toLowerCase()] : p.in === 'path' ? params[p.name] : query[p.name];
        if ((value !== undefined || p.required) && !p.check(value)) throw bad();
      }
      const writes = req.method !== 'GET';
      let network;
      if (route.release) {
        if (req.headers.cookie || req.headers.origin || req.headers['sec-fetch-site']) throw forbidden();
        const header = req.headers.authorization;
        if (!header?.startsWith('Bearer ')) throw unauthorized();
        if (!constantHash(header.slice(7), writes ? config.receiptKey : config.exportKey)) throw forbidden();
      } else {
        if (req.headers.authorization) throw forbidden();
        if (config.proxyKey) {
          if (!constantHash(req.headers['x-p2n-proxy'], config.proxyKey)) throw forbidden();
          network = req.headers['x-p2n-network'];
          if (!isIP(network ?? '')) throw forbidden();
        } else if (config.local) network = req.socket.remoteAddress;
        else throw forbidden();
      }
      const time = now();
      const c = { req, params, query, now: time, network: keyed(config.key, `${Math.floor(time / 86400000)}\0${network ?? 'release'}`),
        config, key: config.key };
      const rateScope = route.release ? 'release-http' : 'browser-http';
      const budget = await charge(`${rateScope}:${c.network}`, () => transact(tx => rate(tx, rateScope, c.network, time, 240)));
      if (!budget) throw limited();
      c.body = await bodyOf(req, route.body);
      if (route.body && !route.body(c.body)) throw bad();
      const run = async () => {
        if (res.headersSent) return unavailable();
        let verified;
        if (route.handler === login) {
          const reject = await charge(`google:${c.network}`, () => transact(tx => checkLogin(tx, { ...c, now: now() })));
          if (reject) return reject;
          try { verified = claims(await verify(c.body.credential), config.clientId, now()); }
          catch (e) { if (e.code || e.response) return unavailable(); }
        }
        if (route.handler === receive) {
          try { c.checkedManifest = await fetchManifest(config.manifest); }
          catch { c.checkedManifest = null; }
        }
        if (res.headersSent) return unavailable();
        return transact(async tx => {
          const call = { ...c, now: now() };
          if (route.handler === login) return login(tx, call, verified);
          if (!route.session) return route.handler(tx, call);
          const auth = await currentAccount(tx, call);
          if (!auth) return unauthorized();
          if (writes && !writeCsrf(call, auth)) return forbidden();
          if (route.handler === restorePreview && !eligible(auth.a, call)) return forbidden();
          return route.handler(tx, call, auth);
        }, !writes);
      };
      const result = writes ? await write(route.release ? 'release' : writeScope(req, c.network), run) : await run();
      if (!res.headersSent) send(res, result);
    } catch (e) {
      if (!req.complete) { res.shouldKeepAlive = false; req.resume(); }
      if (!res.headersSent) send(res, Array.isArray(e) ? e : unavailable());
    } finally {
      inFlight--;
      clearTimeout(deadline);
    }
  });
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const config = settings(process.env);
    const db = config && database(config.project, config.databaseId);
    const server = service({ config, db });
    server.listen(Number(process.env.PORT ?? '8080'), config?.local ? '127.0.0.1' : '0.0.0.0');
  } catch {
    console.error('Editor configuration is invalid; the service did not start.');
    process.exitCode = 1;
  }
}
