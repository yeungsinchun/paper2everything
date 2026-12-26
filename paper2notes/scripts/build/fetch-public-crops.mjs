#!/usr/bin/env node
/**
 * Hash-verified GCS public crop fetcher and manifest validator.
 *
 * Even offline, elective checks require both the Paper 2 classifications in
 * paper2db/metadata/p2/ and the publisher selection in paper2notes/practice/electives.json.
 * Modes:
 *   - validates manifest determinism, schema, and consumer coverage (--check-manifest)
 *   - verifies materialized files on disk match exact size + SHA-256 (--verify-only)
 *   - fetches missing/mismatched objects by pinned GCS generation or from --source-dir,
 *     verifies size, SHA-256 and any recorded MD5, and materializes them
 *     atomically to paper2notes/notes/{dse,qb/crops,practice/electives/crops}/...
 *
 * Usage:
 *   node paper2notes/scripts/build/fetch-public-crops.mjs [options]
 *
 * Options:
 *   --manifest <path>       Manifest JSON path (default: paper2notes/assets/public-crops.manifest.json)
 *   --repo-root <path>      Monorepo root (default), paper2notes/ or Docker /site
 *   --notes-dir <path>      Override notes directory (default: paper2notes/notes or notes under the supplied root)
 *   --check-manifest        Validate manifest structure, arithmetic, and catalog coverage
 *   --verify-only           Verify every manifest asset exists on disk with exact SHA-256 (offline)
 *   --source-dir <path>     Hydrate from a local content-addressed directory (<dir>/<gcs_key>)
 *   --cache-dir <path>      Local content-addressed cache directory (or env P2E_CROP_CACHE_DIR)
 *   --api-base <url>        Override GCS JSON API base (default: https://storage.googleapis.com/storage/v1/b)
 *   --concurrency <n>       Parallel downloads (default: 12)
 *   --retries <n>           Max attempts per object on transient errors (default: 4)
 *   --quiet                 Suppress per-phase progress lines
 */

import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { paper2Delivery, paper2ImageUrl, publisherDelivery } from './paper2-delivery.mjs';
export { paper2Delivery, publisherDelivery };

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = resolve(__dirname, "../../..");
export const DEFAULT_MANIFEST_REL = join("paper2notes", "assets", "public-crops.manifest.json");
export const DEFAULT_API_BASE = "https://storage.googleapis.com/storage/v1/b";
export const MANIFEST_SCHEMA = "paper2notes.public-crops-manifest.v1";

const ALLOWED_PREFIXES = ["paper2notes/notes/dse/", "paper2notes/notes/qb/crops/"];
const FORBIDDEN_SEGMENTS = new Set(["..", ".", "_local", "_source"]);
const SHA256_RE = /^[0-9a-f]{64}$/;
const BASE64_MD5_RE = /^[A-Za-z0-9+/]{22}==$/;
const CONTENT_TYPE_BY_FORMAT = { png: "image/png", webp: "image/webp", pdf: "application/pdf" };
const TOKEN_TTL_MS = 35 * 60 * 1000;

export function resolveManifestPath(repoRoot = DEFAULT_REPO_ROOT, override = null) {
  if (override) return resolve(override);
  const mono = join(repoRoot, DEFAULT_MANIFEST_REL);
  if (existsSync(mono)) return mono;
  // Standalone paper2notes root (e.g. Docker /site or paper2notes/ passed directly)
  const standalone = join(repoRoot, "assets", "public-crops.manifest.json");
  if (existsSync(standalone)) return standalone;
  return mono;
}

export function resolvePaper2MetadataDir(repoRoot) {
  const root = resolve(repoRoot);
  const base = basename(root) === "paper2notes" && !existsSync(join(root, "paper2db")) ? dirname(root) : root;
  return join(base, "paper2db", "metadata", "p2");
}

export function loadManifest(manifestPath = resolveManifestPath()) {
  const raw = readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(raw);
  return { manifest, path: manifestPath };
}

function isSafeRelativeAssetPath(p, notesPath) {
  if (typeof p !== "string" || typeof notesPath !== "string") return false;
  if (!ALLOWED_PREFIXES.some((prefix) => p.startsWith(prefix))) return false;
  if (p !== `paper2notes/notes/${notesPath}`) return false;
  if (p.includes("\\") || p.includes("\0") || p.startsWith("/")) return false;
  if (p.endsWith("/availability.json") || p === "paper2notes/notes/dse/availability.json") return false;
  const segments = p.split("/");
  if (segments.some((s) => !s || FORBIDDEN_SEGMENTS.has(s))) return false;
  return true;
}

export function safeDestinationPath(notesDir, notesPath) {
  const base = resolve(notesDir);
  const dest = resolve(base, ...notesPath.split("/"));
  if (!dest.startsWith(base + sep)) {
    throw new Error(`Refusing path escaping notesDir: ${notesPath}`);
  }
  return dest;
}

export function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function md5Base64(buffer) {
  return createHash("md5").update(buffer).digest("base64");
}

