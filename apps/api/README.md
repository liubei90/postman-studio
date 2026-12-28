# Postman Studio Host

`apps/api` 是 Postman Studio 的 Host:前端所有网络请求、持久化、脚本执行与导入导出都经由这里完成。

## 分层

- `src/index.ts` / `src/application.ts`:启动配置、依赖装配、优雅关闭与客户端启动快照。
- `src/routes.ts` / `src/router.ts` / `src/server.ts`:薄控制器、路径参数分发、静态前端托管与统一 `ApiEnvelope` 错误映射。
- `src/services/`:业务规则。`http-service` 负责变量解析、URL/Header/Body/Auth 构建、undici 发包、重定向、Cookie 罐、响应截断与历史记录;`script-runner` 提供 `node:vm` 中的 Postman 脚本 API;`collection-service`、`environment-service`、`workspace-service` 处理资源写入;`transfer-service` 处理 Postman v2.1 导入导出;`curl-import`、`codegen-service`、`runner-service` 提供导入、代码片段与集合运行。
- `src/services/acp-service.ts`、`mcp-service.ts`、`mcp-tools.ts`:`AcpService` 以 stdio 管理一个 `dsh --profile acp` 子进程并按工作区维护 ACP session;`McpService` 在 `/mcp` 提供受进程 token 保护的 Streamable HTTP MCP 端点;`mcp-tools` 将工作区资源工具绑定到现有 Service 与 Repository。
- `src/repositories/`:基于 `node:sqlite` 的 SQL 访问,JSON 列在读取时经 Zod 校验。
- `src/db/`:连接打开、事务助手与只向前执行的迁移运行器;迁移文件位于 `migrations/`。

## 运行

`pnpm run build:artifacts` 编译后,`pnpm start` 启动 `lib/index.js`。环境变量见仓库根 [README](../../README.md) 与下方 ACP 配置表。

## 端点分组

- `/api/state`、`/api/settings`、`/api/workspaces/*`:快照、设置、工作区与 UI 状态。
- `/api/collections/*`、`/api/folders/*`、`/api/requests/*`:集合树与请求 CRUD/复制/导出。
- `/api/environments/*`、`/api/import/*`、`/api/curl/import`:环境、Postman JSON 与 cURL 导入导出。
- `/api/http/send`、`/api/http-file/send`、`/api/codegen`、`/api/runner/run`:请求执行、HTTP 文件请求执行、代码生成与集合运行。
- `/api/history/*`、`/api/cookies/*`:历史与 Cookie 罐。
- `/api/acp/state`、`/api/acp/connect`、`/api/acp/config`、`/api/acp/send`、`/api/acp/cancel`、`/api/acp/reset`:读取 ACP 对话状态、预先建立 session 加载模型选项、修改模型或推理强度、提交 prompt、取消当前 turn 与清空工作区对话/ACP session。
- `/mcp`:Streamable HTTP MCP 端点;URL 携带进程随机 token 与 `workspaceId`,由 ACP session 挂载给 Agent,不由浏览器直接调用。

## ACP 与 MCP

