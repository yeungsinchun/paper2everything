import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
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
  assert.equal(manifest.planned_electives.totals.present_in_gcs_derived_bucket, 589);
  assert.equal(manifest.planned_electives.totals.missing_from_gcs_derived_bucket, 0);
  assert.equal(manifest.planned_electives.totals.unique_encoded_objects, 589);
  assert.equal(manifest.planned_electives.totals.stored_verified_bytes, 129926154);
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
  assert.equal(manifest.storage_coverage.derived_bucket_total_objects, 11089);
  assert.equal(manifest.storage_coverage.non_published_storage_only_unique_objects, 8752);
  assert.equal(res.delivery.length, 2345);
  assert.equal(new Set(res.delivery.map(a => a.sha256)).size, 2337);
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

test("paper2notes and Docker roots validate the same approved crops as the repository root", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "p2e-crop-roots-"));
  try {
    const site = join(tmp, "site");
    cpSync(resolveManifestPath(REPO_ROOT), join(site, "assets/public-crops.manifest.json"));
    cpSync(join(REPO_ROOT, "paper2db/metadata/p2"), join(site, "paper2db/metadata/p2"), { recursive: true });
    const expected = manifestPathSet(REPO_ROOT);
    assert.equal(expected.size, 2345);
    const notesDir = join(tmp, "empty-notes");
    for (const repoRoot of [PAPER2NOTES_ROOT, site]) {
      const check = runFetcherCli(["--repo-root", repoRoot, "--check-manifest"]);
      assert.equal(check.status, 0, check.output);
      assert.deepEqual(manifestPathSet(repoRoot), expected);
      const result = verifyMaterialized({ repoRoot, notesDir });
      assert.equal(result.total, expected.size);
      assert.equal(result.errors.filter(error => error.startsWith("dse/p2/")).length, 589);
      await assert.rejects(fetchPublicCrops({ repoRoot, notesDir, sourceDir: join(tmp, "empty-source"), cacheDir: null, quiet: true }),
        /Source object missing/);
    }
    rmSync(join(site, "paper2db/metadata/p2/index.json"));
    assert.equal(validateManifest({ repoRoot: site }).ok, false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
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

function tokenizeNginx(text) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|([{};])|([^\s{};]+)/g;
  const stripped = text.replace(/(^|\s)#.*$/gm, "$1");
  let m;
  while ((m = re.exec(stripped))) tokens.push(m[1] ?? m[2] ?? m[3] ?? m[4]);
  return tokens;
}

function parseNginxBlock(tokens, start = 0) {
  const nodes = [];
  let words = [];
  let i = start;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token === ";") {
      nodes.push({ directive: words, children: null });
      words = [];
      i += 1;
    } else if (token === "{") {
      const inner = parseNginxBlock(tokens, i + 1);
      nodes.push({ directive: words, children: inner.nodes });
      words = [];
      i = inner.next;
    } else if (token === "}") {
      return { nodes, next: i + 1 };
    } else {
      words.push(token);
      i += 1;
    }
  }
  return { nodes, next: i };
}

function nginxLocations(confText) {
  const { nodes } = parseNginxBlock(tokenizeNginx(confText));
  const server = nodes.find((n) => n.directive[0] === "server" && n.children);
  assert.ok(server, "nginx.conf must define a server block");
  return server.children
    .filter((n) => n.directive[0] === "location")
    .map((node) => {
      const [, ...rest] = node.directive;
      const mod = rest.length > 1 ? rest[0] : null;
      const pattern = rest.length > 1 ? rest[1] : rest[0];
      const location = { mod, pattern, re: null, isPrefix: true, directives: node.children ?? [] };
      if (mod === "~" || mod === "~*") {
        location.re = new RegExp(pattern, mod === "~*" ? "i" : "");
        location.isPrefix = false;
      }
      return location;
    });
}

function matchNginxLocation(locations, uri) {
  let best = null;
  for (const loc of locations) {
    if (loc.mod === "=" && loc.pattern === uri) return loc;
    if (loc.isPrefix && (loc.mod === null || loc.mod === "^~") && uri.startsWith(loc.pattern)) {
      if (!best || loc.pattern.length > best.pattern.length) best = loc;
    }
  }
  if (best && best.mod === "^~") return best;
  for (const loc of locations) {
    if (loc.re && loc.re.test(uri)) return loc;
  }
  return best;
}

const IGNORED_NGINX_DIRECTIVES = new Set([
  "absolute_redirect",
  "expires",
  "gzip",
  "gzip_min_length",
  "gzip_types",
  "index",
  "listen",
  "root",
  "server_name",
]);

