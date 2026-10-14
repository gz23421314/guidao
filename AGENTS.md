# Repository Guidelines

## 项目结构与模块组织

Orbit 是中文项目与任务工作台，当前目录为源码导出包。

- `frontend/dist/`：可直接编辑的 HTML、CSS 和 JavaScript 源码，无独立前端构建步骤。
- `api/app/`：Vinext/React 页面及 API 路由，包括 `api/v1` 和附件接口。
- `api/lib/`：认证、连接器集成和共享逻辑。
- `api/db/`、`api/drizzle/`：Drizzle 数据模型和按顺序执行的 D1 SQL 迁移，包含发布记录及发布关联任务/BUG 的表。
- `api/components/`、`api/hooks/`、`api/public/`：UI 组件、Hooks 和静态资源。
- `api/tests/smoke.mjs`：API 集成冒烟测试。
- `frontend/docs/`、`api/docs/`、`本地开发说明.md`：实施计划、安全说明与本地启动指南。

## 构建、测试与开发命令

需要 Node.js ≥22.13、npm 和 Python 3。以下命令在 `api/` 中执行：

- `npm ci`：按锁文件安装依赖。
- `npm run dev`：启动本地 API，默认地址为 `127.0.0.1:5173`。
- `npm run lint`：运行 ESLint，检查 Next.js 和 TypeScript 规范。
- `npm run build`：生成 Worker 构建产物和本地 Wrangler 配置。
- `npm start`：在本地预览已构建的 Worker。
- `npm run db:generate`：数据模型调整后生成迁移文件。
- `node tests/smoke.mjs`：验证正在运行的本地 API。

在项目根目录启动前端：

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory frontend/dist
```

数据库初始化遵循 `本地开发说明.md`，禁止重复执行已应用的迁移。发布记录保存在 D1，并按产品线与任务/BUG 建立关联。

Docker 本机部署在根目录执行 `docker compose build` 和 `docker compose up -d --wait`；迁移、持久化与网络受限时的构建方法见 `docs/Docker本地使用说明.md`。

## 编码风格与命名约定

遵循相邻代码风格：使用两空格缩进，函数和变量采用 camelCase，React 组件采用 PascalCase。API TypeScript 启用严格检查，路径别名为 `@/*`。保留现有文件约定和引入的 UI 组件源码。

用户提示、日志和新增方法注释使用中文；注释说明用途、设计原因和特殊处理。修改范围应聚焦当前需求，避免无关重构和格式化。

## 测试指南

现有测试使用 Node.js 的 `node:assert/strict`，未配置覆盖率门槛或 `npm test` 脚本。冒烟测试应连接专用本地数据库：测试会创建账号、业务记录和附件，并依赖预设管理员凭据。

修复缺陷时优先在 `api/tests/smoke.mjs` 增加回归断言，重点验证权限、产品线隔离、附件和任务关联。前端变更需在端口 4173 手动验证相关流程。

## 提交与 Pull Request 规范

当前导出包没有 Git 历史，无法核实既有提交惯例。建议提交信息简短、明确，以动作描述本次变更。

PR 应说明行为变化、关联问题、验证结果及数据库迁移影响；涉及界面变化时附截图。

## Agent 操作安全与配置

Git 修改、删除、依赖变更、打包构建、版本调整和部署前，必须获得用户明确授权。禁止将 `.wrangler/state/`、运行时状态、凭据、会话和真实附件提交或分享。

使用本地环境验证；配置中保留的站点标识不代表生产操作授权。