- `AcpService` 通过 `@agentclientprotocol/sdk` 启动并管理一个 ACP stdio 子进程,完成 `initialize`、`session/new`、`session/prompt`、`session/cancel` 与 `session/close`。每个工作区拥有独立 session、消息与工具调用状态;同一进程可承载多个工作区 session。应用关闭时结束 stdin、在宽限期内等待退出并回收子进程。
- `session/new` 将 `/mcp` 作为 HTTP MCP server 挂载给 Agent,cwd 默认使用数据目录下的 `acp-workspace`。`McpService` 为每个 Host 进程生成随机 token;收到 `/mcp` 请求时校验 token 与 `workspaceId`,再把工具绑定到该工作区。所有工具校验目标资源属于绑定工作区,越界访问返回 `NOT_FOUND`。
- `mcp-tools.ts` 暴露工作区概览、集合/文件夹/请求/环境/HTTP 文件/历史/Cookie 的查询与写入(含复制、导入导出)、`send_request`、`send_http_file_request`、`run_collection`、`set_active_environment` 与 `generate_code`;写操作复用 `CollectionService`、`EnvironmentService`、`HttpService`、`HttpFileService`、`RunnerService`、`TransferService` 与 `CodegenService`。
- 模型与推理强度来自 ACP 标准 `session/set_config_option` 选项:`session/new` 返回的 `model`(按 provider 分组的模型列表)与可选的 `reasoning_effort` 投影到 `AcpWorkspaceState.configOptions`;`POST /api/acp/connect` 可在无 prompt 时先建立 session 加载选项,`POST /api/acp/config` 校验选项与取值后调用 `session/set_config_option`。成功选择按工作区在 Host 内存中记住,并在 `reset` 后的新 session 上自动重放;运行中的 turn 禁止修改,Agent 的 `config_option_update` 通知同步更新选项。
- Provider 配置镜像:DSH 的 `acp` profile 自身不含 `web` profile 的提供商配置。Host 启动 ACP 子进程时读取 source profile 的 `cordis.patch.yml`,只提取 `llm-*` 行及 `insert` 中的 LLM 插件行(保留 `!!js` 表达式,不复制 UI/MCP 等无关行),写入权限 0600 的临时文件并通过 `--patch` 传给 DSH;子进程退出或关闭时删除临时目录。自定义非 DSH ACP 命令(参数不含 `--profile`)不追加该参数;修改 DSH provider 配置后需重启 Host 生效。
- stdio MCP 入口:`apps/api/src/mcp-stdio.ts` 构建为 `apps/api/lib/mcp-stdio.js`,也可用 `pnpm run mcp:stdio` 启动;它直接打开 Postman Studio SQLite 数据库并注册与 `/mcp` 相同的工具,不需要 Host 或 token,可与运行中的 Host 通过 WAL 共享数据库(stdio 写入后 Host 页面需刷新,HTTP 文件响应捕获按进程隔离)。工作区优先由 `--workspace <id>`/`--workspace-id <id>` 指定,其次 `POSTMAN_STUDIO_MCP_WORKSPACE_ID`,否则使用数据库 active workspace;连接建立后绑定固定,切换工作区需重新连接。`stdout` 仅承载 MCP JSON-RPC,诊断写 `stderr`;stdin 关闭或收到 SIGINT/SIGTERM 时关闭服务和数据库。DSH web profile 可直接使用 `@deepseek-ai/dsh-mcp-client` 的 `transport: stdio`、`command: node`、`args: ["<repo>/apps/api/lib/mcp-stdio.js"]`(可选追加 `--workspace <id>` 或在 `env` 传入与 Host 一致的 `POSTMAN_STUDIO_DATA_DIR`/`POSTMAN_STUDIO_DB`)。
- 自动权限批准默认开启,`allow_once` 优先于 `allow_always`;关闭后所有权限请求返回 `cancelled`。ACP 启动、prompt 或取消失败写入 `AcpWorkspaceState.error` 与对应的 Assistant 消息;MCP 工具错误通过 `CallToolResult.isError` 文本返回。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `POSTMAN_STUDIO_ACP` | `1` | 启用 ACP 助手;设为 `0` 时 `/api/acp/state` 返回禁用错误且 `/api/acp/send` 返回 400 |
| `POSTMAN_STUDIO_ACP_COMMAND` | 自动检测 | ACP 服务可执行文件;未设置时使用 `DSH_INSTALL_DIR/lib/bin.js`(通过 `DSH_NODE_EXECUTABLE` 或当前 Node 运行),否则使用 PATH 上的 `dsh` |
| `POSTMAN_STUDIO_ACP_ARGS` | 见说明 | JSON 字符串数组;显式命令默认 `["--profile","acp"]`,自动检测 DSH 时默认 `["<bin.js>","--profile","acp"]` |
| `POSTMAN_STUDIO_ACP_CWD` | `<dataDir>/acp-workspace` | ACP session 的 cwd 与子进程工作目录;启动时自动创建 |
| `POSTMAN_STUDIO_ACP_AUTO_APPROVE` | `1` | 是否自动允许 ACP 工具权限请求;设为 `0` 时全部拒绝 |
| `POSTMAN_STUDIO_ACP_TIMEOUT_MS` | `600000` | 单次 ACP prompt 超时毫秒数;取消请求另有 5 秒宽限,超时后写入错误 |
| `POSTMAN_STUDIO_ACP_SOURCE_PROFILE` | `DSH_PROFILE` 或 `web` | 读取哪个 DSH profile 的 `cordis.patch.yml` 作为 provider 配置来源;设为 `none` 关闭镜像,设为 `acp` 视为无镜像 |
| `DSH_HOME` | `~/.dsh` | DSH 家目录;用于定位 source profile 配置与共享凭据 |
| `POSTMAN_STUDIO_MCP_MAX_CHARS` | `200000` | 单个 MCP 工具文本结果上限;超出时截断并附提示 |
| `POSTMAN_STUDIO_MCP_WORKSPACE_ID` | 空(当前 active workspace) | stdio MCP 入口绑定的工作区 id;仍可被 `--workspace` 参数覆盖 |

## 失败语义

- 请求校验失败返回 `400 BAD_REQUEST`;缺失实体返回 `404 NOT_FOUND`;错误方法返回 `405 METHOD_NOT_ALLOWED`。
- 发送请求时的 DNS、TLS、超时、无效 URL、未解析脚本错误等作为 `HttpResponseData.error` 返回在正常信封内,并写入历史。
- HTTP 文件响应变量(`@token = #res1.data.token`)在 Host 解析:每次发送后按 `# @name` 或 1-based `resN` 缓存最新响应体并记录请求指纹;后续请求发送前解析静态与响应变量,缺失/过期/JSON 或路径错误返回 `400 BAD_REQUEST` 且不发送该请求。缓存仅在 Host 内存,重启或更换 collection 内容需重新运行上游请求。
- 所有响应为 `ApiEnvelope<T>`;内部错误只记录到 Host 日志,不向客户端暴露堆栈或 SQL。
- `/mcp` 缺少或提供错误 token 时返回 `401` JSON-RPC 错误,未知工作区返回 `404`;MCP 工具内部业务失败以 `isError` 文本返回而不修改 Host 路由语义。
