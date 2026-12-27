ARG NODE_IMAGE=node:24.21.0-trixie-slim@sha256:173f125896c3b47ddf056734c7ea789d04595a6a08769a8f78e0df642781fb66
ARG BUILD_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ARG RUNTIME_IMAGE=cgr.dev/chainguard/glibc-dynamic@sha256:8d154854285799e1f29d173513103a977f92d5445dd67477cda6d81c63f6042d
FROM ${NODE_IMAGE} AS node-runtime
FROM ${BUILD_IMAGE} AS speech
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl cmake dpkg-dev g++ libsonic-dev make xz-utils \
    && rm -rf /var/lib/apt/lists/*
COPY scripts/ci/build-speech.sh /build-speech.sh
RUN bash /build-speech.sh /speech

FROM ${BUILD_IMAGE} AS builder
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip ONNXRUNTIME_NODE_INSTALL=skip
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY server ./server
COPY web ./web
COPY bench ./bench
COPY tests ./tests
COPY data ./data
COPY evidence/official.json ./evidence/official.json
COPY scripts/discovery-model.mjs scripts/voice-model.mjs ./scripts/
RUN node scripts/discovery-model.mjs && node scripts/voice-model.mjs
COPY tsconfig.json ./
RUN npm run build && npm test && npm prune --omit=dev --no-audit --no-fund \
    && mkdir -p /runtime-data

ARG BUILD_INSTANCE
ARG BUILD_REVISION=local
RUN node -e "require('node:fs').writeFileSync('/app/source-revision',process.env.BUILD_REVISION)"
RUN node -e "require('node:fs').writeFileSync('/app/build-instance',process.env.BUILD_INSTANCE||crypto.randomUUID())"

FROM ${RUNTIME_IMAGE}
ARG BUILD_REVISION=local
LABEL org.opencontainers.image.revision="${BUILD_REVISION}"
ENV BUILD_REVISION="${BUILD_REVISION}"
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/twiggy.sqlite HOME=/data
WORKDIR /app
ENV PATH="/usr/local/bin:/usr/bin:/bin"
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=speech /speech/ /usr/local/
COPY --from=builder /app/build-instance ./build-instance
COPY --from=builder /app/source-revision ./source-revision
COPY --chown=1000:1000 --from=builder /runtime-data/ /data/
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/server ./server
COPY --from=builder /app/bench ./bench
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/data ./data
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/evidence/official.json ./evidence/official.json
COPY --chown=1000:1000 --from=builder /app/var/discovery-model ./var/discovery-model
COPY --chown=1000:1000 --from=builder /app/var/voice-model ./var/voice-model
COPY --chown=1000:1000 --from=builder /app/var/voice-small ./var/voice-small
USER 1000:1000
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node","-e","fetch('http://127.0.0.1:'+process.env.PORT+'/ready').then(r=>process.exit(r.ok?0:1))"]
CMD ["node","server/main.ts"]
