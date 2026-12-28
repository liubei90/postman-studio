# Agent Note: 应用内 ACP 助手与工作区 MCP 工具

Status: implemented

## Problem

Postman Studio 的工作区、集合、请求、环境与 HTTP 文件都保存在本地 SQLite,已有 HTTP API 只服务前端界面。用户希望在应用内直接通过 DeepSeek Harness 的 ACP Agent 操作当前工作区:读取与修改所有内容、发送 HTTP 请求、分析响应,并得到可见的流式交互;该能力不应绕过现有业务规则、工作区隔离、脚本沙箱、Cookie 罐、历史或 Runner。

## Decision

- **ACP 客户端在 Host**:`AcpService` 启动并拥有一个 `dsh --profile acp` 子进程(或通过环境变量指定兼容 ACP stdio 命令),使用 `@agentclientprotocol/sdk` 完成 `initialize`、`session/new`、`session/prompt`、`session/cancel` 与 `session/close`。每个工作区拥有独立 session、消息列表与工具调用状态,Web 只经 `/api/acp/*` 轮询状态、发送 prompt、取消或清空对话。
- **工作区 MCP 端点**:Host 暴露 `/mcp` Streamable HTTP 端点(`@modelcontextprotocol/server` 与 Node adapter),每个进程生成随机 token;请求必须携带 token 与 `workspaceId`。`AcpService` 在 `session/new` 中把该端点作为 HTTP MCP server 挂载给 Agent,因此 ACP 进程获得按当前工作区绑定的工具。
- **stdio MCP 入口**:新增独立可执行入口 `apps/api/src/mcp-stdio.ts`(构建为 `apps/api/lib/mcp-stdio.js`),使用 `@modelcontextprotocol/server/stdio` 的 `serveStdio` 暴露同一组工作区工具;`McpService` 抽出共享的 `McpServer` 工厂供 HTTP handler 与 stdio 复用。stdio 进程直接 `createApplication` 打开同一 SQLite(与 Host 可同时通过 WAL 访问)而不需要运行 Host 或 token;工作区选择优先级为 `--workspace`/`--workspace-id` > `POSTMAN_STUDIO_MCP_WORKSPACE_ID` > 数据库 active workspace,绑定在连接生命周期内固定。标准输出只写 JSON-RPC 帧,启动/关闭诊断写 stderr;stdin 结束或 SIGINT/SIGTERM 时关闭 stdio handle 与数据库后退出。
- **工具复用业务层**:`mcp-tools.ts` 注册集合、文件夹、请求、环境、HTTP 文件、历史、Cookie 的查询与写入(含复制、导入导出)、`send_request`、`send_http_file_request`、`run_collection`、`set_active_environment` 与 `generate_code`。每个工具先校验目标资源归属绑定工作区,再调用既有 Service/Repository,复用变量解析、脚本、重定向、Cookie、历史与响应截断,不在 MCP 层重写规则。
- **模型与推理强度选择**:DSH ACP 的 `session/new` 返回标准 `configOptions`(按 provider 分组的 `model` 列表与 `reasoning_effort`),Host 将其规范化为 `AcpWorkspaceState.configOptions`;面板打开时通过 `POST /api/acp/connect` 先建立 session 并显示当前模型与推理强度,模型下拉按 provider 分组并显示当前 provider 分组徽标,配置栏通过 `POST /api/acp/config` 调用 `session/set_config_option` 更新。成功选择按工作区记录在 Host 内存并写入 `desiredConfig`,在 `reset` 创建的新 session 上自动重放;运行中的 turn 禁止修改,`config_option_update` 通知同步状态。
- **复用活动 DSH profile 的 Provider 配置**:DSH 的 `acp` profile 自身为空 patch,不会继承 `web` profile 的 provider 配置。Host 在启动 ACP 子进程时读取 source profile(默认 `DSH_PROFILE` 或 `web`)的 `cordis.patch.yml`,筛选 `llm-*` 行与 `insert` 中的 LLM 插件行,保留 `!!js` 表达式并丢弃 UI/MCP 等无关行,写成权限 0600 的临时文件通过 `--patch` 传给 DSH;子进程退出或关闭时清理。source profile 由 `POSTMAN_STUDIO_ACP_SOURCE_PROFILE` 覆盖,`none` 可关闭;非 DSH 自定义 ACP 命令不追加 `--patch`。
- **权限与生命周期**:ACP 权限请求由 Host 自动选择 `allow_once`(否则 `allow_always`);`POSTMAN_STUDIO_ACP_AUTO_APPROVE=0` 时拒绝所有权限请求。ACP 子进程工作目录默认隔离在数据目录下的 `acp-workspace`;应用关闭时结束 stdin、在宽限期等待退出并回收子进程。prompt 有可配置超时,取消有 5 秒宽限期,超时/启动失败会落到工作区 ACP 状态与对应 Assistant 消息。
- **前端体验**:`AcpPanel` 从左侧图标栏或底部 `ACP` 按钮打开并在当前工作区右侧停靠;窄视口变为覆盖抽屉。面板展示状态/工作区范围、推理折叠、流式文本、工具调用卡片(标题、状态、可展开详情)、错误与空态;运行时每 500ms 轮询 ACP 状态并每 1.5 秒刷新工作区快照,结束后再刷新一次,使 Agent 的写操作立即反映到侧栏与编辑器。输入支持 Enter 发送、Shift+Enter 换行;Stop 取消当前 turn,New conversation 取消并关闭 ACP session 后清空本地对话。
- **配置与文档**:配置项与端点契约记录在 [API README](../../../../apps/api/README.md),面板行为与截图记录在 [Web README](../../../../apps/web/README.md),模块关系记录在[架构地图](../../../../docs/architecture.md)。

