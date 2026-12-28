FROM node:24-bookworm-slim AS build
# Keep intermediate build artefacts in one layer on disk-constrained hosts.
RUN --mount=type=bind,target=/src,readonly \
    --mount=type=secret,id=proxy_ca \
    set -eu; \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi; \
    mkdir -p /build /release/data; \
    cd /build; \
    cp -R /src/apps /src/packages /src/package*.json /src/tsconfig*.json /src/vite.config.ts .; \
    npm ci --no-audit; \
    npm run build; \
    npm prune --omit=dev --no-audit; \
    mv package.json node_modules dist /release/

FROM node:24-bookworm-slim
COPY --from=build --chown=node:node /release /app
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1))"
CMD ["node","dist/apps/server/index.js"]
