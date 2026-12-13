# Public Crops Delivery via GCS (Cloud Run Build-Time Baking)

The build fetches approved HKDSE scans, compiled section PDFs and publisher images for Books 5–9 from the private derived bucket in `paper2notes-site`. It verifies each file against the SHA-256 manifest before building the static nginx image.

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

- `assets[]` and its `summary` describe the published Paper 1 and Book 5 selection below.
- `planned_electives.items[]` supplies the approved Paper 2 question and context PNGs under `notes/dse/p2/`.
- `elective_publisher[]` lists the approved WebPs under `notes/practice/electives/crops/`: questions, long-question answers and a supplement. `publisherDelivery` checks each path and hash against the [reviewed selection](elective-exam-practice.md#where-to-edit). The [inventory checks](../paper2notes/scripts/public-crops.test.mjs) pin the file count and total bytes. This selection does not authorize any staging files.

### Paper 1 and Book 5 inventory (`assets[]`)

The build fetches 1,756 unique objects for 1,766 paths. Eight cross-section PNG paths share bytes with other sections. The 2025 Paper 1B answer pairs Q3/Q4 and Q7/Q8 each share a WebP. Each question retains its own URL.

| Category | Paths | Unique objects | Format(s) | Materialized size | Active consumer |
|---|---:|---:|---|---:|---|
| `dse-mc-crop` | 250 | 250 | PNG | 14.16 MB | Books 1, 3, 4, 5 DSE decks (`_local/dse/mc/**`) |
| `dse-lq-crop` | 151 | 143 | PNG | 209.83 MB | Books 1, 3, 4, 5 DSE decks (`_local/dse/lq/**`) |
| `dse-compiled-pdf` | 46 | 46 | PDF | 52.76 MB | Books 1–5 Export PDF links (`combined.pdf` and subsection PDFs) |
| `qb-dse-mc-crop` | 537 | 537 | WebP | 12.80 MB | `/qb/` (`notes/qb/data/dse_mc.json`) |
| `qb-dse-lq-crop` | 170 | 170 | 169 WebP, 1 PNG (`2012-q7.png`) | 95.38 MB | `/qb/` (`notes/qb/data/dse_lq.json`) |
| `qb-dse-lq-ans-crop` | 122 | 120 | WebP | 10.96 MB | `paper2notes/scripts/audit/dse.mjs` |
| `qb-publisher-crop` | 490 | 490 | 489 WebP, 1 PNG (`PHY15013103.ans.png`) | 14.85 MB | `/qb/` (`notes/qb/data/qb_book5.json`, Book 5 `QB_501–503` only) |
| **Total** | **1,766** | **1,756** | **46 PDF, 403 PNG, 1,317 WebP** | **410.74 MB** (381.76 MB unique) | Paper 1 and Book 5 |

[In-book practice](../paper2notes/layout/README.md#in-book-practice) also uses question images from this inventory.
A publisher entry in the public index does not authorize publication of its images.

### Complete QB banks in storage (excluding the separate reviewed WebP subset)

The table covers complete banks only. The site publishes complete banks for Book 5 and only the separately approved `elective_publisher[]` selection for Books 6–9. The other banks' staging PNGs remain private.

| Book | Banks | Stored files (Q + Ans) | Stored size | Published in website build? |
|---|---:|---:|---:|---|
| Book 1 (`QB_101–105`) | 5 | 820 (410 + 410) | 31.14 MB | No (storage only) |
| Book 2 (`QB_201–210`) | 10 | 1,746 (873 + 873) | 60.06 MB | No (storage only) |
| Book 3A (`QB_3A01–3A03`) | 3 | 610 (305 + 305) | 25.07 MB | No (storage only) |
| Book 3B (`QB_3B04–3B07`) | 4 | 800 (400 + 400) | 28.11 MB | No (storage only) |
| Book 4 (`QB_401–408`) | 8 | 1,524 (762 + 762) | 52.66 MB | No (storage only) |
| **Book 5 (`QB_501–503`)** | **3** | **490 (245 + 245)** | **14.70 MB** (14.85 MB WebP/PNG published) | **Yes (`QB_501`, `QB_502`, `QB_503`)** |
| Book E1 (`QB_E101–E103`) | 3 | 414 (207 + 207) | 12.28 MB | No (storage only) |
| Book E2 (`QB_E201–E203`) | 3 | 498 (249 + 249) | 16.29 MB | No (storage only) |
| Book E3 (`QB_E301–E304`) | 4 | 414 (207 + 207) | 13.77 MB | No (storage only) |
| Book E4 (`QB_E401–E403`) | 3 | 376 (188 + 188) | 12.19 MB | No (storage only) |
| **Total** | **46** | **7,692 (3,846 + 3,846)** | **266.27 MB** | **3 of 46 banks published (490 files)** |

### Format and Duplicate Preservation

- **PNG vs WebP overlap:** 247 DSE MC stems and 141 DSE LQ stems appear as PNG under `notes/dse/` (hardcoded by Book 1/3/4/5 lesson decks) and as WebP under `notes/qb/crops/` (referenced by `notes/qb/data/*.json`). Both distinct format variants stay preserved in storage and build delivery until consumer migration and visual deduplication equivalence are proven.
- **Compiled topic PDFs (`dse-compiled-pdf`):** All 46 compiled topic PDFs (52.76 MB) are actively linked from published Books 1–5 HTML pages (`Export PDF` buttons) and are distinct from private source exam PDFs. They are isolated in category `dse-compiled-pdf`.

## Excluded Inventory and Retention Recommendation

No excluded asset is placed in `assets[]`, baked into the Cloud Run image, or deleted from GCS:

| Excluded group | Location | Count | GCS bucket | Status & retention recommendation |
|---|---|---:|---|---|
| Publisher QB originals | `paper2db/qb/`, `paper2db/qb-pdf/` (gitignored) | 0 tracked, 0 in GCS | None | Already absent from Git and GCS; keep local-only. |
| Private DSE source exam PDFs | `paper2db/paper/{mc,lq,ans}/*.pdf` | 63 files (63 unique) | `p2e-originals-152505675251` | Preserved in place; never bake into public image. Retain in private originals bucket unless explicitly approved for disposal. |
| Unpublished QB / DSE staging | `paper2db/qb-web-ui-staging/**` | 9,424 binary paths (9,029 unique: 277 shared with public build, 8,752 storage-only) | `p2e-derived-152505675251` | Preserved in the private derived bucket. A read-only comparison verified object names, byte lengths and MD5 for the removed Git crops. See [local crop staging](../paper2db/README.md#local-crop-staging) for catalog retention and fetching. Do not add private staging crops to the website manifest. No objects are deleted. |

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
