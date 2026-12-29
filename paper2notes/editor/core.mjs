import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { Firestore } from '@google-cloud/firestore';

export const api = JSON.parse(readFileSync(new URL('../../docs/notes-editing-v1.openapi.json', import.meta.url)));
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
const schemaId = 'urn:paper2notes:editor:wire';
ajv.addSchema({ $id: schemaId, components: api.components });
const refs = new Map();
export function schema(shape) {
  if (!shape.$ref) return ajv.compile(shape);
  if (!refs.has(shape.$ref)) refs.set(shape.$ref, ajv.compile({ $ref: schemaId + shape.$ref }));
  return refs.get(shape.$ref);
}
export const valid = name => schema({ $ref: `#/components/schemas/${name}` });
export const id = () => randomBytes(24).toString('base64url');
export const sha = value => createHash('sha256').update(value).digest('hex');
export const keyed = (key, value) => createHmac('sha256', key).update(value).digest('base64url');
export const iso = time => new Date(time).toISOString();
export const DAY = 86400000;
export const KEEP = 30 * DAY;
export const PAGE = 20;
export const equal = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
export const fingerprint = value => sha(canonical(value));
export function error(status, code, message) { return [status, { code, message }]; }
export const bad = () => error(400, 'invalid_request', 'Check the request and try again.');
export const forbidden = () => error(403, 'forbidden', 'This action is not available to this account.');
export const unauthorized = () => error(401, 'unauthenticated', 'Sign in to continue.');
export const missing = () => error(404, 'not_found', 'This record is not available.');
export const unavailable = () => error(503, 'temporarily_unavailable', 'Editing or history is temporarily unavailable.');
export const conflict = (code, details) => [409, { code, message: 'Review the current version before continuing.', ...(details ? { conflict: details } : {}) }];
export const limited = () => error(429, 'rate_limited', 'Too many requests. Try again later.');
export const ok = value => [200, value];

export function database(projectId, databaseId) {
  return new Firestore({ projectId, ...(databaseId ? { databaseId } : {}), maxIdleChannels: 1 });
}
export function store(db) {
  return (work, readOnly = false) => db.runTransaction(async transaction => {
    const writes = [];
    const col = name => db.collection(name);
    const doc = (name, key) => col(name).doc(key);
    const tx = {
      async get(name, key) { return (await transaction.get(doc(name, key))).data() ?? null; },
      async getMany(name, keys) {
        const refs = [...new Set(keys)].map(key => doc(name, key));
        if (!refs.length) return new Map();
        const result = await transaction.getAll(...refs);
        return new Map(result.filter(row => row.exists).map(row => [row.id, row.data()]));
      },
      async list(name, { where = [], sort = [], start, limit = PAGE + 1 } = {}) {
        let query = col(name);
        for (const args of where) query = query.where(...args);
        for (const args of sort) query = query.orderBy(...args);
        if (start) query = query.startAfter(...start);
        const result = await transaction.get(query.limit(limit));
        return result.docs.map(row => row.data());
      },
      set(name, key, value) { writes.push(() => transaction.set(doc(name, key), value)); },
      create(name, key, value) { writes.push(() => transaction.create(doc(name, key), value)); },
      remove(name, key) { writes.push(() => transaction.delete(doc(name, key))); },
    };
    const result = await work(tx);
    for (const write of writes) write();
    return result;
  }, readOnly ? { readOnly: true } : { maxAttempts: 5 });
}

export function keyedQueue() {
  const tails = new Map();
  return async (key, run) => {
    const earlier = tails.get(key);
    const work = (earlier ?? Promise.resolve()).then(run);
    const tail = work.then(() => {}, () => {});
    tails.set(key, tail);
    try { return await work; }
    finally { if (tails.get(key) === tail) tails.delete(key); }
  };
}

export async function retry(tx, context, operation, principal, payload, run, replay) {
  const key = context.req.headers['idempotency-key'];
  if (!valid('Id')(key)) return bad();
  const recordId = fingerprint([operation, principal, key]);
  const signature = keyed(context.key, canonical(payload));
  const record = await tx.get('retries', recordId);
  if (record) return equal(record.signature, signature) ? replay(record.ref, record.status, record.meta) : conflict('retry_key_reused');
  const result = await run();
  if (result.ref) tx.create('retries', recordId, { id: recordId, signature, ref: result.ref, status: result.response[0], meta: result.meta ?? null,
    expiresAt: new Date(context.now + KEEP) });
  return result.response;
}

export async function rate(tx, scope, subject, now, max, period = 60_000) {
  const bucket = Math.floor(now / period);
  const key = fingerprint([scope, subject, bucket]);
  const seen = await tx.get('limits', key);
  if ((seen?.count ?? 0) >= max) return false;
  tx.set('limits', key, { id: key, count: (seen?.count ?? 0) + 1, expiresAt: new Date((bucket + 2) * period) });
  return true;
}

export function cursorFor(context, scope, anchor) {
  const data = Buffer.from(JSON.stringify(anchor)).toString('base64url');
  return `${data}.${keyed(context.key, canonical([scope, data]))}`;
}
export function readCursor(context, scope) {
  const raw = context.query.cursor;
  if (!raw) return undefined;
  const [data, signature, extra] = raw.split('.');
  if (extra !== undefined || !equal(signature, keyed(context.key, canonical([scope, data])))) throw bad();
  return JSON.parse(Buffer.from(data, 'base64url').toString());
}
export const order = [['createdAt', 'desc'], ['id', 'desc']];
export function pageResult(context, scope, rows, items) {
  const last = rows[PAGE - 1];
  return { items, nextCursor: rows.length > PAGE ? cursorFor(context, scope, [last.createdAt, last.id]) : null };
}
