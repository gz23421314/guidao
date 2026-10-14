# Docker 本地使用说明

## 启动与访问

在项目根目录执行：

```sh
docker compose build
docker compose up -d --wait
docker compose ps -a
```

前端为 `http://127.0.0.1:4173/`，API 为 `http://127.0.0.1:5173/api/v1`。镜像仅用于本机运行，容器模拟 Cloudflare Worker、D1 和 R2，不调用线上数据库。

API 镜像按 `api/package-lock.json` 安装依赖并构建。迁移服务先应用待执行迁移，API 健康后启动前端。迁移历史、数据库和附件保存在命名卷 `orbit-local_orbit-data`，与原生运行的 `api/.wrangler/state/` 相互独立。

## 初始化与测试

构建后的 Worker 不包含 ChatGPT 本地模拟登录。全新测试数据库可使用既有冒烟脚本初始化合成管理员并验证业务：

```sh
docker compose exec -e WORKBENCH_TEST_OWNER_HEADER=1 api node tests/smoke.mjs
```

脚本使用源码中的测试账号 `local-admin` 和固定测试密码，并创建测试产品线、成员、任务、发布记录及附件。请使用专用测试数据；若管理员凭据已调整，脚本不能直接复用。已有业务数据库不要重新初始化。

检查代码与日志：

```sh
docker compose exec api npm run lint
docker compose exec api ./node_modules/.bin/tsc --noEmit
docker compose logs --tail=100 api migrate frontend
```

## 停止与重启

```sh
docker compose stop
docker compose up -d --no-build --wait
```

停止服务会保留数据库与附件。删除容器、镜像或数据卷前须获得确认，尤其不要直接执行带 `-v` 的清理命令。

## 容器网络受限时构建

本机使用 Linux ARM64 镜像。可在宿主机的隔离目录准备 npm 缓存，再作为命名构建上下文提供给 Docker；不会复制 macOS 的 `node_modules`：

```sh
mkdir -p .local-runtime/cache-fill .local-runtime/npm-seed/cache
cp api/package.json api/package-lock.json api/.npmrc .local-runtime/cache-fill/
npm ci --prefix .local-runtime/cache-fill --os=linux --cpu=arm64 --libc=glibc --ignore-scripts --cache .local-runtime/npm-seed/cache --prefer-offline --no-audit --no-fund
docker buildx build --build-context npm-cache=.local-runtime/npm-seed -f docker/api.Dockerfile -t orbit-api:local --load .
docker compose build frontend
docker compose up -d --no-build --wait
```

缓存上下文只参与依赖安装；构建和原生依赖安装脚本仍在 Linux 容器内运行。避免并行启动针对同一目录的安装进程。Wrangler 设置 `WRANGLER_HIDE_BANNER=true`，避免启动横幅中的联网版本检查阻塞本地迁移。

## 本地代理边界

Wrangler 模拟服务在 multipart 上传被提前拒绝后，紧接着的上传可能出现瞬态 503。冒烟测试在每次拒绝上传后增加合法会话的 GET 检查，验证服务仍正常，并提供完整请求边界供代理清理上传流。测试仍逐项检查权限拒绝、文件类型和上传成功状态；该调整没有修改业务权限或自动重试写请求。

如果下载速度过慢，可通过国内 npm 镜像补充缓存，但必须按原锁文件的 `integrity` 校验每个包；不能以更换版本或修改锁文件绕过校验。

## 2026-10-14 发布管理验证

- 新增发布迁移已应用到现有命名卷，API、前端容器健康。
- API 冒烟测试覆盖发布创建、版本说明、任务/BUG 关联、无效日期和跨产品线拒绝；通过。
- 新增发布记录可在发布管理页面查看，任务或 BUG 归档后仍显示关联名称。

## 2026-10-13 验证结果

- 四份迁移成功应用，再次运行迁移服务显示无待执行迁移。
- 前后端健康检查通过，前端 HTTP 返回 200。
- API 冒烟测试通过：登录、改密、产品线隔离、附件权限及类型、BUG、任务关联、子任务和归档、跨源拒绝。
- 浏览器管理员登录及产品路线图显示正常；前端来源跨端口登录、附件上传和下载通过。
- API 容器重建后，业务记录数量、附件 ID 和内容 SHA-256 一致。
- 容器内 TypeScript 检查通过；ESLint 无错误，有一处既有 `DbRow` 未使用警告。
