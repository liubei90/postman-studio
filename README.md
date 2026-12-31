# Postman Studio

Postman Studio 是本地优先的 Postman 风格 API 客户端:前端负责操作展示,Host 负责发包、脚本、Cookie、导入导出与代码片段,集合存于 SQLite;无需账号登录,打开即用。

![Postman Studio](docs/images/postman-studio.png)


## 功能

- **界面布局**:无顶部栏;workspace 切换在左侧面板顶部,搜索/主题/设置/Cookie 在图标栏,侧栏可折叠。
- **集合与请求**:工作区、集合、嵌套文件夹、请求与 HTTP 文件;增删改查/复制/重命名;集合树可拖拽排序与跨集合移动;标签页、草稿与布局刷新后恢复;支持 Postman v2.1 导入导出与 cURL 导入/Copy as cURL。
- **HTTP 文件**:`.http` 支持变量/响应变量 `@token = #res1.data.token`(`resN`/`# @name`)、内联 `# @script` JS 模块与 `{{@module.expr}}` 实时计算([说明](apps/api/README.md#http-文件脚本))、`###`、注释、头与体;CodeMirror 编辑保存,悬浮看变量值,Run 内联响应,长响应可折叠/Preview。
- **ACP 助手**:经 DSH ACP、`/mcp` 或 stdio 操作当前工作区,可选模型与推理;见 [配置](apps/api/README.md)。
- **Weststar 桌面壳**:Windows 单文件 exe 打包 Weststar `--app`、Host 与前端;见 [desktop/weststar](desktop/weststar/README.md)。
- **请求配置**:15 种 HTTP 方法、Query Params(含 Bulk Edit)、Path Variables、Headers、Authorization(No Auth、Inherit、Bearer Token、Basic Auth、API Key、OAuth 2.0 Token)、Body(none、raw、form-data、x-www-form-urlencoded、binary、GraphQL)、每请求重定向/SSL/Cookie/超时设置。
- **变量与脚本**:全局、集合、环境、Local/iterationData 优先级解析与 `{{$guid}}` 等动态变量;请求与集合级 Pre-request / Tests 脚本,提供 `pm.environment`、`pm.globals`、`pm.collectionVariables`、`pm.variables`、`pm.iterationData`、`pm.request`、`pm.response`、`pm.test`、`pm.expect`(Chai)、`pm.sendRequest`、`pm.execution.setNextRequest` 与 console 捕获。
- **Response 与原始报文**:状态/耗时/大小、Pretty/Raw/Preview、Headers、Cookies、Test Results、重定向与截断提示;发送后 Raw Request/Raw Response 展示实际行/头/体并可复制,二进制按 base64 展示。
- **环境与历史**:环境/Globals 变量表(Initial/Current、Secret、启用开关)、激活环境切换;请求历史搜索、重放与删除。
- **其他工具**:Collection Runner(迭代、延迟、数据文件、停止策略、下一请求与汇总)、Cookie 管理器、代码生成(14 种语言)、全局搜索、主题、设置与清理。

## 快速开始

需要 Node.js `>=24.9`(使用内置 `node:sqlite`)与 pnpm 11。

```sh
pnpm install
pnpm run build
pnpm start        # 打开 http://127.0.0.1:4810
```

开发时并行运行两个进程:API `pnpm run dev`(4810)与 Vite 前端 `pnpm run dev:web`(5173,代理 `/api`)。

数据库默认位于 `~/.local/share/postman-studio/postman-studio.db`,首次启动自动建库并执行迁移。


## MCP

- HTTP: Host 提供 Streamable HTTP `/mcp`(进程随机 token + `workspaceId`,ACP 自动挂载)。
- stdio: `pnpm run build` 后运行 `node apps/api/lib/mcp-stdio.js [--workspace <id>]`;无需 Host/token,直接打开同一 SQLite,默认绑定 active workspace(可用 `--workspace` 或 `POSTMAN_STUDIO_MCP_WORKSPACE_ID`),与 Host 共享 WAL。
- DSH web profile (`~/.dsh/profiles/web/cordis.patch.yml`) 添加 `@deepseek-ai/dsh-mcp-client`:`serverName: postman_studio`、`transport: stdio`、`command: node`、`args: ["<repo>/apps/api/lib/mcp-stdio.js"]`;工具前缀 `mcp__postman_studio__`。详见 [API README](apps/api/README.md)。

## 配置

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` / `POSTMAN_STUDIO_PORT` | `4810` | Host 监听端口 |
| `HOST` | `127.0.0.1` | Host 绑定地址 |
| `POSTMAN_STUDIO_DATA_DIR` | `~/.local/share/postman-studio` | 数据目录 |
| `POSTMAN_STUDIO_DB` | `<dataDir>/postman-studio.db` | 显式数据库路径 |
| `POSTMAN_STUDIO_STATIC_DIR` | `apps/web/dist` | 前端构建产物目录 |
| `POSTMAN_STUDIO_SCRIPT_TIMEOUT_MS` | `10000` | 单个脚本执行上限 |
| `POSTMAN_STUDIO_HISTORY_LIMIT` | `500` | 每个工作区保留的历史条数 |
| `POSTMAN_STUDIO_MAX_JSON_BYTES` | `33554432` | API JSON 请求体上限 |

## 结构

- [apps/web](apps/web/README.md):React 19 + Vite 前端,只做操作与展示。
- [apps/api](apps/api/README.md):Node HTTP Host、SQLite 仓储、迁移与业务服务。
- [packages/shared](packages/shared/README.md):前后端共享 Zod schema、品牌 ID、`AppError` 错误体系、默认值与工厂。
- [desktop/weststar](desktop/weststar/README.md):Windows Weststar 桌面壳、NSIS 打包与构建说明。
- 架构细节见 [docs/architecture.md](docs/architecture.md);决策记录见 [.agents/notes/](.agents/notes/README.md)。

## 质量门禁

```sh
pnpm run test          # Vitest 单元与集成(真实 SQLite + 本地 HTTP 目标)
pnpm run lint
pnpm run typecheck
pnpm run doc-sync
pnpm run build
pnpm run check:all     # 以上门禁的聚合
```

## 当前范围说明

- 账号、登录、团队与权限按需求不实现;所有数据留在本机,无云同步。
- 主机执行 HTTP/HTTPS;WebSocket、gRPC、GraphQL Schema Introspection 与 Mock Server 尚未提供。
- Authorization 的 Digest、Hawk、AWS Signature、NTLM、EdgeGrid、ASAP、OAuth 1.0 保留枚举但未实现签名流程;OAuth 2.0 目前使用手填/变量访问令牌,不做登录授权码换取。
- HTTP 文件支持内联同步 JS 模块,不支持 IntelliJ 风格 pre-request 脚本块、文件引用与 GraphQL;响应变量需先运行上游请求(捕获在内存,重启后重跑)。
- 界面文案统一为中文,通过 i18n 字典集中管理。
