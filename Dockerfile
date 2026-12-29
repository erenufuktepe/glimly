# syntax=docker/dockerfile:1
# The device image: the Glimly server and web app, plus `glimly-cli` for the host's scripts.
# Built per platform (linux/arm64 for the device, linux/amd64 for CI), so `npm ci` fetches that platform's sharp.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build \
  && npm prune --omit=dev \
  # Readable by any uid: compose runs the container as the device user.
  && chmod -R a+rX dist dist-server node_modules package.json

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    GLIMLY_HOME=/data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
RUN printf '#!/bin/sh\nexec node /app/dist-server/cli.js "$@"\n' > /usr/local/bin/glimly-cli \
  && chmod 755 /usr/local/bin/glimly-cli \
  # Writable by any uid when nothing is mounted; the device mounts its own folders here.
  && mkdir -p /data/config /data/photos /data/cache \
  && chmod 1777 /data/config /data/photos /data/cache
VOLUME ["/data/config", "/data/photos", "/data/cache"]
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist-server/main.js"]