function fileMatchesAsset(filePath, asset) {
  if (!existsSync(filePath)) return { ok: false, reason: "missing" };
  const st = statSync(filePath);
  if (!st.isFile()) return { ok: false, reason: "not-a-file" };
  if (st.size !== asset.size) {
    return { ok: false, reason: `size mismatch (expected ${asset.size}, got ${st.size})` };
  }
  const buf = readFileSync(filePath);
  const actualSha = sha256Hex(buf);
  if (actualSha !== asset.sha256) {
    return { ok: false, reason: `sha256 mismatch (expected ${asset.sha256}, got ${actualSha})` };
  }
  if (asset.md5) {
    const actualMd5 = md5Base64(buf);
    if (actualMd5 !== asset.md5) {
      return { ok: false, reason: `md5 mismatch (expected ${asset.md5}, got ${actualMd5})` };
    }
  }
  return { ok: true };
}

function writeFileAtomic(dest, buffer) {
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp.${process.pid}.${randomBytes(6).toString("hex")}`;
  try {
    writeFileSync(tmp, buffer);
    renameSync(tmp, dest);
  } catch (err) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }
}

/**
 * Includes Paper 2 and publisher file paths, not URL query strings.
 * An invalid manifest throws; only an absent manifest returns null.
 */
export function manifestPathSet(repoRoot = DEFAULT_REPO_ROOT) {
  const manifestPath = resolveManifestPath(repoRoot);
  if (!existsSync(manifestPath)) return null;
  const { delivery, errors } = validateManifest({ repoRoot, manifestPath });
  if (errors.length) throw new Error(errors.join('; '));
  const set = new Set();
  for (const a of delivery) {
    set.add(a.path);
  }
  return set;
}

/**
 * Returns a Map<"{mc|lq}/{section}", string[]> of published DSE files from the manifest,
 * matching the shape dse-availability.mjs builds from disk.
 */
export function manifestDsePublishedMap(repoRoot = DEFAULT_REPO_ROOT) {
  const manifestPath = resolveManifestPath(repoRoot);
  if (!existsSync(manifestPath)) return null;
  const { manifest } = loadManifest(manifestPath);
  const map = new Map();
  for (const a of manifest.assets || []) {
    const m = typeof a.notes_path === "string" ? a.notes_path.match(/^dse\/(mc|lq)\/([^/]+)\/([^/]+)$/) : null;
    if (!m) continue;
    const key = `${m[1]}/${m[2]}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(m[3]);
  }
  for (const files of map.values()) files.sort();
  return map;
}

/**
 * Validate manifest schema, determinism, arithmetic, safety boundaries,
 * Paper 2 elective metadata alignment, and /qb/ catalog coverage.
 */
