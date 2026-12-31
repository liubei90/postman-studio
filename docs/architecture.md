# 架构(Architecture)

本文件是模块地图:应用如何组成、模块如何关联、扩展点在哪。**改架构前先读本页**,重大结构决策要写 Agent Note。

## 组成

- `apps/web`:React 19 + Vite 客户端,只做操作与展示,经 HTTP 调用 `apps/api`。
- `apps/api`:Node HTTP Host,路由 → 服务 → 仓储(`node:sqlite`);执行请求、脚本、Cookie、导入导出与集合运行;`HttpFileService` 复用 `HttpService` 并由 `http-file-scripts` 求值内联 JS 模块,`AcpService`/`McpService` 提供 ACP 助手与工作区工具。
- `packages/shared`:Zod 契约、品牌 ID、`AppError`、默认值与 HTTP 助手。

## 分层

- 前端只做操作与展示:发送、持久化、脚本、Cookie、代码生成与 Runner 都在 Host;客户端仅保留响应体、发送状态等易失状态。
- 路由边界用 Zod 解析输入;控制器只解析、调用一个服务并映射响应;业务规则在 `apps/api/src/services`;SQL 隔离在 `apps/api/src/repositories`。
- 请求执行由 `HttpService` 承担:变量解析 → Pre-request 脚本 → URL/Header/Auth/Body → undici(手动重定向与超时)→ Cookie 落库 → Tests → 历史。脚本在 `node:vm` 中用 `pm` API 运行,变量改动回写仓储。
- 窄视口下侧栏变为抽屉,请求/响应改为纵向堆叠。
- ACP 助手:Web 经 `/api/acp/*` 驱动 `AcpService`;每个工作区 session 经 `/mcp` 使用绑定工作区的工具,工具调用现有 Service/Repository。

## 持久化

SQLite schema 由 `apps/api/migrations/*.sql` 定义并按文件名顺序执行;变更需新增迁移、重生成 `docs/persistence-catalog.md` 并补 `docs/persistence-changes` 记录。

## 扩展点

- 请求执行:在 `HttpService` 的 Body/Auth/Redirect 辅助函数上扩展,保持返回 `HttpResponseData`。
- 脚本 API:`script-runner.ts` 的 sandbox 对象是唯一注入点,新增 `pm` 能力需更新类型与测试。
- 契约:新字段先加 `packages/shared` schema 与 DTO,再改仓储、服务与前端。
- 测试:`apps/api/tests/harness.ts` 提供临时 SQLite Host 与本地 echo 服务。

决策记录在 [Agent Notes](../.agents/notes/README.md)。
