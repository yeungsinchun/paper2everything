# Hosting on Cloud Run

The notes are served as static files by nginx in a container on Cloud Run.

| Item | Value |
|------|-------|
| GCP project | `paper2notes-site` (152505675251) |
| Service | `paper2notes`, region `asia-east2` (Hong Kong), public, scale-to-zero, max 2 instances, 1 vCPU / 128 MiB, runs as `paper2notes-runtime@paper2notes-site.iam.gserviceaccount.com` (no roles) |
| Site | https://paper2notes-152505675251.asia-east2.run.app/ (landing page at `/` lists every book; each book at `/book2/`, `/book4/`, `/book5/`); HTTPS is provided by Cloud Run |
| Image | `asia-east2-docker.pkg.dev/paper2notes-site/paper2notes/site:<utc-timestamp>-<sha>`, `nginxinc/nginx-unprivileged:stable-alpine` + `notes/` with the [approved images and PDFs](../../../docs/public-crops-gcs.md) |
| Deployer | `paper2notes-deployer@paper2notes-site.iam.gserviceaccount.com` |

Files:

- `Dockerfile` verifies all materialized public crops against `paper2notes/assets/public-crops.manifest.json` and compiles the shared book layout in a Node stage, then copies static output into nginx.
  The final image contains neither layout sources, crop fetcher/manifest, nor the compiler.
  The root `.dockerignore` admits notes, layout sources, the compiler, the public-crops manifest and verifier, and nginx configuration.
  For [elective practice](../../../docs/elective-exam-practice.md), it admits the renderer, Paper 2 delivery helper, classification JSON, publisher selections and verified keys.
  The Node stage uses these inputs without copying the source files into nginx.
  It also admits `paper2notes/scripts/publish-notes-passages.py` and `paper2db/metadata/pointers/notes.json`.
  It excludes `_source/`, `_local/`, and the local `paper2notes/notes/question-notes/` output.
  A Python stage checks [reviewed references](../../../docs/QUESTION_NOTES.md) against the compiled notes and generates `question-notes/passages.json`.
  The final image copies only that JSON from this stage. nginx serves `.mjs` as `application/javascript`.
  The independent `chapter-pdfs` stage runs the [Field guide publisher](../../print/README.md) on the compiled pages. The build context includes `paper2notes/print/` but excludes any local `notes/chapters/` output.
  Only the checked PDFs reach nginx under `/chapters/`. The Python dependencies, browser, Typst, fonts and cache stay in the build stages.
  Materialize public crops (`node paper2notes/scripts/build/fetch-public-crops.mjs`) before building from the repository root: `docker build -f paper2notes/deploy/cloudrun/Dockerfile .`.
  The image retains commit-footer injection, stores one physical `/usr/share/nginx/html/dse/` tree (eliminating the prior 4× `_local/dse` filesystem copies that added 1.077 GB compressed), rewrites `/_local/dse/*` and `/book<N>/_local/dse/*` internally to `/dse/*` in `nginx.conf`, and caches `/dse/` and `/qb/crops/` image/PDF responses.
- `provision.sh` - idempotent, creates everything above (run once by a human with billing access). It also creates the Cloud Run service with a placeholder image and sets the public-invoker binding, which the deployer is not allowed to do.
- `deploy.sh` validates and fetches hash-verified public crops from `gs://p2e-derived-152505675251` via `scripts/build/fetch-public-crops.mjs`, compiles book sources with `scripts/build-books.mjs`, then injects the current commit footer through `scripts/build/inject-commit-footer.mjs`.
  It builds for `linux/amd64`, pushes the image, updates Cloud Run, and checks the existing public addresses, both Book 2 Chapter 1 PDFs and representative DSE and QB crop URLs.
  `paper2notes/layout/README.md` lists the generation paths and route coverage; `docs/public-crops-gcs.md` owns the GCS crop manifest and rollback contract.

Every deployed HTML page (all `paper2notes/notes/**/*.html` except `_source`/`_local`) ends with that muted footer (`<footer class="deploy-commit-footer" data-commit="<6-char>">deployed commit: <code>…</code> <span class="deploy-commit-subject">commit subject</span></footer>`) so a deploy in flight can be identified in the browser; `node paper2notes/scripts/checks/ci-check.mjs` fails if any deployed HTML lacks it or has a malformed `data-commit`. Local `python -m http.server --directory paper2notes/notes` previews show the last committed footer until you refresh with `node paper2notes/scripts/build/inject-commit-footer.mjs --commit $(git rev-parse HEAD | cut -c1-6)` (subject is read from git; override with `--subject`).

The [deploy workflow](../../../.github/workflows/deploy-notes.yml) runs `deploy.sh` on manual request or when a file matching `on.push.paths` changes on `main`.
It restores the last chapter cache and sets `P2E_SAVE_CHAPTER_CACHE=1` to export the `chapter-cache` target for reuse on a later run. A missing cache triggers a full build.
It authenticates with Workload Identity Federation, so no cloud key is stored anywhere; the two GitHub secrets `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_DEPLOYER_SERVICE_ACCOUNT` are resource names printed by `provision.sh`.
The workflow fetches and hash-verifies the public crops itself, then runs `deploy.sh` with `P2E_SKIP_CROP_FETCH=1` so the script only re-checks them (`docs/public-crops-gcs.md` owns that contract).

Access model:

- The deployer service account has `roles/run.developer` on the project, `roles/artifactregistry.writer` on the `paper2notes` repository, and `roles/iam.serviceAccountUser` on the runtime service account. It cannot change who may invoke the service. Only workflows from `yeungsinchun/paper2everything` can impersonate it (cut over from `yeungsinchun/paper2notes`; see needs-decision for WIF migration).
- Deploys also read the public crops, so the deployer needs `roles/storage.objectViewer` on the derived bucket `p2e-derived-152505675251`. `provision.sh` grants no bucket role; that binding is applied once by hand and recorded in `docs/public-crops-gcs.md`.
- The container runs as a service account with no permissions and the image contains only nginx and the notes.
- To deploy from a laptop, any project Owner can run `paper2notes/deploy/cloudrun/deploy.sh` (needs Docker) from the monorepo root. To exercise exactly the CI identity, prefix it with `CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT=paper2notes-deployer@paper2notes-site.iam.gserviceaccount.com` (`provision.sh` grants the account that ran it `roles/iam.serviceAccountTokenCreator` on the deployer).
- Artifact Registry keeps the 5 newest images and deletes older ones after a day, so rollback to a recent image is `gcloud run deploy paper2notes --region asia-east2 --image <older tag>`.

Monthly cost (as of Sep 2026): Cloud Run's Always Free tier covers 2 million requests, 180,000 vCPU-seconds and 360,000 GiB-seconds per month, and the service scales to zero between visits, so compute is expected to be $0. Artifact Registry storage depends on the compressed sizes of the retained images. Outbound traffic from `asia-east2` costs about $0.12/GB, including the question images readers load.

The service originally ran in `asia-east1` (Taiwan); it and its Artifact Registry repository were deleted after the move to `asia-east2` (Hong Kong).
