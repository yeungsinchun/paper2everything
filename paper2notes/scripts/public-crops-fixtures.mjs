import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST_SCHEMA, md5Base64, sha256Hex } from './build/fetch-public-crops.mjs';

export function makeSampleManifest(tmpRoot, entries, overrides = {}) {
  const uniqueMap = new Map();
  const byCategory = {};
  const byFormat = {};
  for (const e of entries) {
    uniqueMap.set(e.sha256, e.size);
    byCategory[e.category] ||= { paths: 0, hashes: new Set(), bytes: 0, formats: {} };
    byCategory[e.category].paths += 1;
    byCategory[e.category].hashes.add(e.sha256);
    byCategory[e.category].bytes += e.size;
    byCategory[e.category].formats[e.format] = (byCategory[e.category].formats[e.format] || 0) + 1;
    byFormat[e.format] ||= { paths: 0, hashes: new Set(), bytes: 0 };
    byFormat[e.format].paths += 1;
    byFormat[e.format].hashes.add(e.sha256);
    byFormat[e.format].bytes += e.size;
  }

  const manifest = {
    schema: MANIFEST_SCHEMA,
    generated_from_revision: "test-fixture",
    gcs: {
      project_id: "paper2notes-site",
      project_number: "152505675251",
      bucket: "p2e-derived-152505675251",
      location: "us-central1",
      key_prefix: "v1/sha256/",
    },
    summary: {
      total_paths: entries.length,
      unique_objects: uniqueMap.size,
      deduplicated_paths: entries.length - uniqueMap.size,
      total_materialized_bytes: entries.reduce((acc, e) => acc + e.size, 0),
      unique_object_bytes: [...uniqueMap.values()].reduce((acc, s) => acc + s, 0),
      by_category: Object.fromEntries(
        Object.entries(byCategory).map(([k, v]) => [
          k,
          { paths: v.paths, unique_objects: v.hashes.size, bytes: v.bytes, formats: v.formats },
        ]),
      ),
      by_format: Object.fromEntries(
        Object.entries(byFormat).map(([k, v]) => [k, { paths: v.paths, unique_objects: v.hashes.size, bytes: v.bytes }]),
      ),
    },
    categories: {
      "dse-mc-crop": { description: "MC crop", consumer: "book-decks", included_in_site_build: true },
      "dse-lq-crop": { description: "LQ crop", consumer: "book-decks", included_in_site_build: true },
      "qb-publisher-crop": { description: "QB crop", consumer: "qb-ui", included_in_site_build: true },
    },
    assets: [...entries].sort((a, b) => a.path.localeCompare(b.path)),
    ...overrides,
  };
  mkdirSync(tmpRoot, { recursive: true });
  const manifestPath = join(tmpRoot, "public-crops.manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  return { manifest, manifestPath };
}

export function entryForBytes(notesPath, category, buf, generation = "1794824000000001") {
  const sha = sha256Hex(buf);
  const md5 = md5Base64(buf);
  const ext = notesPath.split(".").pop();
  return {
    path: `paper2notes/notes/${notesPath}`,
    notes_path: notesPath,
    category,
    format: ext,
    source_identity: { bank: category, role: "question" },
    topics: ["01 Temperature and Heat Transfer"],
    consumers: ["book-decks"],
    size: buf.length,
    sha256: sha,
    md5,
    gcs_key: `v1/sha256/${sha}`,
    gcs_generation: generation,
  };
}
