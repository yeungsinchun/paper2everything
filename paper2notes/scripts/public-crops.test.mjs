import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  cpSync,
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
  fetchPublicCrops,
  loadManifest,
  manifestDsePublishedMap,
  manifestPathSet,
  resolveManifestPath,
  validateManifest,
  verifyMaterialized,
} from "./build/fetch-public-crops.mjs";
import { makeSampleManifest, entryForBytes } from './public-crops-fixtures.mjs';
import { checkSnapshot } from "./checks/dse-availability.mjs";
import { auditAgainstStore } from "./checks/quiz-store-audit.mjs";
// Keep the nginx checks in direct runs of this suite.
import "./public-crops-nginx.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = DEFAULT_REPO_ROOT;
const PAPER2NOTES_ROOT = resolve(__dirname, "..");
const FETCHER_REL = join("paper2notes", "scripts", "build", "fetch-public-crops.mjs");

function copyFetcherFixture(p2n) {
  const folder = join('scripts', 'build');
  mkdirSync(join(p2n, folder), { recursive: true });
  for (const file of ['fetch-public-crops.mjs', 'paper2-delivery.mjs']) {
    writeFileSync(join(p2n, folder, file), readFileSync(join(PAPER2NOTES_ROOT, folder, file)));
  }
}

test("tracked manifest validates cleanly, separates categories, excludes private/staging assets, and aligns with all four electives", () => {
  const res = validateManifest({ repoRoot: REPO_ROOT });
  assert.deepEqual(res.errors, []);
  assert.equal(res.ok, true);

  const { manifest } = loadManifest(resolveManifestPath(REPO_ROOT));
  assert.equal(manifest.gcs.project_id, "paper2notes-site");
  assert.equal(manifest.gcs.bucket, "p2e-derived-152505675251");
  assert.equal(manifest.summary.deduplicated_paths, 35);
  assert.equal(manifest.summary.by_category["dse-compiled-pdf"].paths, 46);
  assert.equal(manifest.summary.by_category["dse-mc-crop"].paths, 250);
  assert.equal(manifest.summary.by_category["dse-lq-crop"].paths, 151);
  assert.equal(manifest.summary.by_category["qb-dse-mc-crop"].paths, 537);
  assert.equal(manifest.summary.by_category["qb-dse-lq-crop"].paths, 170);
  assert.equal(manifest.summary.by_category["qb-dse-lq-ans-crop"].paths, 122);
  // Public scan approval covers every publisher bank, with three items withheld.
  const publisherCrops = manifest.assets.filter(a => a.category === 'qb-publisher-crop');
  const motionCrops = publisherCrops.filter(a => a.source_identity.book === '2');
  assert.equal(motionCrops.length, 1742);
  assert.equal(publisherCrops.length - motionCrops.length, 5944);
  assert.equal(publisherCrops.length, 7686);
  const withheld = new Set(['PHY11023109', 'PHY12031101', 'PHY12103109', 'PHY15013104']);
  assert.ok(!publisherCrops.some(a => withheld.has(a.source_identity.item_id)));
  assert.deepEqual(manifest.excluded_inventory.incomplete_qb_crops.items, ['PHY11023109', 'PHY12031101', 'PHY12103109']);
  for (const a of publisherCrops) {
    assert.ok(Array.isArray(a.practice_rows) && a.practice_rows.length > 0, a.path);
    assert.ok(a.practice_rows.every((row, i) => Number.isInteger(row) && row > 0 && row > (a.practice_rows[i - 1] ?? 0)), a.path);
    assert.ok(a.consumers.includes('book-practice'), a.path);
  }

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

  const coverage = manifest.storage_coverage.qb_books;
  const approvedBanks = [...new Set(publisherCrops.map(a => a.source_identity.qb_bank))].sort();
  const banks = JSON.parse(readFileSync(join(PAPER2NOTES_ROOT, 'notes/qb/data/qb_banks.json'), 'utf8')).banks.map(bank => bank.bank).sort();
  assert.deepEqual(approvedBanks, banks);
  assert.equal(coverage.total_banks_in_storage, 46);
  assert.equal(coverage.total_files_in_storage, 7692);
  assert.deepEqual(coverage.published_in_website_build_banks, approvedBanks);
  assert.equal(coverage.published_in_website_build_files, 7686);
  assert.equal(coverage.unpublished_in_website_build_banks, coverage.total_banks_in_storage - approvedBanks.length);
  assert.equal(coverage.unpublished_in_website_build_files, coverage.total_files_in_storage - publisherCrops.length);
  assert.equal(coverage.unpublished_in_website_build_files, 6);
  assert.equal(manifest.excluded_inventory.incomplete_qb_crops.files, 6);
  assert.equal(manifest.excluded_inventory.unpublished_qb_staging.staging_only_unique_hashes, 1581);
  assert.equal(manifest.excluded_inventory.unpublished_qb_staging.hashes_shared_with_public_manifest, 7448);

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
  assert.equal(manifest.planned_electives.totals.present_in_gcs_derived_bucket, 589);
  assert.equal(manifest.planned_electives.totals.missing_from_gcs_derived_bucket, 0);
  assert.equal(manifest.planned_electives.totals.unique_encoded_objects, 589);
  assert.equal(manifest.planned_electives.totals.stored_verified_bytes, 129961703);
  assert.equal(manifest.planned_electives.items.length, 589);
  assert.deepEqual(
    manifest.planned_electives.electives.map((e) => [
      e.elective,
      e.authorized_question_context_parts,
      e.present_in_gcs_derived_bucket,
      e.missing_from_gcs_derived_bucket,
    ]),
    [
      ["E01", 150, 150, 0],
      ["E02", 145, 145, 0],
      ["E03", 146, 146, 0],
      ["E04", 148, 148, 0],
    ],
  );
  assert.equal(manifest.planned_electives.excluded_marking_schemes.approved_for_public_delivery, false);
  assert.equal(manifest.planned_electives.excluded_marking_schemes.count, 14);
  // Decoded RGB vs encoded-object SHA-256 distinction preserved for every stored part
  const plannedKeys = new Set();
  for (const it of manifest.planned_electives.items) {
    assert.ok(it.role === "question" || it.role === "context");
    assert.match(it.image_rgb_sha256, /^[0-9a-f]{64}$/);
    assert.match(it.encoded_sha256, /^[0-9a-f]{64}$/);
    assert.equal(it.gcs_key, `v1/sha256/${it.encoded_sha256}`);
    assert.match(it.gcs_generation, /^\d+$/);
    assert.match(it.md5, /^[A-Za-z0-9+/]{22}==$/);
    assert.ok(Number.isInteger(it.size) && it.size > 0);
    assert.equal(it.format, "png");
    assert.equal(it.content_type, "image/png");
    assert.equal(it.delivery_status, "stored-verified-in-gcs");
    plannedKeys.add(it.encoded_sha256);
  }
  assert.equal(plannedKeys.size, 589);
  assert.equal(manifest.storage_coverage.derived_bucket_total_objects, 11257);
  const hashes = new Set(res.delivery.map(a => a.sha256));
  assert.equal(manifest.storage_coverage.non_published_storage_only_unique_objects,
    manifest.storage_coverage.derived_bucket_total_objects - hashes.size);
  assert.ok(!hashes.has('f4353a49f6145120c2172fee8ef8336f883bbccf9319a026b946d8e779879aad'));
  const publisher = res.delivery.filter(a => a.notes_path.startsWith('practice/electives/crops/'));
  assert.equal(publisher.length, 159);
  assert.equal(publisher.reduce((sum, a) => sum + a.size, 0), 3456634);
  const p2 = res.delivery.filter(a => a.notes_path.startsWith('dse/p2/'));
  assert.equal(p2.length, 589);
  assert.equal(p2.filter(a => a.role === 'question').length, 584);
  assert.equal(p2.filter(a => a.role === 'context').length, 5);
  assert.deepEqual(new Set(p2.map(a => a.sha256)), plannedKeys);
  const unclassified = manifest.planned_electives.items.find((it) => it.source_id === "2018-B-MC-2.8");
  assert.ok(unclassified);
  assert.equal(unclassified.topic, "atomic-unclassified");
  assert.equal(unclassified.placement, "unclassified");
});

