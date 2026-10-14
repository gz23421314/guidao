FROM node:22-bookworm-slim AS npm-cache
RUN mkdir /cache

FROM node:22-bookworm-slim AS build
WORKDIR /app

COPY api/package.json api/package-lock.json api/.npmrc ./
# 可通过同名构建上下文预填缓存，容器网络受限时仍按锁文件安装 Linux 依赖。
RUN --mount=type=bind,from=npm-cache,source=/cache,target=/seed-cache \
    mkdir -p /root/.npm && cp -a /seed-cache/. /root/.npm/ && npm ci --prefer-offline --no-audit --no-fund
COPY api/ ./

# 只在本机构建中允许前端的明确来源，保持线上默认配置不变。
ENV ORBIT_LOCAL_DOCKER=1
RUN npm run build && node --input-type=module -e 'import fs from "node:fs"; const p="dist/server/wrangler.json"; const c=JSON.parse(fs.readFileSync(p,"utf8")); for(const db of c.d1_databases) db.migrations_dir="/app/drizzle"; fs.writeFileSync(p,JSON.stringify(c));'

# 运行镜像只复制应用，避免携带构建用 npm 缓存和重复的目录所有权层。
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
COPY --from=build --chown=node:node /app/ ./
RUN chown node:node /app

ENV CI=true WRANGLER_SEND_METRICS=false CLOUDFLARE_CF_FETCH_ENABLED=false WRANGLER_HIDE_BANNER=true ORBIT_LOCAL_DOCKER=1
USER node
RUN mkdir -p .wrangler/state .sites-runtime
EXPOSE 5173
CMD ["node", "--import", "./scripts/sites-env.mjs", "./node_modules/wrangler/bin/wrangler.js", "dev", "--config", "dist/server/wrangler.json", "--local", "--persist-to", ".wrangler/state", "--ip", "0.0.0.0", "--port", "5173", "--inspector-port", "0"]
