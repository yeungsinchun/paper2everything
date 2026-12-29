import { OAuth2Client } from 'google-auth-library';
import { DAY, bad, equal, error, forbidden, id, iso, keyed, limited, ok, rate, sha, unauthorized } from './core.mjs';

const sessionCookie = '__Host-p2n-session';
const challengeCookie = '__Host-p2n-challenge';
const fiveMinutes = 300_000;
const anonymous = { status: 'anonymous' };
export const roles = ['teacher', 'moderator', 'admin'];
const readCookie = (req, name) => {
  const found = (req.headers.cookie ?? '').split(/;\s*/).filter(part => part.startsWith(`${name}=`));
  const value = found.length === 1 ? found[0].slice(name.length + 1) : '';
  return /^[\w-]{32}$/.test(value) ? value : '';
};
export function writeScope(req, network) {
  const token = readCookie(req, sessionCookie) || readCookie(req, challengeCookie);
  return token ? sha(token) : network;
}
const cookie = (name, value, max) => `${name}=${value}; Max-Age=${max}; Path=/; Secure; HttpOnly; SameSite=Lax`;
export function sameOrigin(c) {
  return c.req.headers.origin === c.config.origin && !['cross-site', 'same-site'].includes(c.req.headers['sec-fetch-site']);
}
export function eligible(a, c) { return !a.deleted && !a.suspended && (c.config.contributors === 'open' || a.invited); }
export function assigned(a, pageId) { return a.roles.includes('teacher') && (a.pages.includes('*') || a.pages.includes(pageId)); }

export function googleVerifier(clientId) {
  const google = new OAuth2Client(clientId);
  return async credential => (await google.verifyIdToken({ idToken: credential, audience: clientId })).getPayload();
}
export function claims(payload, clientId, now) {
  if (!payload || !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss) ||
    payload.aud !== clientId || (payload.azp !== undefined && payload.azp !== clientId) ||
    typeof payload.sub !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(payload.sub) ||
    !Number.isSafeInteger(payload.exp) || payload.exp * 1000 <= now || typeof payload.nonce !== 'string') return null;
  return { subject: payload.sub, nonce: payload.nonce };
}
function view(a, session, c) {
  return { status: 'authenticated', actorKey: a.actorKey, publicAlias: a.alias,
    roles: [...(eligible(a, c) ? ['contributor'] : []), ...a.roles], contributorEligible: eligible(a, c),
    csrfToken: session.csrf, expiresAt: iso(session.until) };
}
export async function currentAccount(tx, c) {
  const raw = readCookie(c.req, sessionCookie);
  if (!raw) return null;
  const key = sha(raw);
  const session = await tx.get('sessions', key);
  if (!session || session.until <= c.now) return null;
  const a = await tx.get('accounts', session.account);
  if (!a || a.deleted || a.suspended || a.generation !== session.generation) return null;
  return { a, session, key };
}
export function writeCsrf(c, auth) { return sameOrigin(c) && equal(c.req.headers['x-csrf-token'], auth.session.csrf); }
export async function getSession(tx, c) {
  const auth = await currentAccount(tx, c);
  return ok(auth ? view(auth.a, auth.session, c) : anonymous);
}
export async function challenge(tx, c) {
  if (!sameOrigin(c)) return forbidden();
  if (!await rate(tx, 'challenge', c.network, c.now, 20)) return limited();
  const nonce = id(), csrf = id(), token = id(), key = sha(token), until = c.now + fiveMinutes;
  const old = readCookie(c.req, challengeCookie);
  if (old) tx.remove('challenges', sha(old));
  tx.create('challenges', key, { id: key, nonce: sha(nonce), csrf: sha(csrf), until, expiresAt: new Date(until) });
  return [200, { clientId: c.config.clientId, nonce, csrfToken: csrf, expiresAt: iso(until) },
    [cookie(challengeCookie, token, fiveMinutes / 1000)]];
}
export async function checkLogin(tx, c) {
  if (!sameOrigin(c)) return forbidden();
  const token = readCookie(c.req, challengeCookie), csrf = c.req.headers['x-csrf-token'];
  if (!token || !/^[\w-]{32}$/.test(csrf ?? '')) return forbidden();
  if (!await rate(tx, 'google', c.network, c.now, 20)) return limited();
  const pending = await tx.get('challenges', sha(token));
  return pending?.until > c.now && equal(pending.csrf, sha(csrf)) ? null : forbidden();
}
export async function login(tx, c, verified) {
  if (!verified) return error(401, 'invalid_credential', 'Google sign-in did not verify.');
  const token = readCookie(c.req, challengeCookie), csrf = c.req.headers['x-csrf-token'];
  const pending = token && await tx.get('challenges', sha(token));
  if (!pending || pending.until <= c.now || !equal(pending.csrf, sha(csrf)) || !equal(pending.nonce, sha(verified.nonce))) return forbidden();
  const identity = keyed(c.key, `google\0accounts.google.com\0${verified.subject}`);
  const mapping = await tx.get('identities', identity);
  let a = mapping && await tx.get('accounts', mapping.account);
  if (mapping && (!a || a.deleted || a.suspended)) return forbidden();
  if (!mapping) {
    const account = id();
    a = { id: account, actorKey: id(), alias: `Contributor ${id().slice(0, 12)}`, roles: [], pages: [],
      invited: false, suspended: false, deleted: false, generation: 0, createdAt: c.now };
    tx.create('identities', identity, { account });
    tx.create('accounts', account, a);
    tx.create('identityRefs', account, { identity });
  }
  const old = readCookie(c.req, sessionCookie);
  if (old) tx.remove('sessions', sha(old));
  const raw = id(), key = sha(raw), until = c.now + DAY;
  const session = { id: key, account: a.id, csrf: id(), generation: a.generation, until, expiresAt: new Date(until) };
  tx.remove('challenges', sha(token));
  tx.create('sessions', key, session);
  return [200, view(a, session, c), [cookie(sessionCookie, raw, DAY / 1000), cookie(challengeCookie, '', 0)]];
}
export async function logout(tx, c, auth) {
  tx.remove('sessions', auth.key);
  return [204, null, [cookie(sessionCookie, '', 0), cookie(challengeCookie, '', 0)]];
}
export async function deleteAccount(tx, c, { a, key }) {
  const mapping = await tx.get('identityRefs', a.id);
  if (!mapping) return bad();
  // The tombstone is keyed only by a random internal ID so old publications can unlink attribution.
  tx.remove('identities', mapping.identity);
  tx.remove('identityRefs', a.id);
  tx.create('deletionQueue', a.id, { id: a.id, queuedAt: c.now });
  tx.set('accounts', a.id, { id: a.id, deleted: true, generation: a.generation + 1, deletedAt: c.now });
  tx.remove('sessions', key);
  return [204, null, [cookie(sessionCookie, '', 0), cookie(challengeCookie, '', 0)]];
}