test('2025 Paper 1B answers retain the exact ten approved routes and eight pinned objects', () => {
  const { delivery } = validateManifest();
  const receipts = [];
  for (let question = 3; question <= 12; question++) {
    const stem = `qb/crops/dse-lq/2025-q${question}`;
    const answer = delivery.find(a => a.notes_path === `${stem}-ans.webp`);
    assert.equal(answer.category, 'qb-dse-lq-ans-crop');
    assert.deepEqual(answer.source_identity, { bank: 'dse-lq', paper: '1B', year: '2025', question, role: 'answer' });
    assert.deepEqual(answer.topics, delivery.find(a => a.notes_path === `${stem}.webp`).topics);
    assert.deepEqual(answer.consumers, ['audit-dse']);
    receipts.push(`${answer.notes_path}\t${answer.size}\t${answer.sha256}\t${answer.gcs_generation}\n`);
  }
  // These receipts bind each original URL to the verified bytes and storage generation.
  assert.equal(createHash('sha256').update(receipts.join('')).digest('hex'),
    '174bc9b1e2aa6ea76f3b83ab76826ceeca137e044c342793d4427da9dd870d2f');
});

test("paper2notes and Docker roots validate the same approved crops as the repository root", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-crop-roots-"));
  try {
    const site = join(tmp, "site");
    cpSync(resolveManifestPath(REPO_ROOT), join(site, "assets/public-crops.manifest.json"));
    cpSync(join(REPO_ROOT, "paper2db/metadata/p2"), join(site, "paper2db/metadata/p2"), { recursive: true });
    const selection = 'practice/electives.json';
    assert.equal(validateManifest({ repoRoot: site }).ok, false);
    cpSync(join(PAPER2NOTES_ROOT, selection), join(site, selection));
    const expected = manifestPathSet(REPO_ROOT);
    const notesDir = join(tmp, "empty-notes");
    for (const repoRoot of [PAPER2NOTES_ROOT, site]) {
      const check = runFetcherCli(["--repo-root", repoRoot, "--check-manifest"]);
      assert.equal(check.status, 0, check.output);
      assert.deepEqual(manifestPathSet(repoRoot), expected);
      const result = verifyMaterialized({ repoRoot, notesDir });
      assert.equal(result.total, expected.size);
      assert.equal(result.errors.filter(error => error.startsWith("dse/p2/")).length, 589);
      assert.equal(result.errors.filter(error => error.startsWith('practice/electives/crops/')).length, 159);
      await assert.rejects(fetchPublicCrops({ repoRoot, notesDir, sourceDir: join(tmp, "empty-source"), cacheDir: null, quiet: true }),
        /Source object missing/);
    }
    rmSync(join(site, "paper2db/metadata/p2/index.json"));
    assert.equal(validateManifest({ repoRoot: site }).ok, false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('Book 5 and Paper 1 resolve images under /qb/, not at the elective site path', () => {
  const notesDir = mkdtempSync(join(tmpdir(), 'bank-catalog-'));
  try {
    const data = join(notesDir, 'qb/data');
    mkdirSync(data, { recursive: true });
    const stem = 'practice/electives/crops/PHY16011101.webp';
    const banks = {
      'qb_book5.json': { images: { stem: [stem] } },
      'dse_mc.json': { hasCrop: true, image: stem },
      'dse_lq.json': { hasCrop: true, image: stem },
    };
    for (const [name, item] of Object.entries(banks)) {
      writeFileSync(join(data, name), JSON.stringify({ items: [item] }));
    }
    const { ok, errors } = validateManifest({ notesDir });
    assert.equal(ok, false);
    for (const name of Object.keys(banks)) {
      assert.ok(errors.some(error => error.includes(name) && error.includes(stem)), name);
    }
  } finally { rmSync(notesDir, { recursive: true, force: true }); }
});

test('elective catalog rejects the cached, unversioned Atomic World scan', () => {
  const notesDir = mkdtempSync(join(tmpdir(), 'paper2-catalog-'));
  try {
    const file = 'qb/data/electives.json';
    const catalog = JSON.parse(readFileSync(join(PAPER2NOTES_ROOT, 'notes', file)));
    const scan = catalog.dse.find(q => q.id === '2023-B-MC-2.1').crops[0];
    scan.path = 'dse/p2/E02/2023-B-MC-2.1-1.png';
    mkdirSync(join(notesDir, 'qb/data'), { recursive: true });
    writeFileSync(join(notesDir, file), JSON.stringify(catalog));
    const { errors } = validateManifest({ notesDir });
    assert.ok(errors.some(error => error.includes('Paper 2 catalog')));
  } finally { rmSync(notesDir, { recursive: true, force: true }); }
});

test('elective catalog cannot swap publisher owners or omit a reviewed supplement', () => {
  const notesDir = mkdtempSync(join(tmpdir(), 'publisher-catalog-'));
  try {
    const file = 'qb/data/electives.json';
    const catalog = JSON.parse(readFileSync(join(PAPER2NOTES_ROOT, 'notes', file)));
    const [first, second] = catalog.qb;
    [first.stem, second.stem] = [second.stem, first.stem];
    delete catalog.qb.find(q => q.supplement).supplement;
    mkdirSync(join(notesDir, 'qb/data'), { recursive: true });
    writeFileSync(join(notesDir, file), JSON.stringify(catalog));
    const { errors } = validateManifest({ notesDir });
    assert.ok(errors.includes(`Unexpected publisher image for ${first.id}:stem`));
    assert.ok(errors.includes('Publisher catalog is missing approved WebPs'));
  } finally { rmSync(notesDir, { recursive: true, force: true }); }
});

test("manifest validator rejects forbidden paths, broken arithmetic, and unsorted assets", () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-crops-invalid-"));
  try {
    const b1 = Buffer.from("sample-png-1");
    const e1 = entryForBytes("dse/mc/01/2012_q1.png", "dse-mc-crop", b1);
    for (const generation of [undefined, '0', '123']) {
      const other = entryForBytes('dse/mc/02/2012_q1.png', 'dse-mc-crop', b1);
      other.gcs_generation = generation;
      const { manifestPath } = makeSampleManifest(tmp, [e1, other]);
      const result = validateManifest({ repoRoot: tmp, manifestPath });
      assert.match(result.errors.join('\n'), generation === '123' ? /Conflicting object metadata/ : /invalid gcs_generation/);
    }
    const badPath = { ...e1, path: "paper2db/paper/mc/2012p1a.pdf", notes_path: "paper/mc/2012p1a.pdf" };
    const { manifestPath } = makeSampleManifest(tmp, [badPath]);
    const res = validateManifest({ repoRoot: tmp, manifestPath });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => /invalid or forbidden path/i.test(e)));

    const { manifest: mFmt, manifestPath: fmtPath } = makeSampleManifest(join(tmp, "bad-cat-fmt"), [e1]);
    mFmt.summary.by_category["dse-mc-crop"].formats = { png: 2, webp: 1 };
    writeFileSync(fmtPath, JSON.stringify(mFmt, null, 2) + "\n");
    const fmtRes = validateManifest({ repoRoot: tmp, manifestPath: fmtPath });
    assert.equal(fmtRes.ok, false);
    assert.ok(fmtRes.errors.some((e) => /by_category\.dse-mc-crop\.formats\.png/.test(e)));
    assert.ok(fmtRes.errors.some((e) => /by_category\.dse-mc-crop\.formats declares webp/.test(e)));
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

  const audit = auditAgainstStore({
    notesDir: join(PAPER2NOTES_ROOT, "notes"),
    root: REPO_ROOT,
  });
  const imageProblems = audit.problems.filter((p) => p.kind.startsWith("dse-slide-"));
  assert.deepEqual(imageProblems, []);
  assert.ok(audit.slides > 0);
  assert.ok(audit.keys > 0);
});

test("a derived SAP quiz key cannot pass the public quiz audit", () => {
  const tmp = mkdtempSync(join(tmpdir(), "sap-derived-key-"));
  try {
    const notesDir = join(tmp, "notes");
    const book = join(notesDir, "book5");
    mkdirSync(book, { recursive: true });
    writeFileSync(
      join(book, "sap.html"),
      '<article class="quiz-slide" hidden id="dse-mc-sap-35"><img src="dse/mc/26/sap_q35.png"></article>\n' +
        '<script src="quiz-data.js"></script>\n',
    );
    writeFileSync(
      join(book, "quiz-data.js"),
      'window.P2N_QUIZ = {\n  quizKeys: {"dse-mc-sap-35":{"option":"D"}},\n};\n',
    );
    const audit = auditAgainstStore({ notesDir, root: REPO_ROOT });
    const keyProblems = audit.problems.filter((p) => p.kind.startsWith("dse-mc-key-"));
    assert.deepEqual(keyProblems.map((p) => p.kind), ["dse-mc-key-unsupported"]);
    assert.match(keyProblems[0].detail, /dse-mc-sap-35/);
    assert.equal(audit.keys, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

function rewriteManifestFile(manifestPath, mutate) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  mutate(manifest);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}

function runFetcherCli(args, { cwd = REPO_ROOT } = {}) {
  try {
    const output = execFileSync(process.execPath, [join(REPO_ROOT, FETCHER_REL), ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, output };
  } catch (err) {
    return { status: err.status ?? 1, output: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
}

function plannedElectivesFixture(entry) {
  return {
    status: "stored-verified-in-gcs-pending-ui-wiring",
    totals: {
      present_in_gcs_derived_bucket: 1,
      missing_from_gcs_derived_bucket: 0,
      unique_encoded_objects: 1,
      stored_verified_bytes: entry.size,
    },
    electives: [
      {
        elective: "E01",
        authorized_question_context_parts: 1,
        present_in_gcs_derived_bucket: 1,
        missing_from_gcs_derived_bucket: 0,
      },
    ],
    items: [
      {
        source_id: "2012-A-MC-1.1",
        elective: "E01",
        role: "question",
        part: 1,
        image_rgb_sha256: "b".repeat(64),
        encoded_sha256: entry.sha256,
        gcs_key: entry.gcs_key,
        gcs_generation: entry.gcs_generation,
        md5: entry.md5,
        size: entry.size,
        format: "png",
        content_type: "image/png",
        delivery_status: "stored-verified-in-gcs",
      },
    ],
  };
}

test("fetch-public-crops CLI accepts the stored manifest and rejects drifted summary, Paper 2, and storage coverage fields", () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-crops-cli-"));
  try {
    const buf = Buffer.from("cli-fixture-png-bytes");
    const entry = entryForBytes("dse/mc/01/2012_q1.png", "dse-mc-crop", buf);
    const { manifestPath } = makeSampleManifest(tmp, [entry]);
    const base = JSON.parse(readFileSync(manifestPath, "utf8"));
    let caseNo = 0;
    const check = (mutate) => {
      const copy = structuredClone(base);
      if (mutate) mutate(copy);
      caseNo += 1;
      const casePath = join(tmp, `case-${caseNo}.json`);
      writeFileSync(casePath, JSON.stringify(copy, null, 2));
      return validateManifest({ repoRoot: tmp, manifestPath: casePath });
    };
    const messages = (res) => res.errors.join("\n");

    assert.deepEqual(check().errors, []);

    const planned = check((m) => {
      m.planned_electives = plannedElectivesFixture(entry);
    });
    assert.deepEqual(planned.errors, []);

    const coverage = check((m) => {
      m.planned_electives = plannedElectivesFixture(entry);
      m.storage_coverage = {
        public_website_build_unique_objects: 1,
        non_published_storage_only_unique_objects: 1,
        derived_bucket_total_objects: 2,
      };
      m.excluded_inventory = { unpublished_qb_staging: { staging_only_unique_hashes: 0 } };
    });
    assert.deepEqual(coverage.errors, []);

    assert.match(messages(check((m) => { m.summary.deduplicated_paths += 1; })), /summary\.deduplicated_paths/);
    assert.match(messages(check((m) => { m.summary.by_format.png.bytes += 1; })), /summary\.by_format\.png/);
    assert.match(
      messages(check((m) => { m.summary.by_format.webp = { paths: 1, unique_objects: 1, bytes: 1 }; })),
      /summary\.by_format declares webp/,
    );
    assert.match(
      messages(check((m) => {
        m.planned_electives = plannedElectivesFixture(entry);
        m.planned_electives.totals.present_in_gcs_derived_bucket = 0;
      })),
      /planned_electives\.totals\.present_in_gcs_derived_bucket/,
    );
    assert.match(
      messages(check((m) => {
        m.planned_electives = plannedElectivesFixture(entry);
        m.planned_electives.electives[0].present_in_gcs_derived_bucket = 0;
      })),
      /planned_electives E01 present_in_gcs_derived_bucket/,
    );
    assert.match(
      messages(check((m) => {
        m.planned_electives = plannedElectivesFixture(entry);
        m.planned_electives.items[0].gcs_key = `v1/sha256/${"c".repeat(64)}`;
      })),
      /gcs_key/,
    );
    assert.match(
      messages(check((m) => {
        m.planned_electives = plannedElectivesFixture(entry);
        m.planned_electives.items[0].content_type = "image/jpeg";
      })),
      /content_type .* does not match format/,
    );
    assert.match(
      messages(check((m) => {
        m.planned_electives = plannedElectivesFixture(entry);
        m.planned_electives.items[0].delivery_status = "pending-upload";
      })),
      /pending-upload but claims an encoded GCS object/,
    );
    assert.match(
      messages(check((m) => {
        m.planned_electives = plannedElectivesFixture(entry);
        m.planned_electives.items[0].elective = "E09";
      })),
      /undeclared elective/,
    );
    assert.match(
      messages(check((m) => {
        m.planned_electives = plannedElectivesFixture(entry);
        m.storage_coverage = {
          public_website_build_unique_objects: 1,
          non_published_storage_only_unique_objects: 1,
          derived_bucket_total_objects: 3,
        };
        m.excluded_inventory = { unpublished_qb_staging: { staging_only_unique_hashes: 0 } };
      })),
      /storage_coverage\.derived_bucket_total_objects/,
    );

    const cli = runFetcherCli(["--check-manifest", "--repo-root", tmp, "--manifest", manifestPath]);
    assert.equal(cli.status, 0, cli.output);
    assert.match(cli.output, /manifest OK/);

    const unknownFlag = runFetcherCli(["--category", "dse-mc-crop"]);
    assert.equal(unknownFlag.status, 1);
    assert.match(unknownFlag.output, /Unknown argument: --category/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("verify-only CLI rejects a manifest whose assets[] is absent, empty, or not an array instead of verifying nothing", () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-crops-verify-"));
  try {
    const buf = Buffer.from("verify-only-fixture-png-bytes");
    const entry = entryForBytes("dse/mc/01/2012_q1.png", "dse-mc-crop", buf);
    const { manifestPath } = makeSampleManifest(tmp, [entry]);
    const notesDir = join(tmp, "notes");
    const materialized = join(notesDir, ...entry.notes_path.split("/"));
    mkdirSync(dirname(materialized), { recursive: true });
    writeFileSync(materialized, buf);

    const healthy = runFetcherCli([
      "--verify-only",
      "--repo-root",
      tmp,
      "--manifest",
      manifestPath,
      "--notes-dir",
      notesDir,
    ]);
    assert.equal(healthy.status, 0, healthy.output);
    assert.match(healthy.output, /verify OK: 1\/1/);

    const base = JSON.parse(readFileSync(manifestPath, "utf8"));
    const cases = [
      ["missing", (m) => delete m.assets],
      ["empty", (m) => {
        m.assets = [];
      }],
      ["non-array", (m) => {
        m.assets = "not-an-array";
      }],
    ];
    for (const [label, mutate] of cases) {
      const copy = structuredClone(base);
      mutate(copy);
      const brokenPath = join(tmp, `verify-${label}.json`);
      writeFileSync(brokenPath, JSON.stringify(copy, null, 2));
      const res = runFetcherCli([
        "--verify-only",
        "--repo-root",
        tmp,
        "--manifest",
        brokenPath,
        "--notes-dir",
        notesDir,
      ]);
      assert.equal(res.status, 1, `${label}: ${res.output}`);
      assert.match(res.output, /assets\[\] must be a non-empty array/, label);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

function parseDeployWorkflow(text) {
  const triggerPaths = [];
  const steps = [];
  let section = null;
  let sectionIndent = 0;
  let step = null;
  let mode = null;
  let modeIndent = 0;
  const unquote = (value) => value.trim().replace(/^["']|["']$/g, "");
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || /^\s*#/.test(raw)) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (line === "paths:" || line === "steps:") {
      section = line === "paths:" ? "paths" : "steps";
      sectionIndent = indent;
      continue;
    }
    if (section === "paths") {
      if (indent <= sectionIndent) section = null;
      else if (line.startsWith("- ")) {
        triggerPaths.push(unquote(line.slice(2)));
        continue;
      }
    }
    if (section === "steps") {
      if (indent <= sectionIndent) {
        section = null;
      } else if (line.startsWith("- ")) {
        if (step) steps.push(step);
        step = { keys: {}, run: [], env: {} };
        mode = null;
        const m = line.slice(2).match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
        if (m) step.keys[m[1]] = unquote(m[2]);
        continue;
      } else if (step) {
        if (mode === "run" && indent > modeIndent) {
          step.run.push(line);
          continue;
        }
        if (mode === "env" && indent > modeIndent) {
          const m = line.match(/^([\w-]+):\s*(.*)$/);
          if (!m) throw new Error(`Unparsed workflow env line: ${raw}`);
          step.env[m[1]] = unquote(m[2]);
          continue;
        }
        const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
        if (!m) throw new Error(`Unparsed workflow line: ${raw}`);
        const [, key, value] = m;
        mode = null;
        if (key === "env" && value === "") {
          mode = "env";
          modeIndent = indent;
        } else if (key === "run" && value === "|") {
          mode = "run";
          modeIndent = indent;
        } else if (key === "run") {
          step.run.push(value);
        } else {
          step.keys[key] = unquote(value);
        }
      }
    }
  }
  if (step) steps.push(step);
  return { triggerPaths, steps };
}

test("workflow supplies verified crops to deployment and stops on an invalid manifest", () => {
  const workflow = readFileSync(join(REPO_ROOT, ".github/workflows/deploy-notes.yml"), "utf8");
  const { triggerPaths, steps } = parseDeployWorkflow(workflow);
  assert.ok(triggerPaths.includes("paper2notes/assets/public-crops.manifest.json"));
  assert.ok(triggerPaths.includes("paper2notes/scripts/build/fetch-public-crops.mjs"));

  const checkout = steps.findIndex(s => s.keys.uses === "actions/checkout@v4");
  assert.ok(checkout >= 0 && checkout < steps.findIndex(s => s.run.length), "checkout must precede the workflow commands");

  const tmp = mkdtempSync(join(tmpdir(), "p2e-workflow-"));
  try {
    const p2n = join(tmp, "paper2notes");
    copyFetcherFixture(p2n);
    const bytes = Buffer.from("workflow-fixture-bytes");
    const entry = entryForBytes("dse/mc/01/2014_q1.png", "dse-mc-crop", bytes);
    const { manifestPath } = makeSampleManifest(join(p2n, "assets"), [entry]);
    const cache = join(tmp, "cache");
    const cached = join(cache, entry.gcs_key);
    mkdirSync(dirname(cached), { recursive: true });
    writeFileSync(cached, bytes);
    mkdirSync(join(p2n, "notes"));
    mkdirSync(join(p2n, "deploy/cloudrun"), { recursive: true });
    const deployed = join(tmp, "deployed.png");
    writeStub(join(p2n, "deploy/cloudrun/deploy.sh"), `test "$P2E_SKIP_CROP_FETCH" = 1 && cp ${entry.path} deployed.png`);
    const run = () => {
      for (const step of steps) {
        if (!step.run.length) continue;
        const env = { PATH: `${dirname(process.execPath)}:/bin:/usr/bin`, HOME: tmp, P2E_CROP_CACHE_DIR: cache, ...step.env };
        execFileSync("bash", ["-e", "-c", step.run.join("\n")], { cwd: tmp, env, stdio: "pipe" });
        if (existsSync(deployed)) break;
      }
    };
    run();
    assert.deepEqual(readFileSync(deployed), bytes);
    rmSync(deployed);
    rewriteManifestFile(manifestPath, m => { m.summary.total_paths = 99; });
    assert.throws(run, /total_paths/);
    assert.equal(existsSync(deployed), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

function parseDockerfile(text) {
  const instructions = [];
  let buffer = "";
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*#/.test(raw) || !raw.trim()) continue;
    const continued = /\\\s*$/.test(raw);
    buffer += (buffer ? " " : "") + raw.replace(/\\\s*$/, "").trim();
    if (continued) continue;
    const m = buffer.match(/^([A-Za-z]+)\s+([\s\S]*)$/);
    if (!m) throw new Error(`Unparsed Dockerfile instruction: ${buffer}`);
    instructions.push({ cmd: m[1].toUpperCase(), args: m[2].trim() });
    buffer = "";
  }
  const stages = [];
  for (const instruction of instructions) {
    if (instruction.cmd === "FROM") stages.push({ base: instruction.args, instructions: [] });
    else stages[stages.length - 1].instructions.push(instruction);
  }
  return stages;
}

test("Cloud Run image copies the crop manifest into the build and one notes tree into nginx", () => {
  const stages = parseDockerfile(readFileSync(join(PAPER2NOTES_ROOT, "deploy/cloudrun/Dockerfile"), "utf8"));
  assert.ok(stages.length >= 2, "Dockerfile must keep a build stage and a runtime stage");

  const copies = stage => stage.instructions.filter(i => i.cmd === "COPY").flatMap(i => {
    const args = i.args.split(/\s+/).filter(arg => !arg.startsWith("--"));
    const destination = args.pop().replace(/\/$/, "");
    return args.map(source => ({ source: source.replace(/\/$/, ""), destination }));
  });
  assert.ok(copies(stages[0]).some(copy => copy.source === "paper2notes/assets/public-crops.manifest.json"));
  const runtime = copies(stages.at(-1));
  assert.deepEqual(runtime.filter(copy => copy.destination === "/usr/share/nginx/html"), [
    { source: "/site/notes", destination: "/usr/share/nginx/html" },
  ]);
  assert.ok(runtime.every(copy => !copy.source.split("/").includes("dse") && !copy.destination.split("/").includes("dse")));
});

function writeStub(path, body) {
  writeFileSync(path, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

test("deploy.sh hash-verifies materialized crops before building and aborts when a listed crop is missing", () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-deploy-"));
  try {
    const p2n = join(tmp, "paper2notes");
    const notes = join(p2n, "notes");
    mkdirSync(join(notes, "book5"), { recursive: true });
    copyFetcherFixture(p2n);
    mkdirSync(join(p2n, "deploy", "cloudrun"), { recursive: true });

    const crop = Buffer.from("deploy-fixture-dse-mc-png");
    const entry = entryForBytes("dse/mc/25/2022_q31.png", "dse-mc-crop", crop);
    makeSampleManifest(join(p2n, "assets"), [entry]);
    writeFileSync(join(p2n, "scripts", "build-books.mjs"), "process.exit(0);\n");
    writeFileSync(
      join(p2n, "deploy", "cloudrun", "deploy.sh"),
      readFileSync(join(PAPER2NOTES_ROOT, "deploy", "cloudrun", "deploy.sh")),
    );
    const cropPath = join(notes, "dse/mc/25/2022_q31.png");
    mkdirSync(dirname(cropPath), { recursive: true });
    writeFileSync(cropPath, crop);

    const logPath = join(tmp, "calls.log");
    const bin = join(tmp, "bin");
    mkdirSync(bin, { recursive: true });
    writeStub(join(bin, "docker"), `echo "docker $*" >> "${logPath}"`);
    writeStub(
      join(bin, "gcloud"),
      `echo "gcloud $*" >> "${logPath}"\nif [ "$1" = "run" ] && [ "$2" = "services" ]; then echo "https://example.test"; fi`,
    );
    writeStub(join(bin, "curl"), `echo "curl $*" >> "${logPath}"`);

    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      // A repository-local TMPDIR must not let the fixture discover the real
      // checkout, verify its assets or inject test footers into student pages.
      GIT_CEILING_DIRECTORIES: tmp,
      P2E_SKIP_CROP_FETCH: "1",
      GCP_PROJECT_ID: "fixture-project",
      GCP_REGION: "fixture-region",
      GCP_RUN_SERVICE: "fixture-service",
      GCP_AR_REPOSITORY: "fixture-repo",
    };
    const deployScript = join(p2n, "deploy/cloudrun/deploy.sh");

    execFileSync("bash", [deployScript], { cwd: tmp, env, stdio: "pipe" });
    const calls = readFileSync(logPath, "utf8").trim().split("\n");
    const buildAt = calls.findIndex((c) => c.startsWith("docker build"));
    const firstCurl = calls.findIndex((c) => c.startsWith("curl "));
    assert.ok(buildAt >= 0, `deploy.sh must build the image: ${calls.join(" | ")}`);
    assert.ok(firstCurl > buildAt, "smoke checks must run after the rollout");
    assert.ok(calls.some((c) => c.includes("/dse/mc/25/2022_q31.png")));

    rmSync(logPath);
    writeFileSync(cropPath, Buffer.from("tampered-but-same-size-bytes".padEnd(crop.length, ".")));
    let aborted = false;
    try {
      execFileSync("bash", [deployScript], { cwd: tmp, env, stdio: "pipe" });
    } catch {
      aborted = true;
    }
    assert.equal(aborted, true, "deploy.sh must refuse to build when a listed crop fails hash verification");
    const tamperedCalls = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
    assert.equal(tamperedCalls.trim(), "", "no docker/gcloud/curl call may run after a failed crop verification");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
