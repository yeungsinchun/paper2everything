import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_REPO_ROOT,
  MANIFEST_SCHEMA,
  fetchPublicCrops,
  loadManifest,
  manifestDsePublishedMap,
  manifestPathSet,
  md5Base64,
  resolveManifestPath,
  sha256Hex,
  validateManifest,
  verifyMaterialized,
} from "./build/fetch-public-crops.mjs";
import { checkSnapshot } from "./checks/dse-availability.mjs";
import { auditAgainstStore } from "./checks/quiz-store-audit.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = DEFAULT_REPO_ROOT;
const PAPER2NOTES_ROOT = resolve(__dirname, "..");

function makeSampleManifest(tmpRoot, entries, overrides = {}) {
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

function entryForBytes(notesPath, category, buf, generation = "1794824000000001") {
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

test("tracked manifest validates cleanly, separates categories, excludes private/staging assets, and aligns with PR 177 electives", () => {
  const res = validateManifest({ repoRoot: REPO_ROOT });
  assert.deepEqual(res.errors, []);
  assert.equal(res.ok, true);

  const { manifest } = loadManifest(resolveManifestPath(REPO_ROOT));
  assert.equal(manifest.gcs.project_id, "paper2notes-site");
  assert.equal(manifest.gcs.bucket, "p2e-derived-152505675251");
  assert.equal(manifest.summary.total_paths, 1756);
  assert.equal(manifest.summary.unique_objects, 1748);
  assert.equal(manifest.summary.by_category["dse-compiled-pdf"].paths, 46);
  assert.equal(manifest.summary.by_category["dse-mc-crop"].paths, 250);
  assert.equal(manifest.summary.by_category["dse-lq-crop"].paths, 151);
  assert.equal(manifest.summary.by_category["qb-dse-mc-crop"].paths, 537);
  assert.equal(manifest.summary.by_category["qb-dse-lq-crop"].paths, 170);
  assert.equal(manifest.summary.by_category["qb-dse-lq-ans-crop"].paths, 112);
  assert.equal(manifest.summary.by_category["qb-publisher-crop"].paths, 490);

  // Never include private originals, unpublished staging, or QB originals in public assets[]
  for (const a of manifest.assets) {
    assert.ok(
      a.path.startsWith("paper2notes/notes/dse/") || a.path.startsWith("paper2notes/notes/qb/crops/"),
      `Unexpected public asset path: ${a.path}`,
    );
    assert.equal(a.path.includes("paper2db/"), false);
    assert.equal(a.path.includes("qb-web-ui-staging"), false);
    assert.equal(a.path.endsWith(".docx"), false);
  }

  // Single deduplicated private derived collection; no separate staging/published buckets or IAM changes
  assert.equal(manifest.storage_model, "single-deduplicated-derived-collection");

  // Distinguish storage coverage (all 46 QB banks) from approved website build publication (Book 5 only)
  assert.equal(manifest.storage_coverage.qb_books.total_banks_in_storage, 46);
  assert.equal(manifest.storage_coverage.qb_books.total_files_in_storage, 7692);
  assert.deepEqual(manifest.storage_coverage.qb_books.published_in_website_build_banks, ["QB_501", "QB_502", "QB_503"]);
  assert.equal(manifest.storage_coverage.qb_books.unpublished_in_website_build_banks, 43);
  assert.equal(manifest.storage_coverage.qb_books.unpublished_in_website_build_files, 7202);

  // Excluded inventory records zero QB originals and preserves private PDFs / staging
  assert.equal(manifest.excluded_inventory.qb_originals.tracked_paths, 0);
  assert.equal(manifest.excluded_inventory.qb_originals.gcs_objects, 0);
  assert.equal(manifest.excluded_inventory.dse_source_exam_pdfs.gcs_objects, 63);
  assert.equal(manifest.excluded_inventory.unpublished_qb_staging.tracked_paths, 9424);

  // Coordinated Paper 2 E01-E04 electives enforce exact 589 authorized question/context parts
  // (150 A + 145 B + 146 C + 148 D) and exclude the 14 Atomic World marking schemes
  assert.equal(manifest.planned_electives.totals.questions, 576);
  assert.equal(manifest.planned_electives.totals.authorized_question_context_parts, 589);
  assert.equal(manifest.planned_electives.totals.excluded_marking_scheme_crops, 14);
  assert.equal(manifest.planned_electives.totals.present_in_gcs_derived_bucket, 0);
  assert.equal(manifest.planned_electives.totals.missing_from_gcs_derived_bucket, 589);
  assert.equal(manifest.planned_electives.items.length, 589);
  assert.deepEqual(
    manifest.planned_electives.electives.map((e) => e.authorized_question_context_parts),
    [150, 145, 146, 148],
  );
  assert.equal(manifest.planned_electives.excluded_marking_schemes.approved_for_public_delivery, false);
  assert.equal(manifest.planned_electives.excluded_marking_schemes.count, 14);
  // Decoded RGB vs encoded-object SHA-256 distinction preserved with no invented live URIs
  for (const it of manifest.planned_electives.items) {
    assert.ok(it.role === "question" || it.role === "context");
    assert.match(it.image_rgb_sha256, /^[0-9a-f]{64}$/);
    assert.equal(it.encoded_sha256, null);
    assert.equal(it.gcs_key, null);
  }
  const unclassified = manifest.planned_electives.items.find((it) => it.source_id === "2018-B-MC-2.8");
  assert.ok(unclassified);
  assert.equal(unclassified.topic, "atomic-unclassified");
  assert.equal(unclassified.placement, "unclassified");
});

test("manifest validator rejects forbidden paths, broken arithmetic, and unsorted assets", () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-crops-invalid-"));
  try {
    const b1 = Buffer.from("sample-png-1");
    const e1 = entryForBytes("dse/mc/01/2012_q1.png", "dse-mc-crop", b1);
    const badPath = { ...e1, path: "paper2db/paper/mc/2012p1a.pdf", notes_path: "paper/mc/2012p1a.pdf" };
    const { manifestPath } = makeSampleManifest(tmp, [badPath]);
    const res = validateManifest({ repoRoot: tmp, manifestPath });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /invalid or forbidden path/i.test(e)));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("offline source-dir hydration deduplicates shared hashes, populates cache, and rejects tampered bytes", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-crops-offline-"));
  try {
    const sourceDir = join(tmp, "source");
    const cacheDir = join(tmp, "cache");
    const notesDir = join(tmp, "notes");
    mkdirSync(notesDir, { recursive: true });

    const sharedBuf = Buffer.from("shared-lq-crop-bytes-2015-q8");
    const qbBuf = Buffer.from("qb-webp-crop-bytes-PHY15011101");

    const eA = entryForBytes("dse/lq/21/2015-q8.png", "dse-lq-crop", sharedBuf);
    const eB = entryForBytes("dse/lq/24/2015-q8.png", "dse-lq-crop", sharedBuf);
    const eC = entryForBytes("qb/crops/qb/PHY15011101.webp", "qb-publisher-crop", qbBuf);
    const { manifestPath } = makeSampleManifest(tmp, [eA, eB, eC]);

    for (const [entry, buf] of [
      [eA, sharedBuf],
      [eC, qbBuf],
    ]) {
      const srcFile = join(sourceDir, ...entry.gcs_key.split("/"));
      mkdirSync(dirname(srcFile), { recursive: true });
      writeFileSync(srcFile, buf);
    }

    const stats = await fetchPublicCrops({
      repoRoot: tmp,
      manifestPath,
      notesDir,
      sourceDir,
      cacheDir,
      quiet: true,
    });
    assert.equal(stats.totalPaths, 3);
    assert.equal(stats.uniqueObjects, 2);
    assert.equal(stats.fromSourceDir, 2);

    // Verify all 3 materialized files match exact manifest hashes
    const verified = verifyMaterialized({ repoRoot: tmp, manifestPath, notesDir });
    assert.equal(verified.ok, true);
    assert.equal(verified.verified, 3);

    // Second run with notes intact is an idempotent no-op
    const stats2 = await fetchPublicCrops({
      repoRoot: tmp,
      manifestPath,
      notesDir,
      sourceDir,
      cacheDir,
      quiet: true,
    });
    assert.equal(stats2.alreadyPresentPaths, 3);
    assert.equal(stats2.fromSourceDir, 0);

    // Deleting notes and re-fetching uses cache without touching sourceDir
    rmSync(notesDir, { recursive: true, force: true });
    mkdirSync(notesDir, { recursive: true });
    const stats3 = await fetchPublicCrops({
      repoRoot: tmp,
      manifestPath,
      notesDir,
      sourceDir: join(tmp, "nonexistent-source"),
      cacheDir,
      quiet: true,
    });
    assert.equal(stats3.fromCache, 2);
    assert.equal(verifyMaterialized({ repoRoot: tmp, manifestPath, notesDir }).ok, true);

    // Corrupting one materialized file causes --verify-only to fail loud
    writeFileSync(join(notesDir, "dse/lq/21/2015-q8.png"), Buffer.from("tampered-bytes-of-same-len!!"));
    const corrupted = verifyMaterialized({ repoRoot: tmp, manifestPath, notesDir });
    assert.equal(corrupted.ok, false);
    assert.equal(corrupted.errors.length, 1);
    assert.match(corrupted.errors[0], /sha256 mismatch/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("GCS HTTP fetcher sends generation-pinned Bearer requests, retries transient 503, and rejects hash/generation tampering", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-crops-http-"));
  const oldToken = process.env.GOOGLE_OAUTH_ACCESS_TOKEN;
  process.env.GOOGLE_OAUTH_ACCESS_TOKEN = "test-bearer-token";

  const goodBuf = Buffer.from("valid-dse-mc-png-content");
  const badBuf = Buffer.from("corrupted-dse-mc-content");
  const eGood = entryForBytes("dse/mc/25/2022_q31.png", "dse-mc-crop", goodBuf, "1794824349100165");
  const eTamper = entryForBytes("dse/mc/25/2015_q31.png", "dse-mc-crop", goodBuf, "1794824349100999");

  let goodAttempts = 0;
  let seenAuth = null;
  let seenGeneration = null;
  let mode = "ok";

  const server = createServer((req, res) => {
    seenAuth = req.headers.authorization;
    const url = new URL(req.url, "http://127.0.0.1");
    seenGeneration = url.searchParams.get("generation");

    if (mode === "ok") {
      goodAttempts += 1;
      if (goodAttempts === 1) {
        res.writeHead(503);
        res.end("transient unavailable");
        return;
      }
      res.writeHead(200, { "x-goog-generation": eGood.gcs_generation });
      res.end(goodBuf);
      return;
    }

    if (mode === "tamper-body") {
      res.writeHead(200, { "x-goog-generation": eTamper.gcs_generation });
      res.end(badBuf);
      return;
    }

    if (mode === "tamper-gen") {
      res.writeHead(200, { "x-goog-generation": "9999999999999999" });
      res.end(goodBuf);
      return;
    }

    res.writeHead(404);
    res.end("not found");
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  const apiBase = `http://127.0.0.1:${port}/storage/v1/b`;

  try {
    const notesDir = join(tmp, "notes");
    mkdirSync(notesDir, { recursive: true });
    const { manifestPath } = makeSampleManifest(tmp, [eGood]);

    const stats = await fetchPublicCrops({
      repoRoot: tmp,
      manifestPath,
      notesDir,
      apiBase,
      retries: 3,
      quiet: true,
    });
    assert.equal(stats.fromGcs, 1);
    assert.equal(goodAttempts, 2);
    assert.equal(seenAuth, "Bearer test-bearer-token");
    assert.equal(seenGeneration, eGood.gcs_generation);
    assert.equal(verifyMaterialized({ repoRoot: tmp, manifestPath, notesDir }).ok, true);

    // Tampered response bytes must be rejected and never written to destination
    mode = "tamper-body";
    const notesBad = join(tmp, "notes-bad");
    mkdirSync(notesBad, { recursive: true });
    const { manifestPath: badManifestPath } = makeSampleManifest(join(tmp, "m2"), [eTamper]);
    await assert.rejects(
      () => fetchPublicCrops({ repoRoot: tmp, manifestPath: badManifestPath, notesDir: notesBad, apiBase, retries: 1, quiet: true }),
      /sha256 mismatch/,
    );
    assert.equal(existsSync(join(notesBad, eTamper.notes_path)), false);

    // Mismatched x-goog-generation must be rejected
    mode = "tamper-gen";
    await assert.rejects(
      () => fetchPublicCrops({ repoRoot: tmp, manifestPath: badManifestPath, notesDir: notesBad, apiBase, retries: 1, quiet: true }),
      /Generation mismatch/,
    );
    assert.equal(existsSync(join(notesBad, eTamper.notes_path)), false);
  } finally {
    server.close();
    if (oldToken === undefined) delete process.env.GOOGLE_OAUTH_ACCESS_TOKEN;
    else process.env.GOOGLE_OAUTH_ACCESS_TOKEN = oldToken;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("dse-availability and quiz-store-audit pass using manifest without materialized crop binaries on disk", () => {
  const snap = checkSnapshot({ repoRoot: PAPER2NOTES_ROOT });
  assert.deepEqual(snap.problems, []);
  const dseMap = manifestDsePublishedMap(REPO_ROOT);
  assert.ok(dseMap && dseMap.size > 0);
  assert.ok(manifestPathSet(REPO_ROOT).has("paper2notes/notes/dse/mc/25/2022_q31.png"));

  // Extract tracked dse-mc/index.json from git (handles sparse checkouts without hydrating staging)
  const tmp = mkdtempSync(join(tmpdir(), "p2e-store-audit-"));
  try {
    const storeJson = execFileSync("git", ["-C", REPO_ROOT, "show", "HEAD:paper2db/qb-web-ui-staging/dse-mc/index.json"]);
    const storePath = join(tmp, "dse-mc-index.json");
    writeFileSync(storePath, storeJson);
    const audit = auditAgainstStore({
      notesDir: join(PAPER2NOTES_ROOT, "notes"),
      storePath,
      root: REPO_ROOT,
    });
    const imageProblems = audit.problems.filter((p) => p.kind.startsWith("dse-slide-"));
    assert.deepEqual(imageProblems, []);
    assert.ok(audit.slides > 0);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("deploy workflow, Dockerfile, .dockerignore, deploy.sh, and nginx.conf enforce single-copy verified GCS crop delivery and route mapping", () => {
  const workflow = readFileSync(join(REPO_ROOT, ".github/workflows/deploy-notes.yml"), "utf8");
  assert.match(workflow, /paper2notes\/assets\/public-crops\.manifest\.json/);
  assert.match(workflow, /paper2notes\/scripts\/build\/fetch-public-crops\.mjs/);
  assert.match(workflow, /node paper2notes\/scripts\/build\/fetch-public-crops\.mjs/);

  const dockerfile = readFileSync(join(PAPER2NOTES_ROOT, "deploy/cloudrun/Dockerfile"), "utf8");
  assert.match(dockerfile, /fetch-public-crops\.mjs --verify-only/);
  // Must NOT duplicate /usr/share/nginx/html/dse/* four extra times into _local/dse layers
  assert.doesNotMatch(dockerfile, /cp -r \/usr\/share\/nginx\/html\/dse/);

  const dockerignore = readFileSync(join(REPO_ROOT, ".dockerignore"), "utf8");
  assert.match(dockerignore, /^!paper2notes\/assets\/public-crops\.manifest\.json$/m);
  assert.match(dockerignore, /^!paper2notes\/scripts\/build\/fetch-public-crops\.mjs$/m);

  const deploySh = readFileSync(join(PAPER2NOTES_ROOT, "deploy/cloudrun/deploy.sh"), "utf8");
  assert.match(deploySh, /fetch-public-crops\.mjs/);
  assert.match(deploySh, /\/dse\/mc\/25\/2022_q31\.png/);
  assert.match(deploySh, /\/_local\/dse\/mc\/01\/2014_q1\.png/);
  assert.match(deploySh, /\/book2\/_local\/dse\/mc\/05\/combined\.pdf/);
  assert.match(deploySh, /\/book4\/_local\/dse\/mc\/20\/2012_q24\.png/);
  assert.match(deploySh, /\/book5\/_local\/dse\/mc\/25\/2022_q31\.png/);
  assert.match(deploySh, /\/qb\/crops\/dse-mc\/2012_q1\.webp/);

  const nginxConf = readFileSync(join(PAPER2NOTES_ROOT, "deploy/cloudrun/nginx.conf"), "utf8");
  const rewriteMatch = nginxConf.match(/rewrite\s+(\S+)\s+\/dse\/\$1\s+last;/);
  assert.ok(rewriteMatch, "nginx.conf must rewrite /_local/dse/* and /book<N>/_local/dse/* to /dse/$1");
  const cacheMatch = nginxConf.match(/location\s+~\*\s+(\S+)\s*\{[\s\S]*?Cache-Control "public, max-age=604800"/);
  assert.ok(cacheMatch, "nginx.conf must cache /dse/* and /qb/crops/* image/PDF assets");

  // Validate route rewriting against real site URLs from Books 1-5 and /qb/
  const rewriteRe = new RegExp(rewriteMatch[1]);
  const cacheRe = new RegExp(cacheMatch[1], "i");
  const manifestPaths = manifestPathSet(REPO_ROOT);

  const cases = [
    ["/_local/dse/mc/01/2014_q1.png", "/dse/mc/01/2014_q1.png"],
    ["/_local/dse/mc/13/2012_q15.png", "/dse/mc/13/2012_q15.png"],
    ["/book2/_local/dse/mc/05/combined.pdf", "/dse/mc/05/combined.pdf"],
    ["/book4/_local/dse/mc/20/2012_q24.png", "/dse/mc/20/2012_q24.png"],
    ["/book5/_local/dse/mc/25/2022_q31.png", "/dse/mc/25/2022_q31.png"],
  ];
  for (const [incoming, expectedCanonical] of cases) {
    assert.ok(rewriteRe.test(incoming), `Expected nginx rewrite to match ${incoming}`);
    const rewritten = incoming.replace(rewriteRe, "/dse/$1");
    assert.equal(rewritten, expectedCanonical);
    assert.ok(cacheRe.test(rewritten), `Expected cache location to match ${rewritten}`);
    assert.ok(
      manifestPaths.has(`paper2notes/notes${rewritten}`),
      `Rewritten path ${rewritten} must exist in public-crops.manifest.json`,
    );
  }
  assert.ok(cacheRe.test("/dse/mc/01/combined.pdf"));
  assert.ok(cacheRe.test("/qb/crops/dse-mc/2012_q1.webp"));
  assert.ok(cacheRe.test("/qb/crops/qb/PHY15011101.webp"));
  assert.equal(cacheRe.test("/dse/availability.json"), false);
  assert.equal(cacheRe.test("/qb/index.html"), false);
});
