ARG NODE_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ARG BUILD_IMAGE=node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
FROM ${BUILD_IMAGE} AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY server ./server
COPY web ./web
COPY bench ./bench
COPY tests ./tests
COPY data ./data
COPY tsconfig.json ./
RUN npm run build && npm test && npm prune --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}
ARG BUILD_REVISION=local
LABEL org.opencontainers.image.revision="${BUILD_REVISION}"
ENV BUILD_REVISION="${BUILD_REVISION}"
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/twiggy.sqlite
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/server ./server
COPY --from=builder /app/bench ./bench
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/data ./data
COPY --from=builder /app/dist ./dist
COPY evidence/official.json ./evidence/official.json
RUN mkdir var && chown node:node var
USER node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1))"
CMD ["node","server/main.ts"]
