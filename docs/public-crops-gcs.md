# Public Crops Delivery via GCS (Cloud Run Build-Time Baking)

Published HKDSE MC/LQ crops, compiled section topic PDFs, and `/qb/` crops are no longer committed as binary blobs in Git. Instead, Git tracks a deterministic SHA-256 manifest, and the GitHub Actions / Cloud Run build fetches and hash-verifies each approved website object from the single private derived GCS bucket in `paper2notes-site` before baking the static nginx image.

## Storage Model and Access Boundary

| Item | Value |
|---|---|
| Storage model | Single deduplicated private derived-crop collection (`p2e-derived-152505675251`) — no separate staging/published buckets or managed folders |
| GCP project | `paper2notes-site` (`152505675251`) |
| Bucket | `p2e-derived-152505675251` (`us-central1`, Uniform Bucket-Level Access, Public Access Prevention enforced) |
| Object key format | `v1/sha256/<64-hex-sha256>` (encoded raw file bytes SHA-256, generation-pinned in manifest) |
| Build/CI identity | `paper2notes-deployer@paper2notes-site.iam.gserviceaccount.com` via GitHub Actions Workload Identity Federation (already holds `roles/storage.objectViewer` on `p2e-derived-152505675251`) |
| Runtime identity | `paper2notes-runtime@paper2notes-site.iam.gserviceaccount.com` (zero IAM roles; nginx serves static files baked into the container) |
| Manifest | `paper2notes/assets/public-crops.manifest.json` (schema `paper2notes.public-crops-manifest.v1`) |
| Fetcher / verifier | `paper2notes/scripts/build/fetch-public-crops.mjs` |

No live IAM change, separate managed folder, bucket modification, cloud deletion, or Git history rewrite is performed or proposed by this migration. Existing private bucket access and all current stored objects are preserved; website build delivery is gated strictly by the approved `assets[]` list in `public-crops.manifest.json`.

## Storage Coverage vs Approved Public Website Build

Storage coverage in `p2e-derived-152505675251` (11,089 verified unique objects) is explicitly separated from website build publication (`assets[]`, 1,756 paths / 1,748 unique objects):

- **Approved public website build (`assets[]`):** ONLY currently published DSE Paper I MC/LQ crops, currently linked compiled topic PDFs, and currently published `/qb/` crops (`QB_501–503` + DSE MC/LQ). Every entry carries topic classification (`topics[]`) and stable source identity (`source_identity`).
- **Private storage only (NOT baked into the public website):** 9,341 additional unique objects remain in the single private bucket and are never inferred as approved for website publication: 8,752 unpublished publisher QB bank / staging objects, plus the 589 stored Paper 2 E01–E04 question and context parts whose website wiring is owned by `fm/p2e-elective-exam-practice-i1-clean`.

### Live Bucket Census (2026-12-11 UTC)

The 11,089 objects above stay as the historical migration snapshot. A later census of the same bucket counts 11,207 unique objects. The approved website build is unchanged at 1,748 unique objects, and 9,459 objects are private-only.

- **Private catalog repairs (+74 objects, 1,858,287 bytes):** the 72 `dse-mc/crops/sap/*` question images for the sample paper plus `qb/crops/PHY15013104.png` and its answer crop. `paper2db/metadata/qb-catalog/crop-sha256.json` records all 74 fingerprints.
- **Private Paper 2 marking-scheme image parts (+44 objects, 17,161,490 bytes):** image parts for 42 marking-scheme sets, added after the migration snapshot. The 14 verified E02 schemes remain excluded. This census counts the stored parts only; it does not record scheme provenance.

Each added object was created create-only and verified by full generation-pinned readback of its bytes, SHA-256, size and MD5. These additions change no retention policy and no public manifest or allowlist entry.

### Approved Website Build Inventory by Category

Every one of the 1,756 materialized paths (1,748 unique SHA-256 objects; 8 cross-section LQ PNGs share identical content hashes and are downloaded once) maps to a read-back verified object already stored in `p2e-derived-152505675251`:

