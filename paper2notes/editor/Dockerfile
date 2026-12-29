FROM node:24-bookworm-slim
WORKDIR /opt/paper2everything
COPY paper2notes/editor/package*.json ./paper2notes/editor/
RUN npm ci --prefix paper2notes/editor --omit=dev --ignore-scripts --no-audit --no-fund
COPY docs/notes-editing-v1.openapi.json ./docs/
COPY paper2notes/scripts/editable-source.mjs ./paper2notes/scripts/
COPY paper2notes/scripts/checks/leak-check.mjs ./paper2notes/scripts/checks/
COPY paper2notes/scripts/checks/leak/fingerprints.v1.json.gz ./paper2notes/scripts/checks/leak/
COPY paper2notes/editor/server.mjs paper2notes/editor/core.mjs paper2notes/editor/accounts.mjs paper2notes/editor/content.mjs paper2notes/editor/history.mjs paper2notes/editor/proposals.mjs paper2notes/editor/moderation.mjs paper2notes/editor/release.mjs ./paper2notes/editor/
USER node
ENV EDITOR_ENABLED=0 NODE_ENV=production
CMD ["node", "paper2notes/editor/server.mjs"]