export function validateManifest({ repoRoot = DEFAULT_REPO_ROOT, manifestPath = null, notesDir = null } = {}) {
  const resolvedManifest = resolveManifestPath(repoRoot, manifestPath);
  const errors = [];
  if (!existsSync(resolvedManifest)) {
    return { ok: false, errors: [`Manifest missing: ${resolvedManifest}`], manifest: null };
  }

  let manifest;
  try {
    ({ manifest } = loadManifest(resolvedManifest));
  } catch (err) {
    return { ok: false, errors: [`Manifest JSON invalid: ${err.message}`], manifest: null };
  }

  if (manifest.schema !== MANIFEST_SCHEMA) {
    errors.push(`Unexpected schema: ${JSON.stringify(manifest.schema)} (expected ${MANIFEST_SCHEMA})`);
  }

  const gcs = manifest.gcs || {};
  if (!gcs.bucket || !gcs.project_id || !gcs.key_prefix) {
    errors.push("Manifest gcs block must specify project_id, bucket, and key_prefix");
  }
  const keyPrefix = gcs.key_prefix || "v1/sha256/";

  const categories = manifest.categories || {};
  const assets = Array.isArray(manifest.assets) ? manifest.assets : null;
  if (!assets || assets.length === 0) {
    errors.push("Manifest assets[] must be a non-empty array");
    return { ok: false, errors, manifest };
  }

  const seenPaths = new Set();
  const objects = new Map();
  const catCounts = {};
  const fmtCounts = {};
  let prevPath = "";

  for (let i = 0; i < assets.length; i += 1) {
    const a = assets[i];
    if (!isSafeRelativeAssetPath(a.path, a.notes_path)) {
      errors.push(`assets[${i}] has invalid or forbidden path: ${JSON.stringify(a.path)}`);
      continue;
    }
    if (seenPaths.has(a.path)) {
      errors.push(`Duplicate asset path in manifest: ${a.path}`);
    }
    seenPaths.add(a.path);
    if (prevPath && a.path < prevPath) {
      errors.push(`Manifest assets[] is not deterministically sorted at ${a.path} (after ${prevPath})`);
    }
    prevPath = a.path;

    if (!Object.hasOwn(categories, a.category)) {
      errors.push(`assets[${i}] (${a.path}) uses undeclared category ${JSON.stringify(a.category)}`);
    }
    if (!SHA256_RE.test(String(a.sha256 || ""))) {
      errors.push(`assets[${i}] (${a.path}) has invalid sha256: ${JSON.stringify(a.sha256)}`);
    }
    if (!Number.isInteger(a.size) || a.size <= 0) {
      errors.push(`assets[${i}] (${a.path}) has invalid size: ${JSON.stringify(a.size)}`);
    }
    const wantKey = `${keyPrefix}${a.sha256}`;
    if (a.gcs_key !== wantKey) {
      errors.push(`assets[${i}] (${a.path}) gcs_key ${JSON.stringify(a.gcs_key)} !== ${wantKey}`);
    }
    if (typeof a.gcs_generation !== 'string' || !/^[1-9]\d*$/.test(a.gcs_generation)) {
      errors.push(`assets[${i}] (${a.path}) has invalid gcs_generation: ${JSON.stringify(a.gcs_generation)}`);
    }
    if (!a.source_identity || typeof a.source_identity !== "object") {
      errors.push(`assets[${i}] (${a.path}) is missing source_identity`);
    }
    if (!Array.isArray(a.topics) || a.topics.length === 0) {
      errors.push(`assets[${i}] (${a.path}) must declare topic classification metadata`);
    }
    if (!Array.isArray(a.consumers) || a.consumers.length === 0) {
      errors.push(`assets[${i}] (${a.path}) must declare at least one consumer`);
    }

    const prior = objects.get(a.sha256);
    if (prior && (prior.size !== a.size || prior.gcs_generation !== a.gcs_generation || prior.md5 !== a.md5)) {
      errors.push(`Conflicting object metadata for sha256 ${a.sha256}`);
    }
    objects.set(a.sha256, a);

    const cs = (catCounts[a.category] ||= { paths: 0, hashes: new Set(), bytes: 0, formats: {} });
    cs.paths += 1;
    cs.hashes.add(a.sha256);
    cs.bytes += a.size;
    cs.formats[a.format] = (cs.formats[a.format] || 0) + 1;

    const fsStat = (fmtCounts[a.format] ||= { paths: 0, hashes: new Set(), bytes: 0 });
    fsStat.paths += 1;
    fsStat.hashes.add(a.sha256);
    fsStat.bytes += a.size;
  }

  // Verify summary counts match computed asset totals
  const summary = manifest.summary || {};
  const totalBytes = assets.reduce((acc, a) => acc + a.size, 0);
  const uniqueBytes = [...objects.values()].reduce((acc, a) => acc + a.size, 0);
  if (summary.total_paths !== assets.length) {
    errors.push(`summary.total_paths (${summary.total_paths}) !== assets.length (${assets.length})`);
  }
  if (summary.unique_objects !== objects.size) {
    errors.push(`summary.unique_objects (${summary.unique_objects}) !== ${objects.size}`);
  }
  if (summary.total_materialized_bytes !== totalBytes) {
    errors.push(`summary.total_materialized_bytes (${summary.total_materialized_bytes}) !== ${totalBytes}`);
  }
  if (summary.unique_object_bytes !== uniqueBytes) {
    errors.push(`summary.unique_object_bytes (${summary.unique_object_bytes}) !== ${uniqueBytes}`);
  }
  for (const field of ["by_category", "by_format"]) {
    const group = field === "by_category" ? catCounts : fmtCounts;
    const declared = summary[field] || {};
    for (const [key, stat] of Object.entries(group)) {
      const rec = declared[key];
      if (!rec) {
        errors.push(`summary.${field} missing ${key}`);
        continue;
      }
      if (rec.paths !== stat.paths || rec.unique_objects !== stat.hashes.size || rec.bytes !== stat.bytes) {
        errors.push(`summary.${field}.${key} does not match assets[] totals`);
      }
      if (field === "by_category") {
        const declaredFormats = rec.formats;
        if (!declaredFormats || typeof declaredFormats !== "object" || Array.isArray(declaredFormats)) {
          errors.push(`summary.by_category.${key}.formats missing or invalid`);
        } else {
          for (const [fmt, count] of Object.entries(stat.formats)) {
            if (declaredFormats[fmt] !== count) {
              errors.push(`summary.by_category.${key}.formats.${fmt} (${declaredFormats[fmt]}) !== ${count}`);
            }
          }
          for (const fmt of Object.keys(declaredFormats)) {
            if (!Object.hasOwn(stat.formats, fmt)) {
              errors.push(`summary.by_category.${key}.formats declares ${fmt} but category has none`);
            }
          }
        }
      }
    }
    for (const key of Object.keys(declared)) {
      if (!group[key]) errors.push(`summary.${field} declares ${key} but assets[] has none`);
    }
  }
  const deduplicatedPaths = assets.length - objects.size;
  if (summary.deduplicated_paths !== deduplicatedPaths) {
    errors.push(`summary.deduplicated_paths (${summary.deduplicated_paths}) !== assets.length - unique_objects (${deduplicatedPaths})`);
  }

  const pe = manifest.planned_electives;
  const metadataDir = resolvePaper2MetadataDir(repoRoot);
  const p2IndexPath = join(metadataDir, 'index.json');
  const site = existsSync(join(repoRoot, 'paper2notes/notes')) ? join(repoRoot, 'paper2notes') : repoRoot;
  const effectiveNotesDir = notesDir ? resolve(notesDir) : join(site, 'notes');
  const qbDataDir = join(effectiveNotesDir, "qb", "data");
  const catalogPath = join(qbDataDir, 'electives.json');
  const hasPaper2 = existsSync(catalogPath) || existsSync(p2IndexPath) || pe?.status === 'approved-question-context-only';
  const selection = join(site, 'practice/electives.json');
  let publisherAssets = [];
  if (hasPaper2 || manifest.elective_publisher || existsSync(selection)) {
    try {
      const { items } = JSON.parse(readFileSync(selection, 'utf8'));
      publisherAssets = publisherDelivery(manifest, items);
    } catch (err) { errors.push(err.message); }
  }

  // Verify /qb/ catalog JSON crop references are 100% covered by the manifest
  if (existsSync(qbDataDir)) {
    for (const name of readdirSync(qbDataDir).sort()) {
      if (!name.endsWith(".json") || name === "electives.json") continue;
      const refs = new Set();
      try {
        JSON.parse(readFileSync(join(qbDataDir, name), "utf8"), (_, value) => {
          if (typeof value === 'string' && /crops\/[A-Za-z0-9_./-]+\.(?:webp|png)/.test(value)) refs.add(value);
          return value;
        });
      } catch (err) { errors.push(`notes/qb/data/${name}: ${err.message}`); }
      for (const ref of refs) {
        const expected = `paper2notes/notes/qb/${ref}`;
        if (!seenPaths.has(expected)) {
          errors.push(`notes/qb/data/${name} references ${ref} which is missing from manifest`);
        }
      }
    }
  }

  // An approved inventory must never fall back to assets[] if its classification index is missing.
  let electiveAssets = [];
  if (hasPaper2) {
    try {
      electiveAssets = paper2Delivery(manifest, metadataDir).assets;
      const published = new Set(electiveAssets.map(paper2ImageUrl));
      if (assets.some(a => a.notes_path?.startsWith('dse/p2/'))) errors.push('Paper 2 paths must come only from verified parts');
      if (existsSync(catalogPath)) {
        const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
        const publisherPaths = new Map(publisherAssets.map(a => [`${a.id}:${a.role}`, a.notes_path]));
        for (const q of catalog.qb) {
          for (const [role, path] of [['stem', q.stem], ['answer', q.answer]]) {
            if (path === undefined && role !== 'stem') continue;
            const key = `${q.id}:${role}`;
            if (!publisherPaths.has(key) || publisherPaths.get(key) !== path) errors.push(`Unexpected publisher image for ${key}`);
            publisherPaths.delete(key);
          }
        }
        if (publisherPaths.size) errors.push('Publisher catalog is missing approved WebPs');
        const paths = new Set(catalog.dse.flatMap(q => q.crops.map(c => c.path)));
        if (paths.size !== published.size || [...paths].some(p => !published.has(p))) {
          errors.push('Paper 2 catalog does not cover exactly the approved question and context parts');
        }
      }
    } catch (err) { errors.push(err.message); }
  }
  let plannedStoredObjects = 0;
  let plannedStoredBytes = 0;
  if (pe) {
    const electiveCounts = new Map(
      (pe.electives || []).map((e) => [e.elective, { present: 0, missing: 0 }]),
    );
    const storedHashes = new Set();
    if (!Array.isArray(pe.items)) {
      errors.push("planned_electives.items must be an array");
    } else {
      for (let i = 0; i < pe.items.length; i += 1) {
        const it = pe.items[i];
        if (it.role !== "question" && it.role !== "context") {
          errors.push(`planned_electives.items[${i}] (${it.source_id}) has non-authorized role ${JSON.stringify(it.role)}`);
        }
        if (!SHA256_RE.test(String(it.image_rgb_sha256 || ""))) {
          errors.push(`planned_electives.items[${i}] (${it.source_id}) missing valid decoded image_rgb_sha256`);
        }
        if (!Number.isInteger(it.part) || it.part < 1) {
          errors.push(`planned_electives.items[${i}] (${it.source_id}) missing valid 1-based part order`);
        }
        const counts = electiveCounts.get(it.elective);
        if (!counts) {
          errors.push(`planned_electives.items[${i}] (${it.source_id}) uses undeclared elective ${JSON.stringify(it.elective)}`);
        }
        if (it.delivery_status === "stored-verified-in-gcs") {
          plannedStoredObjects += 1;
          if (counts) counts.present += 1;
          if (!SHA256_RE.test(String(it.encoded_sha256 || ""))) {
            errors.push(`planned_electives.items[${i}] (${it.source_id}) has invalid encoded_sha256: ${JSON.stringify(it.encoded_sha256)}`);
          }
          if (it.gcs_key !== `${keyPrefix}${it.encoded_sha256}`) {
            errors.push(`planned_electives.items[${i}] (${it.source_id}) gcs_key ${JSON.stringify(it.gcs_key)} !== ${keyPrefix}${it.encoded_sha256}`);
          }
          if (!BASE64_MD5_RE.test(String(it.md5 || ""))) {
            errors.push(`planned_electives.items[${i}] (${it.source_id}) has invalid md5: ${JSON.stringify(it.md5)}`);
          }
          if (!Number.isInteger(it.size) || it.size <= 0) {
            errors.push(`planned_electives.items[${i}] (${it.source_id}) has invalid size: ${JSON.stringify(it.size)}`);
          }
          if (CONTENT_TYPE_BY_FORMAT[it.format] !== it.content_type) {
            errors.push(
              `planned_electives.items[${i}] (${it.source_id}) content_type ${JSON.stringify(it.content_type)} does not match format ${JSON.stringify(it.format)}`,
            );
          }
          if (!/^\d+$/.test(String(it.gcs_generation || ""))) {
            errors.push(`planned_electives.items[${i}] (${it.source_id}) has invalid gcs_generation: ${JSON.stringify(it.gcs_generation)}`);
          }
          if (storedHashes.has(it.encoded_sha256)) {
            errors.push(`planned_electives.items[${i}] (${it.source_id}) reuses encoded object ${it.encoded_sha256}`);
          }
          storedHashes.add(it.encoded_sha256);
          plannedStoredBytes += it.size;
        } else if (it.delivery_status === "pending-upload") {
          if (counts) counts.missing += 1;
          if (it.encoded_sha256 !== null || it.gcs_key !== null || it.content_type !== null) {
            errors.push(`planned_electives.items[${i}] (${it.source_id}) is pending-upload but claims an encoded GCS object`);
          }
        } else {
          errors.push(
            `planned_electives.items[${i}] (${it.source_id}) has unknown delivery_status ${JSON.stringify(it.delivery_status)}`,
          );
        }
      }
    }
    if (pe.totals?.present_in_gcs_derived_bucket !== plannedStoredObjects) {
      errors.push(
        `planned_electives.totals.present_in_gcs_derived_bucket (${pe.totals?.present_in_gcs_derived_bucket}) !== ${plannedStoredObjects} stored items`,
      );
    }
    if (pe.totals?.missing_from_gcs_derived_bucket !== (pe.items?.length || 0) - plannedStoredObjects) {
      errors.push(
        `planned_electives.totals.missing_from_gcs_derived_bucket (${pe.totals?.missing_from_gcs_derived_bucket}) !== ${(pe.items?.length || 0) - plannedStoredObjects} pending items`,
      );
    }
    if (pe.totals?.unique_encoded_objects !== undefined && pe.totals.unique_encoded_objects !== storedHashes.size) {
      errors.push(`planned_electives.totals.unique_encoded_objects (${pe.totals.unique_encoded_objects}) !== ${storedHashes.size}`);
    }
    if (pe.totals?.stored_verified_bytes !== undefined && pe.totals.stored_verified_bytes !== plannedStoredBytes) {
      errors.push(`planned_electives.totals.stored_verified_bytes (${pe.totals.stored_verified_bytes}) !== ${plannedStoredBytes}`);
    }
    for (const [elective, counts] of electiveCounts) {
      const rec = (pe.electives || []).find((e) => e.elective === elective);
      if (rec.present_in_gcs_derived_bucket !== counts.present) {
        errors.push(`planned_electives ${elective} present_in_gcs_derived_bucket (${rec.present_in_gcs_derived_bucket}) !== ${counts.present}`);
      }
      if (rec.missing_from_gcs_derived_bucket !== counts.missing) {
        errors.push(`planned_electives ${elective} missing_from_gcs_derived_bucket (${rec.missing_from_gcs_derived_bucket}) !== ${counts.missing}`);
      }
      if (counts.present + counts.missing !== rec.authorized_question_context_parts) {
        errors.push(
          `planned_electives ${elective} present+pending (${counts.present + counts.missing}) !== authorized parts (${rec.authorized_question_context_parts})`,
        );
      }
    }
  }

  // Storage coverage must account for every derived-bucket object exactly once:
  // published objects (including approved Paper 2 parts), private staging and unpublished parts.
  const coverage = manifest.storage_coverage;
  if (coverage) {
    const publicUnique = new Set([...objects.keys(), ...electiveAssets.map(a => a.sha256), ...publisherAssets.map(a => a.sha256)]).size;
    const superseded = ['superseded_paper2', 'superseded_elective_publisher']
      .reduce((sum, key) => sum + (manifest.excluded_inventory?.[key]?.unique_objects ?? 0), 0);
    const storageOnly = plannedStoredObjects - electiveAssets.length + superseded;
    const stagingOnly = manifest.excluded_inventory?.unpublished_qb_staging?.staging_only_unique_hashes;
    if (coverage.public_website_build_unique_objects !== publicUnique) {
      errors.push(`storage_coverage.public_website_build_unique_objects (${coverage.public_website_build_unique_objects}) !== ${publicUnique}`);
    }
    if (Number.isInteger(stagingOnly)) {
      const accounted =
        (coverage.public_website_build_unique_objects || 0) + stagingOnly + storageOnly;
      if (coverage.derived_bucket_total_objects !== accounted) {
        errors.push(
          `storage_coverage.derived_bucket_total_objects (${coverage.derived_bucket_total_objects}) !== public (${coverage.public_website_build_unique_objects}) + staging-only (${stagingOnly}) + unpublished or superseded electives (${storageOnly}) = ${accounted}`,
        );
      }
      if (coverage.non_published_storage_only_unique_objects !== stagingOnly + storageOnly) {
        errors.push(
          `storage_coverage.non_published_storage_only_unique_objects (${coverage.non_published_storage_only_unique_objects}) !== staging-only (${stagingOnly}) + unpublished electives (${storageOnly})`,
        );
      }
    }
  }

  if (existsSync(p2IndexPath) && pe) {
    const p2 = JSON.parse(readFileSync(p2IndexPath, "utf8"));
    const expectedAuthorized = (p2.totals?.question_crop_parts || 0) + (p2.totals?.context_crops || 0);
    const expectedSchemes = p2.totals?.scheme_crops || 0;
    if (pe.totals?.authorized_question_context_parts !== expectedAuthorized) {
      errors.push(
        `planned_electives.totals.authorized_question_context_parts (${pe.totals?.authorized_question_context_parts}) !== expected ${expectedAuthorized} (question_crop_parts + context_crops)`,
      );
    }
    if (pe.totals?.excluded_marking_scheme_crops !== expectedSchemes) {
      errors.push(
        `planned_electives.totals.excluded_marking_scheme_crops (${pe.totals?.excluded_marking_scheme_crops}) !== expected ${expectedSchemes}`,
      );
    }
    if (pe.totals?.questions !== p2.totals?.questions) {
      errors.push(
        `planned_electives.totals.questions (${pe.totals?.questions}) !== paper2db/metadata/p2/index.json (${p2.totals?.questions})`,
      );
    }
    if (!Array.isArray(pe.items) || pe.items.length !== expectedAuthorized) {
      errors.push(`planned_electives.items length (${pe.items?.length}) !== ${expectedAuthorized}`);
    }
    if (pe.excluded_marking_schemes?.approved_for_public_delivery !== false) {
      errors.push("planned_electives.excluded_marking_schemes.approved_for_public_delivery must be false");
    }
    if (pe.excluded_marking_schemes?.count !== expectedSchemes) {
      errors.push(
        `planned_electives.excluded_marking_schemes.count (${pe.excluded_marking_schemes?.count}) !== ${expectedSchemes}`,
      );
    }
    const byElective = new Map((pe.electives || []).map((e) => [e.elective, e]));
    for (const src of p2.electives || []) {
      const dst = byElective.get(src.elective);
      if (!dst) {
        errors.push(`planned_electives missing elective ${src.elective}`);
        continue;
      }
      const wantAuth = (src.counts?.question_crop_parts || 0) + (src.counts?.context_crops || 0);
      if (dst.authorized_question_context_parts !== wantAuth) {
        errors.push(
          `planned_electives ${src.elective} authorized parts (${dst.authorized_question_context_parts}) !== ${wantAuth}`,
        );
      }
    }
  }

  return { ok: errors.length === 0, errors, manifest, delivery: [...assets, ...electiveAssets, ...publisherAssets] };
}