function resolveNginxRequest(locations, uri, depth = 0) {
  assert.ok(depth < 8, `nginx rewrite loop while resolving ${uri}`);
  const location = matchNginxLocation(locations, uri);
  assert.ok(location, `nginx.conf has no location matching ${uri}`);
  const headers = {};
  for (const node of location.directives) {
    const [name, ...args] = node.directive;
    if (name === "rewrite") {
      const [pattern, replacement, flag] = args;
      const re = new RegExp(pattern);
      if (re.test(uri)) {
        const target = uri.replace(re, replacement);
        if (flag === "last" || flag === "break") return resolveNginxRequest(locations, target, depth + 1);
        return { location, uri: target, headers };
      }
    } else if (name === "types") {
      const extension = uri.split(".").at(-1);
      for (const { directive: [mime, ...extensions] } of node.children) {
        if (extensions.includes(extension)) headers["Content-Type"] = mime;
      }
    } else if (name === "add_header") {
      headers[args[0]] = args[1];
    } else if (name !== "try_files" && !IGNORED_NGINX_DIRECTIVES.has(name)) {
      assert.fail(`unsupported nginx directive ${name} in ${location.pattern}`);
    }
  }
  return { location, uri, headers };
}

function collectServedCropUrls(notesDir) {
  const urls = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "_local" || entry.name === "_source") continue;
        walk(full);
      } else if (entry.name.endsWith(".html")) {
        const pageUrl = `/${relative(notesDir, full).split(/[\\/]/).join("/")}`;
        const html = readFileSync(full, "utf8");
        for (const m of html.matchAll(/(?:\.\.\/)*(?:book\d+\/)?_local\/dse\/[^"'\s)>#?]+/g)) {
          urls.add(new URL(m[0], `http://site${pageUrl}`).pathname);
        }
      }
    }
  };
  walk(notesDir);
  return urls;
}

test("nginx serves both practice modules as JavaScript", () => {
  const locations = nginxLocations(readFileSync(join(PAPER2NOTES_ROOT, "deploy/cloudrun/nginx.conf"), "utf8"));
  for (const uri of ["/js/book-practice.mjs", "/js/book-practice-data.mjs"]) {
    const resolved = resolveNginxRequest(locations, uri);
    assert.equal(resolved.uri, uri);
    assert.ok(existsSync(join(PAPER2NOTES_ROOT, "notes", resolved.uri)));
    assert.equal(resolved.headers["Content-Type"], "application/javascript");
  }
});

test("nginx.conf rewrites every published page crop URL onto the single dse tree and caches only assets", () => {
  const locations = nginxLocations(readFileSync(join(PAPER2NOTES_ROOT, "deploy/cloudrun/nginx.conf"), "utf8"));
  const manifestPaths = manifestPathSet(REPO_ROOT);
  const servedUrls = collectServedCropUrls(join(PAPER2NOTES_ROOT, "notes"));
  assert.ok(servedUrls.size >= 500, `expected the books to reference crops, found ${servedUrls.size}`);

  let manifestBacked = 0;
  for (const url of servedUrls) {
    const resolved = resolveNginxRequest(locations, url);
    const expected = `/dse/${url.replace(/^\/(?:book\d+\/)?_local\/dse\//, "")}`;
    assert.equal(resolved.uri, expected, `${url} must be served from the dse tree`);
    if (!manifestPaths.has(`paper2notes/notes${resolved.uri}`)) continue;
    manifestBacked += 1;
    assert.equal(resolved.headers["Cache-Control"], "public, max-age=604800", `cache header for ${resolved.uri}`);
  }
  assert.ok(manifestBacked >= 400, `expected most published crops to resolve, got ${manifestBacked}`);

  const canonical = resolveNginxRequest(locations, "/dse/mc/01/2026_q2.png");
  assert.equal(canonical.uri, "/dse/mc/01/2026_q2.png");
  assert.equal(canonical.headers["Cache-Control"], "public, max-age=604800");
  assert.ok(manifestPaths.has("paper2notes/notes/dse/mc/01/2026_q2.png"));

  const qbCrop = resolveNginxRequest(locations, "/qb/crops/dse-mc/2012_q1.webp");
  assert.equal(qbCrop.headers["Cache-Control"], "public, max-age=604800");
  assert.ok(manifestPaths.has("paper2notes/notes/qb/crops/dse-mc/2012_q1.webp"));

  const availability = resolveNginxRequest(locations, "/dse/availability.json");
  assert.equal(availability.headers["Cache-Control"], undefined);
  assert.ok(existsSync(join(PAPER2NOTES_ROOT, "notes/dse/availability.json")));

  const qbIndex = resolveNginxRequest(locations, "/qb/index.html");
  assert.equal(qbIndex.headers["Cache-Control"], undefined);
  assert.ok(existsSync(join(PAPER2NOTES_ROOT, "notes/qb/index.html")));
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