| Category | Paths | Unique objects | Format(s) | Materialized size | Active consumer |
|---|---:|---:|---|---:|---|
| `dse-mc-crop` | 250 | 250 | PNG | 14.16 MB | Books 1, 3, 4, 5 DSE decks (`_local/dse/mc/**`) |
| `dse-lq-crop` | 151 | 143 | PNG | 209.83 MB | Books 1, 3, 4, 5 DSE decks (`_local/dse/lq/**`) |
| `dse-compiled-pdf` | 46 | 46 | PDF | 52.76 MB | Books 1–5 Export PDF links (`combined.pdf` and subsection PDFs) |
| `qb-dse-mc-crop` | 537 | 537 | WebP | 12.80 MB | `/qb/` (`notes/qb/data/dse_mc.json`) |
| `qb-dse-lq-crop` | 170 | 170 | 169 WebP, 1 PNG (`2012-q7.png`) | 95.38 MB | `/qb/` (`notes/qb/data/dse_lq.json`) |
| `qb-dse-lq-ans-crop` | 112 | 112 | WebP | 10.09 MB | `paper2notes/scripts/audit/dse.mjs` |
| `qb-publisher-crop` | 490 | 490 | 489 WebP, 1 PNG (`PHY15013103.ans.png`) | 14.85 MB | `/qb/` (`notes/qb/data/qb_book5.json`, Book 5 `QB_501–503` only) |
| **Total** | **1,756** | **1,748** | **46 PDF, 403 PNG, 1,307 WebP** | **409.87 MB** (381.04 MB unique) | All current published pages & `/qb/` |

### Complete QB Book Inventory (Storage Coverage vs Website Publication)

All **46 QB banks** (7,694 PNG files: 3,847 question + 3,847 answer crops, 266.51 MB) are already verified in `p2e-derived-152505675251`, while **only Book 5 (`QB_501`, `QB_502`, `QB_503` — 490 WebP/PNG files)** is currently published to `/qb/`. The other 43 banks (7,202 PNG files) stay private in storage and are NOT published to the website without explicit authorization:

| Book | Banks | Stored files (Q + Ans) | Stored size | Published in website build? |
|---|---:|---:|---:|---|
| Book 1 (`QB_101–105`) | 5 | 820 (410 + 410) | 31.14 MB | No (storage only) |
| Book 2 (`QB_201–210`) | 10 | 1,746 (873 + 873) | 60.06 MB | No (storage only) |
| Book 3A (`QB_3A01–3A03`) | 3 | 610 (305 + 305) | 25.07 MB | No (storage only) |
| Book 3B (`QB_3B04–3B07`) | 4 | 800 (400 + 400) | 28.11 MB | No (storage only) |
| Book 4 (`QB_401–408`) | 8 | 1,524 (762 + 762) | 52.66 MB | No (storage only) |
| **Book 5 (`QB_501–503`)** | **3** | **492 (246 + 246)** | **14.94 MB** (14.85 MB WebP/PNG published) | **Yes (`QB_501`, `QB_502`, `QB_503`; 490 of 492 files published)** |
| Book E1 (`QB_E101–E103`) | 3 | 414 (207 + 207) | 12.28 MB | No (storage only) |
| Book E2 (`QB_E201–E203`) | 3 | 498 (249 + 249) | 16.29 MB | No (storage only) |
| Book E3 (`QB_E301–E304`) | 4 | 414 (207 + 207) | 13.77 MB | No (storage only) |
| Book E4 (`QB_E401–E403`) | 3 | 376 (188 + 188) | 12.19 MB | No (storage only) |
| **Total** | **46** | **7,694 (3,847 + 3,847)** | **266.51 MB** | **3 of 46 banks published (490 files)** |

### Format and Duplicate Preservation