export function verifyMaterialized({
  repoRoot = DEFAULT_REPO_ROOT,
  manifestPath = null,
  notesDir = null,
} = {}) {
  const validation = validateManifest({ repoRoot, manifestPath, notesDir });
  if (!validation.ok) return { ok: false, total: 0, verified: 0, errors: validation.errors };
  const targetNotesDir = notesDir
    ? resolve(notesDir)
    : existsSync(join(repoRoot, "paper2notes", "notes"))
      ? join(repoRoot, "paper2notes", "notes")
      : join(repoRoot, "notes");
  const selected = validation.delivery;
  if (!selected || selected.length === 0) {
    return {
      ok: false,
      total: 0,
      verified: 0,
      errors: ["Manifest assets[] must be a non-empty array"],
    };
  }
  const errors = [];
  let verified = 0;

  // The runtime image copies both directories in full. Reject stale and private files.
  const approved = new Set(selected.map(a => a.notes_path));
  function checkDirectory(dir, label) {
    for (const entry of readdirSync(join(targetNotesDir, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) checkDirectory(path, label);
      else if (!entry.isFile() || !approved.has(path)) errors.push(`Unapproved ${label} asset: ${path}`);
    }
  }
  for (const [dir, label] of [['dse/p2', 'Paper 2'], ['practice/electives', 'publisher']]) {
    if (existsSync(join(targetNotesDir, dir))) checkDirectory(dir, label);
  }

  for (const asset of selected) {
    const dest = safeDestinationPath(targetNotesDir, asset.notes_path);
    const res = fileMatchesAsset(dest, asset);
    if (!res.ok) {
      errors.push(`${asset.notes_path}: ${res.reason}`);
    } else {
      verified += 1;
    }
  }

  return { ok: errors.length === 0, total: selected.length, verified, errors };
}

function createTokenProvider() {
  let cachedToken = null;
  let fetchedAt = 0;

  return function getAccessToken({ forceRefresh = false } = {}) {
    if (process.env.GOOGLE_OAUTH_ACCESS_TOKEN) {
      return process.env.GOOGLE_OAUTH_ACCESS_TOKEN.trim();
    }
    if (!forceRefresh && cachedToken && Date.now() - fetchedAt < TOKEN_TTL_MS) {
      return cachedToken;
    }
    try {
      const token = execFileSync("gcloud", ["auth", "print-access-token"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
      if (!token) throw new Error("gcloud auth print-access-token returned empty output");
      cachedToken = token;
      fetchedAt = Date.now();
      return token;
    } catch (err) {
      throw new Error(
        `Unable to obtain GCS access token (set GOOGLE_OAUTH_ACCESS_TOKEN or authenticate gcloud): ${err.message}`,
      );
    }
  };
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function downloadFromGcs({
  apiBase,
  bucket,
  asset,
  getToken,
  retries,
}) {
  const encodedKey = encodeURIComponent(asset.gcs_key);
  const query = `alt=media&generation=${encodeURIComponent(asset.gcs_generation)}`;
  const url = `${apiBase.replace(/\/+$/, "")}/${encodeURIComponent(bucket)}/o/${encodedKey}?${query}`;

  let lastError = null;
  let refreshedOn401 = false;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const token = getToken({ forceRefresh: refreshedOn401 && attempt > 1 });
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal: AbortSignal.timeout(45_000),
      });

      if (response.status === 401 && !refreshedOn401 && attempt < retries) {
        refreshedOn401 = true;
        continue;
      }

      if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
        lastError = new Error(`HTTP ${response.status} for ${asset.gcs_key}`);
        if (attempt < retries) {
          await sleep(Math.min(5000, 250 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 150));
          continue;
        }
        throw lastError;
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${asset.gcs_key}`);
      }

      const respGen = response.headers.get("x-goog-generation");
      if (asset.gcs_generation && respGen && String(respGen) !== String(asset.gcs_generation)) {
        throw new Error(
          `Generation mismatch for ${asset.gcs_key}: expected ${asset.gcs_generation}, got ${respGen}`,
        );
      }

      const buf = Buffer.from(await response.arrayBuffer());
      verifyBufferIntegrity(buf, asset, `GCS ${asset.gcs_key}`);
      return buf;
    } catch (err) {
      lastError = err;
      const nonRetryable =
        /HTTP (?:400|403|404)\b/.test(err.message) ||
        /integrity|mismatch|Generation mismatch/i.test(err.message);
      if (nonRetryable || attempt >= retries) {
        throw err;
      }
      await sleep(Math.min(5000, 250 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 150));
    }
  }
  throw lastError;
}

function verifyBufferIntegrity(buf, asset, originLabel) {
  if (buf.length !== asset.size) {
    throw new Error(`${originLabel}: size mismatch (expected ${asset.size}, got ${buf.length})`);
  }
  const actualSha = sha256Hex(buf);
  if (actualSha !== asset.sha256) {
    throw new Error(`${originLabel}: sha256 mismatch (expected ${asset.sha256}, got ${actualSha})`);
  }
  if (asset.md5) {
    const actualMd5 = md5Base64(buf);
    if (actualMd5 !== asset.md5) {
      throw new Error(`${originLabel}: md5 mismatch (expected ${asset.md5}, got ${actualMd5})`);
    }
  }
}

export async function fetchPublicCrops({
  repoRoot = DEFAULT_REPO_ROOT,
  manifestPath = null,
  notesDir = null,
  sourceDir = null,
  cacheDir = process.env.P2E_CROP_CACHE_DIR || null,
  apiBase = DEFAULT_API_BASE,
  concurrency = 12,
  retries = 4,
  quiet = false,
} = {}) {
  const resolvedManifest = resolveManifestPath(repoRoot, manifestPath);
  const validation = validateManifest({ repoRoot, manifestPath: resolvedManifest, notesDir });
  if (!validation.ok) {
    throw new Error(`Manifest validation failed:\n  - ${validation.errors.join("\n  - ")}`);
  }
  const { manifest } = validation;
  const targetNotesDir = notesDir
    ? resolve(notesDir)
    : existsSync(join(repoRoot, "paper2notes", "notes"))
      ? join(repoRoot, "paper2notes", "notes")
      : join(repoRoot, "notes");

  const selected = validation.delivery;

  // Group selected entries by sha256 so each unique object is downloaded once.
  const groups = new Map();
  for (const asset of selected) {
    if (!groups.has(asset.sha256)) {
      groups.set(asset.sha256, { exemplar: asset, targets: [] });
    }
    groups.get(asset.sha256).targets.push(asset);
  }

  const pendingGroups = [];
  let alreadyPresentPaths = 0;
  let materializedFromSibling = 0;

  for (const group of groups.values()) {
    const missingTargets = [];
    let verifiedLocalBuf = null;

    for (const target of group.targets) {
      const dest = safeDestinationPath(targetNotesDir, target.notes_path);
      if (fileMatchesAsset(dest, target).ok) {
        alreadyPresentPaths += 1;
        if (!verifiedLocalBuf && group.targets.length > 1) {
          verifiedLocalBuf = readFileSync(dest);
        }
      } else {
        missingTargets.push({ target, dest });
      }
    }

    if (missingTargets.length === 0) continue;

    if (verifiedLocalBuf) {
      for (const { dest } of missingTargets) {
        writeFileAtomic(dest, verifiedLocalBuf);
        materializedFromSibling += 1;
      }
      continue;
    }

    pendingGroups.push({ exemplar: group.exemplar, missingTargets });
  }

  const stats = {
    totalPaths: selected.length,
    uniqueObjects: groups.size,
    alreadyPresentPaths,
    materializedFromSibling,
    fromCache: 0,
    fromSourceDir: 0,
    fromGcs: 0,
    fetchedBytes: 0,
  };

  if (pendingGroups.length === 0) {
    if (!quiet) {
      console.log(
        `public-crops: all ${stats.totalPaths} asset(s) (${stats.uniqueObjects} unique) already verified on disk.`,
      );
    }
    return stats;
  }

  const getToken = sourceDir ? null : createTokenProvider();
  const bucket = manifest.gcs.bucket;
  const effectiveConcurrency = Math.max(1, Math.min(Number(concurrency) || 12, pendingGroups.length));

  let cursor = 0;
  const failures = [];

  async function worker() {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= pendingGroups.length) return;
      const { exemplar, missingTargets } = pendingGroups[idx];

      try {
        let buf = null;
        let origin = null;

        if (cacheDir) {
          const cacheFile = resolve(cacheDir, ...exemplar.gcs_key.split("/"));
          if (fileMatchesAsset(cacheFile, exemplar).ok) {
            buf = readFileSync(cacheFile);
            origin = "cache";
            stats.fromCache += 1;
          }
        }

        if (!buf && sourceDir) {
          const srcFile = resolve(sourceDir, ...exemplar.gcs_key.split("/"));
          if (!existsSync(srcFile)) {
            throw new Error(`Source object missing: ${srcFile}`);
          }
          buf = readFileSync(srcFile);
          verifyBufferIntegrity(buf, exemplar, `source-dir ${exemplar.gcs_key}`);
          origin = "source-dir";
          stats.fromSourceDir += 1;
        }

        if (!buf) {
          buf = await downloadFromGcs({
            apiBase,
            bucket,
            asset: exemplar,
            getToken,
            retries,
          });
          origin = "gcs";
          stats.fromGcs += 1;
          stats.fetchedBytes += buf.length;
        }

        if (cacheDir && origin !== "cache") {
          const cacheFile = resolve(cacheDir, ...exemplar.gcs_key.split("/"));
          writeFileAtomic(cacheFile, buf);
        }

        for (const { dest } of missingTargets) {
          writeFileAtomic(dest, buf);
        }
      } catch (err) {
        failures.push(`${exemplar.notes_path} (${exemplar.gcs_key}): ${err.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: effectiveConcurrency }, () => worker()));

  if (failures.length > 0) {
    const preview = failures.slice(0, 15).join("\n  - ");
    const more = failures.length > 15 ? `\n  ... and ${failures.length - 15} more` : "";
    throw new Error(`Failed to fetch/verify ${failures.length} object(s):\n  - ${preview}${more}`);
  }

  if (!quiet) {
    console.log(
      `public-crops: verified ${stats.totalPaths} path(s) (${stats.uniqueObjects} unique: ` +
        `${stats.alreadyPresentPaths} reused, ${stats.fromCache} cached, ` +
        `${stats.fromSourceDir} local-source, ${stats.fromGcs} gcs, ` +
        `${(stats.fetchedBytes / 1_000_000).toFixed(2)} MB downloaded).`,
    );
  }
  return stats;
}

