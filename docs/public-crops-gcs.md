# Public Crops Delivery via GCS (Cloud Run Build-Time Baking)

The build fetches approved HKDSE scans, compiled section PDFs and publisher images for Books 1–9 from the private derived bucket in `paper2notes-site`. It verifies each file against the SHA-256 manifest before building the static nginx image.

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

No live IAM change, separate managed folder, bucket modification, cloud deletion, or Git history rewrite is performed or proposed by this migration. Existing private bucket access and all current stored objects are preserved; the build combines `assets[]` with only the approved Paper 2 parts and reviewed elective publisher images in the same manifest.

## Storage Coverage vs Approved Public Website Build

See `storage_coverage` in the [manifest](../paper2notes/assets/public-crops.manifest.json) for private and public object counts.
Run `node paper2notes/scripts/build/fetch-public-crops.mjs --check-manifest` for the combined path, object and byte totals.

- `assets[]` and its `summary` describe the published Paper 1 and publisher selections below.
- `planned_electives.items[]` supplies the approved Paper 2 question and context PNGs under `notes/dse/p2/`.
- `elective_publisher[]` lists the approved WebPs under `notes/practice/electives/crops/`: questions and long-question answers. `publisherDelivery` checks each path and hash against the [reviewed selection](elective-exam-practice.md#where-to-edit). The [inventory checks](../paper2notes/scripts/public-crops.test.mjs) pin the file count and total bytes. This selection does not authorize any staging files.

### Paper 1 and publisher inventory (`assets[]`)

See the [manifest](../paper2notes/assets/public-crops.manifest.json) for counts and bytes by category and format (`summary`) and the consumers of each category (`categories`).
`--check-manifest` recalculates the totals from `assets[]`.

Each entry must pin `gcs_generation` as a positive decimal string.
Paths with the same SHA-256 must agree on generation, size and MD5.
The build downloads shared files once but keeps each URL, including the [2025 Paper 1B answers](../paper2db/README.md#tests) for Q3/Q4 and Q7/Q8.

The question bank resolves Paper 1 and publisher crop paths relative to `/qb/`.
For `notes/qb/data/electives.json` only, it resolves image paths from the site root.
The verifier matches each elective publisher path to its question and role.

[In-book practice](../paper2notes/layout/README.md#in-book-practice) shows approved publisher question and answer scans across all 46 banks in `assets[]`, with Book 5 retaining its existing WebP/PNG selection. The question bank’s **Publisher sets** tab lists the same questions and shows the same trimmed question scans. For the reviewed elective questions it shows the cropped `elective_publisher[]` images.
The manifest's `practice_rows` records each scan's visible row ranges as inclusive starts and exclusive ends. A final unpaired start continues to the bottom of the scan. Several scans have more than one range to omit publisher tags repeated at page breaks. The asset URLs serve the original approved crops.
`replaces_sha256` marks a scan that took the place of a published one. Practice, Publisher sets and lesson quizzes then load it as `?v=<sha256>`, because browsers keep the old file for seven days and the new rows would cut it in the wrong places.
Before it writes pages, the book builder checks every publisher question in the full index against the Practice images. A missing image or missing crop rows stop the build and identify the question. Only entries listed in `excluded_inventory.incomplete_qb_crops` may lack scans.

Book 2 `PHY12031101` and `PHY12103109` have no approved Practice scan because their source diagrams omit labels required to answer the questions. The withheld files remain in private storage and are recorded under `excluded_inventory.incomplete_qb_crops`. A publisher entry in the public index does not by itself authorize publication of its images.

### Private Additions After the Migration Snapshot (2026-12-11 UTC)

`storage_coverage` in the [manifest](../paper2notes/assets/public-crops.manifest.json) owns the bucket object counts and the split between the approved public website build and private-only storage. Its object counts include the publisher scan repairs below but not the two private batches:

- **Private catalog repairs (+74 objects, 1,858,287 bytes):** the 72 `dse-mc/crops/sap/*` question images for the sample paper (36 PNG + 36 WebP) plus `qb/crops/PHY15013104.png` and its answer crop. `paper2db/metadata/qb-catalog/crop-sha256.json` records all 74 fingerprints.
- **Private Paper 2 marking-scheme image parts (+44 objects, 17,161,490 bytes):** image parts for 42 marking-scheme sets. The 14 verified E02 schemes remain excluded. This counts the stored parts only; it does not record scheme provenance.
- **Publisher scan repairs (+12 objects, 1,171,026 bytes):** new question and answer PNGs for Book 1 `PHY11023108` and `PHY11023109`, Book 5 `PHY15013103` and `PHY15013104`, and Book 8 `PHY18023106`, plus two lesson WebPs for `PHY18023106`. LibreOffice had [misprinted these items at a page break](../paper2db/README.md#stages). The website uses every new object except the `PHY15013103` question PNG, whose published WebP was sound. The earlier files stay in private storage.
- **Publisher Chinese text repairs (+41 objects, 2,886,508 bytes):** 37 question PNGs, two Book 5 question WebPs and two lesson WebPs. The site uses 35 of those PNGs and all four WebPs. The earlier PNGs count in staging, and the earlier WebPs count in `superseded_qb_webp` and `superseded_elective_publisher`.

Each added object was created create-only and verified by full generation-pinned readback of its bytes, SHA-256, size and MD5. Only the publisher scan repairs change the published selection. The Chinese text repairs replace images without adding or withholding questions. No addition changes a retention policy or an allowlist entry.

The [render check](../paper2db/README.md#stages) covers all nine books. Of 38 questions with Chinese in the catalog, 36 had blank brackets and one lacked road-sign labels. The extra `二 百 米` in `PHY12022120` belongs to an unprinted drawing object, not the 40 m traffic-light diagram. Do not add that label to the picture.

### Complete QB banks in storage (excluding the separate reviewed WebP subset)

The table covers complete banks only: all **46 QB banks** (7,694 PNG files: 3,847 question + 3,847 answer crops, 266.06 MB) are verified in `p2e-derived-152505675251`. The site publishes approved scans for all 46 banks across Books 1–9, with the separately approved `elective_publisher[]` selection for the Paper 2 electives (E01–E04). The scans for two incomplete Book 2 questions remain private and back no published page or build input.

| Book | Banks | Stored files (Q + Ans) | Stored size | Published in website build? |
|---|---:|---:|---:|---|
| Book 1 (`QB_101–105`) | 5 | 820 (410 + 410) | 31.29 MB | Yes (820 PNGs) |
| Book 2 (`QB_201–210`) | 10 | 1,746 (873 + 873) | 60.07 MB | Yes (1,742 PNGs; 4 files withheld: `PHY12031101`, `PHY12103109`) |
| Book 3A (`QB_3A01–3A03`) | 3 | 610 (305 + 305) | 25.08 MB | Yes (610 PNGs) |
| Book 3B (`QB_3B04–3B07`) | 4 | 800 (400 + 400) | 28.11 MB | Yes (800 PNGs) |
| Book 4 (`QB_401–408`) | 8 | 1,524 (762 + 762) | 52.66 MB | Yes (1,524 PNGs) |
| **Book 5 (`QB_501–503`)** | **3** | **492 (246 + 246)** | **14.13 MB** (14.18 MB WebP/PNG published) | **Yes (`QB_501`, `QB_502`, `QB_503`; 492 files)** |
| Book E1 (`QB_E101–E103`) | 3 | 414 (207 + 207) | 12.29 MB | Yes (414 PNGs) |
| Book E2 (`QB_E201–E203`) | 3 | 498 (249 + 249) | 16.29 MB | Yes (498 PNGs) |
| Book E3 (`QB_E301–E304`) | 4 | 414 (207 + 207) | 13.96 MB | Yes (414 PNGs) |
| Book E4 (`QB_E401–E403`) | 3 | 376 (188 + 188) | 12.19 MB | Yes (376 PNGs) |
| **Total** | **46** | **7,694 (3,847 + 3,847)** | **266.06 MB** | **46 of 46 banks published (7,690 of 7,694 stored files)** |

The table counts the current scan of each question, not the earlier files a repair replaced. The manifest's `storage_coverage.qb_books` records the same inventory (7,694 files, 266,058,520 bytes). The manifest publishes 7,690 of those files; the four omitted files are the question and answer PNGs for the two incomplete Book 2 diagrams recorded in `excluded_inventory.incomplete_qb_crops`.

### Format and Duplicate Preservation

- **PNG vs WebP overlap:** 247 DSE MC stems and 141 DSE LQ stems appear as PNG under `notes/dse/` (hardcoded by Book 1/3/4/5 lesson decks) and as WebP under `notes/qb/crops/` (referenced by `notes/qb/data/*.json`). Both distinct format variants stay preserved in storage and build delivery until consumer migration and visual deduplication equivalence are proven.
- **Compiled topic PDFs (`dse-compiled-pdf`):** All 46 compiled topic PDFs (52.76 MB) are actively linked from published Books 1–5 HTML pages (`Export PDF` buttons) and are distinct from private source exam PDFs. They are isolated in category `dse-compiled-pdf`.

## Excluded Inventory and Retention Recommendation

No excluded asset is placed in `assets[]`, baked into the Cloud Run image, or deleted from GCS:

| Excluded group | Location | Count | GCS bucket | Status & retention recommendation |
|---|---|---:|---|---|
| Publisher QB originals | `paper2db/qb/`, `paper2db/qb-pdf/` (gitignored) | 0 tracked, 0 in GCS | None | Already absent from Git and GCS; keep local-only. |
| Private source originals (DSE exam PDFs and Book 5 `_source` PNGs) | `paper2db/paper/{ans,lq,mc,performance}/*.pdf` (63), `paper2notes/notes/_source/book5-ch0{1,2}/images/*.png` (54) — gitignored | 117 files (117 unique) | `p2e-originals-152505675251` | Removed from Git and restored on demand via `paper2db/scripts/fetch_private_originals.py` from `paper2db/metadata/private-originals.manifest.json`. Bucket is versioned with no `paper2notes-deployer` access; never add to `public-crops.manifest.json` or bake into the public image. |
| QB / DSE staging | `paper2db/qb-web-ui-staging/**` | 9,424 tracked paths (9,076 unique with the repaired scans: 7,452 shared with public build, 1,624 storage-only) | `p2e-derived-152505675251` | Preserved in the private derived bucket. A read-only comparison verified object names, byte lengths and MD5 for the removed Git crops. See [local crop staging](../paper2db/README.md#local-crop-staging) for catalog retention and fetching. Only explicitly approved scans enter the website manifest. No objects are deleted. |
| Incomplete publisher scans | `paper2db/qb-web-ui-staging/qb/crops/PHY12031101{,.ans}.png`, `PHY12103109{,.ans}.png` | 4 files (4 unique hashes) | `p2e-derived-152505675251` | Preserved in private storage; withheld from the public manifest and Practice until source restoration supplies the missing diagram labels. No objects are deleted. |

## Paper 2 Electives (E01–E04) Delivery Contract

The [Paper 2 classifications](../paper2db/metadata/p2/README.md) provide the current image dimensions and decoded RGB hashes. `planned_electives.source_revision` identifies the original classification snapshot, before the image correction below. The manifest separates:

- **589 authorized question/context image parts** (`150 E01 + 145 E02 + 146 E03 + 148 E04 = 589`: 584 question parts + 5 shared contexts), recorded verbatim in `planned_electives.items[]` with stable `source_id`, `canonical_id`, `part` order, `topic` (including `2018-B-MC-2.8` preserved as `unclassified`), `width`, `height`, and decoded RGB hash `image_rgb_sha256`.
- **14 excluded Atomic World (E02) LQ marking-scheme crops**, recorded separately under `planned_electives.excluded_marking_schemes` with `approved_for_public_delivery: false` (preserved privately unless separately approved).

`fetch-public-crops.mjs --check-manifest` compares the manifest with the classifications and catalog without downloading images.
Use `--verify-only` to check the actual files against the manifest.

- **Decoded RGB vs encoded-object hash distinction:** `image_rgb_sha256` hashes decoded RGB pixels; GCS object keys `v1/sha256/<encoded_sha256>` hash raw encoded file bytes. Both identities are recorded separately, and every stored item also carries `md5`, `size`, `format`, `content_type`, and `gcs_generation`.
- **Storage status:** `planned_electives.totals` records the stored bytes and any missing parts. The upload used `ifGenerationMatch=0` to prevent overwrites and verified both hashes by reading back each specific object version. It excluded the E02 marking schemes.
- **Website build boundary:** `paper2Delivery` accepts only the approved question/context inventory. It checks each part against the classification files, then feeds the same paths into fetch, verification, lessons and `/qb/`. It never selects scheme records.
- **Restored question:** `2023-B-MC-2.1` uses the 1,231 × 353 RGB pixels from `bf60079b5531029b139c33bc746f9b6437a8e3de:paper2notes/notes/practice/electives/atomic-world/2023-B-MC-2.1.webp`. The first 332 rows match the original scan. The final 21 restore the bottom of option D and its margin. The earlier PNG remains in private storage outside the build. The classification retains the original page placement bounds. Only this scan’s lesson and bank links append `?v=<encoded_sha256>` to bypass cached copies of the clipped image. The original PNG route still serves the corrected file.
- **Local files:** `--verify-only` rejects extra files under `notes/dse/p2/` and `notes/practice/electives/` because Docker copies both directories. See [elective practice](elective-exam-practice.md) for placement and answer rules.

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
2. `fetch-public-crops.mjs` downloads each missing unique `sha256` once with generation pinning (`?alt=media&generation=<id>`), verifies exact byte length, SHA-256, and MD5, and atomically writes approved files under `paper2notes/notes/dse/`, `paper2notes/notes/qb/crops/` and `paper2notes/notes/practice/electives/crops/`. Git ignores the binaries but tracks `dse/availability.json`.
3. The Dockerfile runs `fetch-public-crops.mjs --verify-only` in its Node stage before compiling books. The Python stage publishes verified notes passages from the compiled pages. The nginx image excludes the crop manifest, build scripts and credentials. See the [deployment guide](../paper2notes/deploy/cloudrun/README.md) for all image inputs.
4. `nginx.conf` serves **one single physical `/usr/share/nginx/html/dse/` tree** by internally rewriting `/_local/dse/*` and `/book<N>/_local/dse/*` to `/dse/$1` (`last`), and serves `/dse/` and `/qb/crops/` image/PDF responses with `Cache-Control: public, max-age=604800` (`expires 7d`). Before Paper 2 delivery, eliminating the 4× `cp -r` duplication in `Dockerfile` removed **1,076.85 MB** compressed from the Cloud Run image (reducing compressed image size from **1,502.22 MB** measured in live Artifact Registry image `20261205T005221Z-a82995` to **~425.4 MB**, a ~71.7% reduction, while preserving every existing HTML URL across Books 1–5).
5. `paper2notes/deploy/cloudrun/deploy.sh` smoke-checks representative DSE and QB crop URLs (`/dse/...`, `/_local/dse/...`, `/book{2,4,5}/_local/dse/...`, `/qb/crops/...`) for HTTP 200 after rollout.

### Local Developer Preview

`build-books.mjs` can generate pages offline without `paper2notes/notes/practice/electives/`.
If that directory exists, the compiler requires the complete reviewed WebP set with matching hashes and no extra files.
Fetch the images before previewing questions. Docker always requires the full verified set.
For downloads, use an authorized `gcloud` login or set `GOOGLE_OAUTH_ACCESS_TOKEN` with read access to the derived bucket.

```bash
# Validate manifest and offline checks (requires no GCS credentials):
node paper2notes/scripts/build/fetch-public-crops.mjs --check-manifest
node paper2notes/scripts/checks/dse-availability.mjs
node --test paper2notes/scripts/*.test.mjs

# Fetch the approved website files from GCS (optional cache directory):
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
2. **Repository rollback:** `f0742df2` predates Paper 2 delivery. It cannot restore the current elective images. For the original Paper 1 and Book 5 migration only, revert the migration commit (`git revert <migration-sha>`) or restore its tracked binaries:
   ```bash
   git checkout f0742df2 -- paper2notes/notes/dse paper2notes/notes/qb/crops
   ```
