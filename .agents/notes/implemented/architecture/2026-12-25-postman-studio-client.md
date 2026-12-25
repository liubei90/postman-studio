# Agent Note: 本地优先的 Postman 风格 API 客户端

Status: implemented

## Problem

用户需要一个与 Postman 展示和操作一致的 API 客户端,但不需要账号与权限体系。seed 仓库 `dsh-dev-kit` 只有全栈 TypeScript 骨架与门禁,没有业务模块;需要在不污染 seed 仓库的前提下,把 HTTP 发送、集合管理、脚本与 SQLite 持久化落到 Host,并保持前端只做操作与展示。

## Decision

建立独立仓库 `postman-studio`,沿用 seed 的 pnpm workspace、`apps/web` + `apps/api` + `packages/shared` 分层、门禁与文档体系。

- **Host 承接所有功能**:`apps/api` 提供 HTTP API;请求发送由 `HttpService` 经 undici 完成,脚本在 `node:vm` 以 `pm` API 运行,集合运行器、Cookie 罐、Postman v2.1 / 环境导入导出、cURL 解析与代码片段生成都在 `apps/api/src/services`。
- **共享契约**:`packages/shared` 用 Zod 4 schema 定义所有请求/响应/实体与默认工厂,所有错误继承 `AppError`,ID 使用品牌类型。
- **SQLite 持久化**:使用 Node 24 内置 `node:sqlite`,迁移文件在 `apps/api/migrations`,JSON 列由仓储层用共享 schema 重新校验;集合、文件夹、请求、环境、历史、Cookie、设置与 UI 状态全部落库。
- **前端只操作与展示**:`apps/web` 使用 React 19 + Vite,状态集中在 `src/state/store.tsx`;所有持久化与网络发送都经 `/api`。打开标签页、草稿、布局尺寸与活动环境写回 `workspace_ui_state`,响应体与发送中的状态只保留在当前页面内存。
- **构建/类型检查**:Web 端用独立 `tsconfig.json`(Bundler 解析、`noEmit`)做类型检查并用 Vite 产出 `apps/web/dist`;API/共享包仍以 NodeNext 产出 `lib`,由 `build:check` 校验产物平面。
- **文档门禁**:`verify-md-wrap` 屏蔽持久化变更记录的 `Schema-Digest`/`Predecessor` 元数据行,因为该格式要求同一段内相邻两行而普通 Markdown 段落门禁会把它们判为硬折行。

## Alternatives considered

**把发包与存储放到浏览器**:IndexedDB + 浏览器 fetch 会被同源策略、CORS 与跨域 Cookie 限制,且无法满足"Host 端承接具体功能"的要求,因此否决。

**使用 Electron/Tauri 桌面壳**:Postman 桌面形态更接近,但增加打包与跨平台维护成本;Web 前端由本地 Host 托管已具备相同交互模型,后续可在 Host 外加桌面壳,不改变业务层。

**用 ORM 或 better-sqlite3**:需要原生编译或额外依赖;Node 24 自带 `node:sqlite` 足够本地单用户负载,并保持零原生依赖,因此选择内置驱动。

**在 seed 仓库内直接开发**:会混合模板资产与业务代码,也违背"单开独立仓库"的要求,因此复制后重新初始化独立 git 仓库。

## Consequences

- 账号、云同步与团队权限不在范围内;所有数据只在本机 SQLite。
- 当前执行 HTTP/HTTPS;WebSocket、gRPC、Mock Server 与部分 Authorization 类型(Digest、Hawk、AWS SigV4、NTLM 等)保留枚举但未实现;细节记录在根 README 的范围说明。
- 前端构建与 API 构建分离:修改共享契约后需先编译 `packages/shared`,否则 Web 端类型检查会读取旧的 `lib` 或源码;根 `pnpm run build` 已按依赖顺序执行。
- 集成测试通过 `apps/api/tests/harness.ts` 启动临时 SQLite Host 与本地 echo 服务,不依赖外网,可作为后续功能的回归基线。