function parseArgs(argv) {
  const opts = {
    manifestPath: null,
    repoRoot: DEFAULT_REPO_ROOT,
    notesDir: null,
    checkManifest: false,
    verifyOnly: false,
    sourceDir: null,
    cacheDir: process.env.P2E_CROP_CACHE_DIR || null,
    apiBase: DEFAULT_API_BASE,
    concurrency: 12,
    retries: 4,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === "--manifest") opts.manifestPath = next();
    else if (arg === "--repo-root") opts.repoRoot = resolve(next());
    else if (arg === "--notes-dir") opts.notesDir = resolve(next());
    else if (arg === "--check-manifest") opts.checkManifest = true;
    else if (arg === "--verify-only") opts.verifyOnly = true;
    else if (arg === "--source-dir") opts.sourceDir = resolve(next());
    else if (arg === "--cache-dir") opts.cacheDir = resolve(next());
    else if (arg === "--api-base") opts.apiBase = next();
    else if (arg === "--concurrency") opts.concurrency = Number(next());
    else if (arg === "--retries") opts.retries = Number(next());
    else if (arg === "--quiet") opts.quiet = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.checkManifest) {
    const res = validateManifest({
      repoRoot: opts.repoRoot,
      manifestPath: opts.manifestPath,
      notesDir: opts.notesDir,
    });
    if (!res.ok) {
      console.error(`public-crops manifest check FAILED (${res.errors.length} error(s)):\n  - ${res.errors.join("\n  - ")}`);
      process.exit(1);
    }
    if (!opts.quiet) {
      const unique = new Map(res.delivery.map(a => [a.sha256, a.size]));
      const bytes = [...unique.values()].reduce((a, b) => a + b, 0);
      console.log(`public-crops manifest OK: ${res.delivery.length} paths, ${unique.size} unique objects, ${(bytes / 1_000_000).toFixed(2)} MB unique.`);
    }
    if (!opts.verifyOnly) return;
  }

  if (opts.verifyOnly) {
    const res = verifyMaterialized({
      repoRoot: opts.repoRoot,
      manifestPath: opts.manifestPath,
      notesDir: opts.notesDir,
    });
    if (!res.ok) {
      const preview = res.errors.slice(0, 20).join("\n  - ");
      const more = res.errors.length > 20 ? `\n  ... and ${res.errors.length - 20} more` : "";
      console.error(`public-crops verify FAILED (${res.errors.length}/${res.total} missing or mismatched):\n  - ${preview}${more}`);
      process.exit(1);
    }
    if (!opts.quiet) {
      console.log(`public-crops verify OK: ${res.verified}/${res.total} materialized assets match manifest SHA-256.`);
    }
    return;
  }

  await fetchPublicCrops(opts);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch((err) => {
    console.error(`fetch-public-crops: ${err.message}`);
    process.exit(1);
  });
}
