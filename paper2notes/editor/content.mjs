import { checkBlocks, loadFingerprints } from '../scripts/checks/leak-check.mjs';
import { replaceWords } from '../scripts/editable-source.mjs';
import { error, valid } from './core.mjs';

const personal = /(?:[\p{L}\p{N}_.+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}|\b(?:https?:\/\/|www\.)|(?:\+?\d[ .()-]*){8,}|(.)\1{11})/iu;
const hidden = /[\p{Cc}\p{Cs}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069<>\\$]/u;
const publicText = text => Boolean(text.trim()) && !hidden.test(text) && !personal.test(text.normalize('NFKC'));
let fingerprints;
export function safePublic(...texts) {
  if (!texts.every(publicText)) return false;
  fingerprints ??= loadFingerprints();
  return !checkBlocks([[...texts].join(' ')], fingerprints).length;
}
export function validWords(revision, words) {
  if (!valid('Words')(words) || !safePublic(...words)) return false;
  const field = revision.validator;
  try { replaceWords(field.parts.map(part => part.raw).join(''), field, words); }
  catch (e) { if (e.message === 'invalid_words') return false; throw e; }
  return true;
}
export const invalidWords = () => error(400, 'invalid_words', 'Use plain lesson wording without personal details or copied questions.');
export function withWords(snapshot, words) {
  let i = 0;
  return { ...snapshot, parts: snapshot.parts.map(part => part.kind === 'text' ? { kind: 'text', text: words[i++] } : part) };
}
export function matches(revision, base) {
  return revision && revision.pageId === base.pageId && revision.passageId === base.passageId &&
    revision.snapshot.version === base.baseVersion && revision.snapshot.baseHash === base.baseHash;
}
export function compatible(current, historical) {
  return current && historical && current.passageId === historical.passageId &&
    current.private.lockedStructure === historical.private.lockedStructure;
}