- **PNG vs WebP overlap:** 247 DSE MC stems and 141 DSE LQ stems appear as PNG under `notes/dse/` (hardcoded by Book 1/3/4/5 lesson decks) and as WebP under `notes/qb/crops/` (referenced by `notes/qb/data/*.json`). Both distinct format variants stay preserved in storage and build delivery until consumer migration and visual deduplication equivalence are proven.
- **Compiled topic PDFs (`dse-compiled-pdf`):** All 46 compiled topic PDFs (52.76 MB) are actively linked from published Books 1–5 HTML pages (`Export PDF` buttons) and are distinct from private source exam PDFs. They are isolated in category `dse-compiled-pdf`.

## Excluded Inventory and Retention Recommendation

No excluded asset is placed in `assets[]`, baked into the Cloud Run image, or deleted from GCS:

| Excluded group | Location | Count | GCS bucket | Status & retention recommendation |
|---|---|---:|---|---|
| Publisher QB originals | `paper2db/qb/`, `paper2db/qb-pdf/` (gitignored) | 0 tracked, 0 in GCS | None | Already absent from Git and GCS; keep local-only. |
| Private DSE source exam PDFs | `paper2db/paper/{mc,lq,ans}/*.pdf` | 63 files (63 unique) | `p2e-originals-152505675251` | Preserved in place; never bake into public image. Retain in private originals bucket unless explicitly approved for disposal. |
| Unpublished QB / DSE staging | `paper2db/qb-web-ui-staging/**` | 9,498 binary paths (9,103 unique: 277 shared with public build, 8,826 storage-only) | `p2e-derived-152505675251` | Preserved in the private derived bucket. A read-only comparison verified object names, byte lengths and MD5 for the removed Git crops. See [local crop staging](../paper2db/README.md#local-crop-staging) for catalog retention and fetching. Do not add private staging crops to the website manifest. No objects are deleted. |

## Paper 2 Electives (E01–E04 / PR #177) Delivery Contract

Merged metadata in `paper2db/metadata/p2/index.json` (PR https://github.com/yeungsinchun/paper2everything/pull/177, commit `f0742df2046186ce159ce342c12611c9a938c145`) records **576 questions** (512 MC, 64 LQ) and **603 verified decoded RGB hashes**, split strictly as:

- **589 authorized question/context image parts** (`150 E01 + 145 E02 + 146 E03 + 148 E04 = 589`: 584 question parts + 5 shared contexts), recorded verbatim in `planned_electives.items[]` with stable `source_id`, `canonical_id`, `part` order, `topic` (including `2018-B-MC-2.8` preserved as `unclassified`), `width`, `height`, and decoded RGB hash `image_rgb_sha256`.
- **14 excluded Atomic World (E02) LQ marking-scheme crops**, recorded separately under `planned_electives.excluded_marking_schemes` with `approved_for_public_delivery: false` (preserved privately unless separately approved).

Key contract invariants enforced by `fetch-public-crops.mjs --check-manifest`:
- **Decoded RGB vs encoded-object hash distinction:** `image_rgb_sha256` hashes decoded RGB pixels; GCS object keys `v1/sha256/<encoded_sha256>` hash raw encoded file bytes. Both identities are recorded separately, and every stored item also carries `md5`, `size`, `format`, `content_type`, and `gcs_generation`.
- **Storage status:** all 589 authorized Paper 2 question/context PNG parts (129,926,154 bytes) are stored create-only (`ifGenerationMatch=0`) in `p2e-derived-152505675251` under `v1/sha256/<encoded_sha256>`, and each was read back generation-pinned and verified against both hashes. `planned_electives.totals.present_in_gcs_derived_bucket` is 589 and `missing_from_gcs_derived_bucket` is 0. The 14 excluded E02 marking-scheme crops were not uploaded (`planned_electives.excluded_marking_schemes.approved_for_public_delivery: false`).
- **Website build boundary:** stored Paper 2 parts are NOT in `assets[]`, so they never enter the Cloud Run image until the Book 6–9 consumers land.
- **Consumer ownership:** Branch `fm/p2e-elective-exam-practice-i1-clean` owns Book 6–9 decks, electives catalog, and `/qb/` elective views. This PR avoids duplicating those consumers or modifying Book 6–9 layout pages or `paper2db/metadata/p2/`.

## Build, Local Preview, and Verification

### CI / Cloud Run Build

1. `.github/workflows/deploy-notes.yml` authenticates as `paper2notes-deployer` via WIF and runs:
   ```bash
   node paper2notes/scripts/build/fetch-public-crops.mjs --check-manifest
   node paper2notes/scripts/build/fetch-public-crops.mjs
   ```
   It then runs `deploy.sh` with `P2E_SKIP_CROP_FETCH=1`, which re-checks the manifest and verifies the
   fetched files (`--check-manifest --verify-only`) instead of downloading them a second time. Without that
   variable `deploy.sh` performs both steps itself, so a manual deploy needs no separate fetch.
2. `fetch-public-crops.mjs` downloads each missing unique `sha256` once with generation pinning (`?alt=media&generation=<id>`), verifies exact byte length, SHA-256, and MD5, and atomically writes all 1,756 approved website paths under `paper2notes/notes/dse/` and `paper2notes/notes/qb/crops/` (both gitignored).
3. `paper2notes/deploy/cloudrun/Dockerfile` runs `fetch-public-crops.mjs --verify-only` in its Node build stage before compiling books and copying only `/site/notes/` into the unprivileged nginx stage (no manifest, scripts, or credentials enter the runtime image).
4. `nginx.conf` serves **one single physical `/usr/share/nginx/html/dse/` tree** by internally rewriting `/_local/dse/*` and `/book<N>/_local/dse/*` to `/dse/$1` (`last`), and serves `/dse/` and `/qb/crops/` image/PDF responses with `Cache-Control: public, max-age=604800` (`expires 7d`). Eliminating the prior 4× `cp -r` duplication in `Dockerfile` removes **1,076.85 MB** compressed from the Cloud Run image (reducing compressed image size from **1,502.22 MB** measured in live Artifact Registry image `20261205T005221Z-a82995` to **~425.4 MB**, a ~71.7% reduction, while preserving every existing HTML URL across Books 1–5).
5. `paper2notes/deploy/cloudrun/deploy.sh` smoke-checks representative DSE and QB crop URLs (`/dse/...`, `/_local/dse/...`, `/book{2,4,5}/_local/dse/...`, `/qb/crops/...`) for HTTP 200 after rollout.

### Local Developer Preview

```bash
# Validate manifest and offline checks (requires no GCS credentials):
node paper2notes/scripts/build/fetch-public-crops.mjs --check-manifest
node paper2notes/scripts/checks/dse-availability.mjs
node --test paper2notes/scripts/*.test.mjs

# Materialize all 1,756 approved public website crops locally from GCS (optional cache dir):
P2E_CROP_CACHE_DIR=/tmp/p2e-crop-cache node paper2notes/scripts/build/fetch-public-crops.mjs
./paper2notes/scripts/build/sync-dse.sh
python3 -m http.server --directory paper2notes/notes 8000
```

Offline / hermetic builds can pass `--source-dir <dir>` pointing at a local `v1/sha256/<sha256>` mirror.

## Rollback

Because no Git history was rewritten and no GCS object or Cloud Run revision was deleted, rollback is immediate at either layer:

1. **Production service rollback:** roll Cloud Run back to the previous Artifact Registry image tag (Artifact Registry retains the 5 newest images):
   ```bash
   gcloud run deploy paper2notes --project paper2notes-site --region asia-east2 --image <previous-tag>
   ```
2. **Repository rollback:** revert the migration commit (`git revert <migration-sha>`), or restore the tracked binaries directly from the pre-migration commit `f0742df2`:
   ```bash
   git checkout f0742df2 -- paper2notes/notes/dse paper2notes/notes/qb/crops
   ```
