import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadLayout, renderPage } from '../scripts/build-books.mjs';
import { checkPublishedEdition, loadPassageEdition } from '../scripts/passage-registry.mjs';
import { bad, conflict, fingerprint, sha, valid } from './core.mjs';
import { knownRollback, maxEdits } from './release.mjs';

const layoutDir = new URL('../layout/', import.meta.url);
const pointerStore = new URL('../../paper2db/metadata/pointers/notes.json', import.meta.url);
const baseOf = (pageId, p) => ({ pageId, passageId: p.id, baseVersion: p.version, baseHash: p.baseHash });
const receiptSchema = valid('ReleaseReceipt'), manifestSchema = valid('LiveReleaseManifest');
const manifestForStage = ({ schema, ...receipt }) => receipt;

export function checkedCandidate({ previous, layoutDirectory, verifiedPointers } = {}) {
  const source = layoutDirectory ?? fileURLToPath(layoutDir);
  const layout = loadLayout(source);
  const compiler = loadPassageEdition({ pages: layout.pages, layout: source, pointerStore: verifiedPointers ?? fileURLToPath(pointerStore), previous });
  const routes = new Map(layout.pages.map(p => [p.route, p]));
  checkPublishedEdition(compiler.edition, route => renderPage(routes.get(route), layout));
  return packCandidate(compiler);
}
export function packCandidate(compiler) {
  const { pages, ...edition } = compiler.edition;
  return { ...edition, pages: pages.map(({ passages, ...page }) => ({ ...page, passages: passages.map(snapshot => {
    const base = baseOf(page.id, snapshot);
    return { snapshot, private: compiler.privateSnapshot(base), validator: compiler.privateValidator(base) };
  }) })) };
}
export async function stageCandidate(tx, manifest, candidate, now, editIds = []) {
  if (!manifestSchema(manifest) || !receiptSchema({ ...manifestForStage(manifest), editIds }) ||
    editIds.length > maxEdits || manifest.editionId !== candidate.editionId) throw bad();
  if (!await knownRollback(tx, manifest)) throw conflict('release_unverified');
  const pageIds = candidate.pages.map(p => p.id);
  const projected = candidate.pages.map(({ passages, ...p }) => ({ ...p, passages: passages.map(r => r.snapshot) }));
  const edition = { schema: candidate.schema, editionId: candidate.editionId, pages: projected };
  const editionJson = JSON.stringify(edition);
  if (Buffer.byteLength(editionJson) > 800_000 || new Set(pageIds).size !== pageIds.length || !valid('Edition')(edition) ||
    sha(JSON.stringify({ schema: candidate.schema, pages: projected })) !== candidate.editionId ||
    projected.length + projected.reduce((n, p) => n + p.passages.length, 0) > 440) throw bad();
  const signature = fingerprint([manifest, candidate, [...editIds].sort()]);
  const prior = await tx.get('releaseCandidates', manifest.releaseId);
  if (prior) {
    if (prior.signature !== signature) throw conflict('release_unverified');
    return;
  }
  tx.create('releaseCandidates', manifest.releaseId, { id: manifest.releaseId, manifest, pageIds, editionJson, editIds: [...editIds].sort(), signature, createdAt: now });
  for (const p of candidate.pages) tx.create('candidatePages', fingerprint([manifest.releaseId, p.id]), p);
}
export function readStageManifest(path) { return JSON.parse(readFileSync(path, 'utf8')); }
