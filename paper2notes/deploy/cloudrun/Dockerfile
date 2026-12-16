# Static image for the paper2notes site on Cloud Run.
# Monorepo build: context is the repo root (paper2everything), not paper2notes/.
#   docker build -f paper2notes/deploy/cloudrun/Dockerfile .
# The Node stage verifies all materialized public crops against the tracked
# SHA-256 manifest and compiles the shared book layout; nginx serves static output only.
FROM node:24-alpine AS book-layout
WORKDIR /site
COPY paper2notes/notes/ ./notes/
COPY paper2notes/layout/ ./layout/
COPY paper2notes/assets/public-crops.manifest.json ./assets/public-crops.manifest.json
COPY paper2notes/scripts/build-books.mjs paper2notes/scripts/render-elective-practice.mjs ./scripts/
COPY paper2notes/practice/electives.json paper2notes/practice/verified-mc-keys.json ./practice/
COPY paper2db/metadata/p2/*.json ./paper2db/metadata/p2/
COPY paper2notes/scripts/build/fetch-public-crops.mjs paper2notes/scripts/build/paper2-delivery.mjs ./scripts/build/
RUN node scripts/build/fetch-public-crops.mjs --verify-only --repo-root /site --notes-dir /site/notes
RUN node scripts/build-books.mjs

# Only the static chapter editions leave this build stage. The compiler runs
# on local lessons and library files; neither question crops nor accounts are inputs.
FROM python:3.12-slim-bookworm AS chapter-pdfs
WORKDIR /build
COPY paper2notes/print/requirements.txt ./print/
RUN pip install --no-cache-dir -r print/requirements.txt && \
    python -m playwright install --with-deps --only-shell chromium && \
    apt-get update && apt-get install -y --no-install-recommends curl xz-utils && \
    rm -rf /var/lib/apt/lists/*
RUN case "$(uname -m)" in \
      x86_64) hash=99816d2982de08d2b091bac56b59b2faa523a10e1378ad3cdd68e35b8eb74b3d ;; \
      aarch64) hash=3ad461772773256021ff38a0db3acf85f3ecdb00b93606a32f8c5ae043f6c62b ;; \
      *) exit 1 ;; esac && \
    dist="typst-$(uname -m)-unknown-linux-musl" && \
    curl -fsSL "https://github.com/typst/typst/releases/download/v0.14.0/$dist.tar.xz" -o /tmp/typst.tar.xz && \
    echo "$hash  /tmp/typst.tar.xz" | sha256sum -c - && \
    tar -xJf /tmp/typst.tar.xz --strip-components=1 -C /usr/local/bin "$dist/typst" && rm /tmp/typst.tar.xz
COPY paper2notes/print/ ./print/
COPY --from=book-layout /site/notes/ ./notes/
RUN python print/publish.py

FROM scratch AS chapter-cache
COPY --from=chapter-pdfs /build/print/.cache/ /

# The canonical teaching-reference store requires the monorepo build context.
# Publish from the compiled pages so the served source text matches the hashes.
FROM python:3.12-alpine AS passages
WORKDIR /build
COPY paper2notes/scripts/publish-notes-passages.py /build/paper2notes/scripts/
COPY paper2db/metadata/pointers/notes.json /build/paper2db/metadata/pointers/notes.json
COPY --from=book-layout /site/notes/ /build/paper2notes/notes/
RUN python3 paper2notes/scripts/publish-notes-passages.py --out /build/passages.json

FROM nginxinc/nginx-unprivileged:stable-alpine

COPY paper2notes/deploy/cloudrun/nginx.conf /etc/nginx/conf.d/default.conf
# .dockerignore (at repo root) keeps paper2notes/notes/_source and _local out of the image.
COPY --from=book-layout /site/notes/ /usr/share/nginx/html/
COPY --from=chapter-pdfs /build/notes/chapters/ /usr/share/nginx/html/chapters/
COPY --from=passages /build/passages.json /usr/share/nginx/html/question-notes/passages.json
# Direct builds from the repository root need a footer too. deploy.sh already injects
# before build and passes --build-arg GIT_COMMIT; this is the fallback. A footer whose
# data-commit already matches is left alone (it carries the commit subject); a stale
# one is rewritten to the new commit ID with the (now wrong) subject dropped.
ARG GIT_COMMIT=local
USER root
RUN short=$(echo "$GIT_COMMIT" | cut -c1-6); \
    if [ -z "$short" ]; then short="local"; fi; \
    echo "injecting deploy commit $short at image build"; \
    find /usr/share/nginx/html -name "*.html" -type f -print0 | while IFS= read -r -d '' f; do \
      if grep -q "data-commit=\"$short\"" "$f"; then \
        :; \
      elif grep -q "deploy-commit-footer" "$f"; then \
        sed -i "s|<span class=\"deploy-commit-subject\">[^<]*</span>||g" "$f"; \
        sed -i "s/data-commit=\"[^\"]*\"/data-commit=\"$short\"/g" "$f"; \
        sed -i "s|deployed commit: <code[^>]*>[^<]*</code>|deployed commit: <code style=\"font:inherit;color:inherit;background:none;border:0;padding:0\">$short</code>|g" "$f"; \
      else \
        sed -i "s|</[Bb][Oo][Dd][Yy][[:space:]]*>|<footer class=\"deploy-commit-footer\" style=\"text-align:center;font-size:0.68rem;color:#9aa0a8;padding:10px 1rem 12px;border-top:1px solid #e9e3d6;margin-top:2rem;font-family:ui-monospace,Menlo,Consolas,monospace\" data-commit=\"$short\">deployed commit: <code style=\"font:inherit;color:inherit;background:none;border:0;padding:0\">$short</code></footer></body>|g" "$f"; \
      fi; \
    done;
# Published DSE crops live in one physical tree at /usr/share/nginx/html/dse/
# (verified against public-crops.manifest.json in the book-layout stage above).
# nginx.conf internally rewrites /_local/dse/* and /book<N>/_local/dse/* to
# /dse/* so all chapter pages work without duplicating ~276 MB four extra times.
USER nginx

EXPOSE 8080
