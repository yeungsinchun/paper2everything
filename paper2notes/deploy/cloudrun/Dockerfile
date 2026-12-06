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
COPY paper2notes/scripts/build-books.mjs ./scripts/build-books.mjs
COPY paper2notes/scripts/build/fetch-public-crops.mjs ./scripts/build/fetch-public-crops.mjs
RUN node scripts/build/fetch-public-crops.mjs --verify-only --repo-root /site --notes-dir /site/notes
RUN node scripts/build-books.mjs

FROM nginxinc/nginx-unprivileged:stable-alpine

COPY paper2notes/deploy/cloudrun/nginx.conf /etc/nginx/conf.d/default.conf
# .dockerignore (at repo root) keeps paper2notes/notes/_source and _local out of the image.
COPY --from=book-layout /site/notes/ /usr/share/nginx/html/
# Inject / update the deploy-commit footer at image-build time for standalone
# `docker build -f Dockerfile .` without deploy.sh. deploy.sh already injects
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
# Published DSE crops are fetched and hash-verified from GCS into notes/dse/
# before `docker build`, verified in the book-layout stage above, and mirrored
# here to the gitignored _local/dse/ paths that chapter pages reference via
# ../_local/dse/… and _local/dse/… .
RUN mkdir -p /usr/share/nginx/html/_local/dse && cp -r /usr/share/nginx/html/dse/* /usr/share/nginx/html/_local/dse/ && \
    for book in book2 book4 book5; do mkdir -p /usr/share/nginx/html/$book/_local/dse && cp -r /usr/share/nginx/html/dse/* /usr/share/nginx/html/$book/_local/dse/; done && \
    chown -R nginx:nginx /usr/share/nginx/html/_local /usr/share/nginx/html/book2/_local /usr/share/nginx/html/book4/_local /usr/share/nginx/html/book5/_local
USER nginx

EXPOSE 8080