## Alternatives considered

**让 Web 直接启动 ACP 子进程**:浏览器无法管理本地 stdio 子进程,也会把 MCP 连接、ACL 与凭据放到前端;选择 Host 持有进程、session 和 MCP 工具端点,Web 只做展示与操作。

**为 ACP 单独实现一套工具/DAO**:会复制变量解析、脚本沙箱、Cookie、历史与工作区校验逻辑,导致 HTTP API 与 Agent 行为漂移;选择把 MCP 工具作为现有 Service 的薄适配层并统一做工作区归属校验。

**让 Agent 通过本地文件直接读写 SQLite 或应用源码**:绕过业务规则、脚本沙箱与写入校验,也会让 Agent 的文件工具接触无关路径;选择只通过带 token/workspace 绑定的 MCP 工具操作工作区,并把 ACP cwd 隔离在 `acp-workspace`。

**把 ACP 状态持久化进 SQLite**:当前对话是临时交互状态,Host 重启后重新建立 session 即可;持久化会引入迁移与清理语义,且 Agent 对工作区的修改本身已通过既有资源表落库,因此保持 ACP 对话状态在 Host 内存。

## Consequences

- 应用新增 `@agentclientprotocol/sdk`、`@modelcontextprotocol/server`、`@modelcontextprotocol/node` 运行时依赖与 `@modelcontextprotocol/client` 测试依赖;这些库随 Host 构建,不进入浏览器打包。
- ACP 能力依赖本地可用的 DeepSeek Harness CLI 或兼容 ACP 命令;未安装时其他功能不受影响,面板显示禁用或启动错误。默认自动批准工具权限适合本地优先的单用户 Host;需要人工拒绝时设置 `POSTMAN_STUDIO_ACP_AUTO_APPROVE=0`。
- MCP token 只在进程内生成并随 `session/new` 传给 ACP 子进程,不通过 HTTP API 暴露;Host 重启后旧 session 与 token 失效,ACP 对话从空状态重新开始。
- stdio MCP 不需要 token、可与 Host 并行运行并共享 SQLite 数据库;其工作区绑定在连接建立时固定,切换 active workspace 或运行配置后需重连 MCP client;stdio 与 Host 是独立进程,HTTP 文件响应变量捕获不跨进程共享。
- 验证由 [MCP 集成测试](../../../../apps/api/tests/mcp.spec.ts)(真实 `/mcp` Streamable HTTP 客户端、工作区隔离、请求发送、历史、HTTP 文件、Runner、导入导出)、[stdio MCP 测试](../../../../apps/api/tests/mcp-stdio.spec.ts)(真实 stdio 子进程、SQLite 共享读写、显式/active/env 工作区绑定)、[ACP 集成测试](../../../../apps/api/tests/acp.spec.ts)(mock ACP 子进程经真实 MCP 修改工作区、权限、模型/推理选项持久化、取消、重置、禁用与缺失命令)、[DSH provider patch 测试](../../../../apps/api/tests/dsh-provider-patch.spec.ts)以及真实 Chromium/真实 DeepSeek Harness CLI 冒烟覆盖(包括真实模型目录读取、profile provider 分组镜像、切换模型/推理强度、发送 prompt 与 `reset` 后选择保留)。
