#!/usr/bin/env bash
# Build the paper2notes image, push it to Artifact Registry, roll it out to the
# Cloud Run service, and check the site answers.
#
# Used by .github/workflows/deploy-notes.yml (monorepo root); runnable locally
# by anyone whose gcloud identity can push to the registry and deploy the
# service (or, to exercise the CI identity exactly, with
# CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT=<deployer email>):
#
#   paper2notes/deploy/cloudrun/deploy.sh  # from monorepo root
#
# The image builds from the monorepo root only: the Dockerfile reads the
# teaching-reference store at paper2db/metadata/pointers/notes.json.
set -euo pipefail

PROJECT_ID="${GCP_PROJECT_ID:-paper2notes-site}"
REGION="${GCP_REGION:-asia-east2}"
SERVICE="${GCP_RUN_SERVICE:-paper2notes}"
REPOSITORY="${GCP_AR_REPOSITORY:-paper2notes}"

# repo_root is the monorepo root. There is no standalone paper2notes/ build:
# the Dockerfile reads paper2db/metadata/pointers/notes.json.
script_dir="$(cd "$(dirname "$0")" && pwd)"
# paper2notes/deploy/cloudrun -> paper2everything
repo_root="$(cd "$script_dir/../../.." && pwd)"
notes_src="paper2notes/notes"
dockerfile="paper2notes/deploy/cloudrun/Dockerfile"
if [ ! -d "$repo_root/$notes_src/book5" ]; then echo "deploy: $notes_src/book5 missing under $repo_root (build from the monorepo root)" >&2; exit 1; fi

# Fetch and hash-verify public DSE and QB crops from GCS before compiling and building.
crop_fetcher="$repo_root/paper2notes/scripts/build/fetch-public-crops.mjs"
if [ -f "$crop_fetcher" ]; then
  if [ "${P2E_SKIP_CROP_FETCH:-0}" = "1" ]; then
    node "$crop_fetcher" --repo-root "$repo_root" --check-manifest --verify-only
  else
    node "$crop_fetcher" --repo-root "$repo_root" --check-manifest
    node "$crop_fetcher" --repo-root "$repo_root"
  fi
fi

# Compile authoritative book slots before footer injection and image creation.
node "$repo_root/paper2notes/scripts/build-books.mjs"

sha="$(git -C "$repo_root" rev-parse HEAD 2>/dev/null | cut -c1-6 || echo local)"
if [ -z "$sha" ]; then sha="local"; fi
subject="$(git -C "$repo_root" log -1 --format=%s 2>/dev/null || true)"
# Inject deploy-commit footer into the notes tree before copying into the image.
# The Dockerfile also injects the footer for direct builds without deploy.sh.
if [ -f "$repo_root/paper2notes/scripts/build/inject-commit-footer.mjs" ]; then
  echo "deploy: injecting commit footer $sha into $repo_root/$notes_src"
  node "$repo_root/paper2notes/scripts/build/inject-commit-footer.mjs" --commit "$sha" --subject "$subject" --root "$repo_root/$notes_src" || echo "deploy: footer inject failed (continuing)"
fi
registry="$REGION-docker.pkg.dev"
image="$registry/$PROJECT_ID/$REPOSITORY/site"
tag="$image:$(date -u +%Y%m%dT%H%M%SZ)-$sha"

echo "deploy: building $tag from $repo_root (dockerfile $dockerfile, notes $notes_src)"
# Cloud Run runs amd64; build for it explicitly so laptops on arm64 work too.
docker build --platform linux/amd64 --build-arg GIT_COMMIT="$sha" -f "$repo_root/$dockerfile" -t "$tag" "$repo_root"

# Export the already-built chapter layer for the next clean runner, not the web root.
if [ "${P2E_SAVE_CHAPTER_CACHE:-0}" = 1 ]; then
  docker build --platform linux/amd64 --target chapter-cache --output "type=local,dest=$repo_root/paper2notes/print/.cache" \
    -f "$repo_root/$dockerfile" "$repo_root"
fi

gcloud auth configure-docker "$registry" --quiet
docker push "$tag"

echo "deploy: rolling out to Cloud Run service $SERVICE ($REGION, $PROJECT_ID)"
gcloud run deploy "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
  --image "$tag" --quiet

url="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" \
  --format='value(status.url)')"
# Book entries, shared assets, and representative GCS-fetched public DSE/QB crops
# across canonical /dse/, /_local/dse/, per-book /book{2,4,5}/_local/dse/, and /qb/crops/.
for path in "/" "/book2/" "/book4/" "/book5/" "/qb/" "/chapters/book2-ch01-position-and-displacement.pdf" "/chapters/book2-ch01-position-and-displacement-with-key.pdf" "/css/notes.css" "/js/checks.js" "/vendor/katex/katex.min.js" "/vendor/three/three.min.js" "/dse/mc/25/2022_q31.png" "/_local/dse/mc/01/2014_q1.png" "/book2/_local/dse/mc/05/combined.pdf" "/book4/_local/dse/mc/20/2012_q24.png" "/book5/_local/dse/mc/25/2022_q31.png" "/qb/crops/dse-mc/2012_q1.webp" "/qb/crops/qb/PHY15011101.webp"; do
  echo "deploy: verifying $url$path"
  ok=0
  for _ in 1 2 3 4 5; do
    if curl -fsS -o /dev/null "$url$path"; then ok=1; break; fi
    sleep 3
  done
  if [ "$ok" -eq 0 ]; then echo "deploy: site did not answer at $url$path" >&2; exit 1; fi
  echo "deploy: ok $url$path"
done
exit 0
