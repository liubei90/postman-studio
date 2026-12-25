# Postman Studio

Postman Studio 是一个本地优先的 Postman 风格 API 客户端:浏览器前端只负责操作与展示,Host(HTTP 服务)承接发包、脚本沙箱、Cookie、导入导出与代码片段等全部业务能力,集合同步保存到 SQLite。账号、登录与权限体系按需求省略,打开即用本地工作区。

![Postman Studio](docs/images/postman-studio.png)

## 功能

- **界面布局**:移除全宽顶部栏;workspace 切换位于左侧面板顶部与收起后的图标栏顶部,全局搜索、主题、设置与 Cookie 集中在图标栏(移动端在侧栏底部)。左侧边栏可一键收起/展开并持久化到工作区 UI 状态;收起后保留图标导航,点击任意导航图标即恢复面板。
- **集合与请求**:工作区、集合、嵌套文件夹、请求的增删改查、复制、重命名、排序;请求草稿、打开标签页、布局尺寸与草稿在刷新后恢复。支持 Postman Collection v2.1 JSON 导入/导出与 cURL 导入、Copy as cURL。
- **请求配置**:15 种 HTTP 方法、Query Params(含 Bulk Edit)、Path Variables、Headers、Authorization(No Auth、Inherit、Bearer Token、Basic Auth、API Key、OAuth 2.0 访问令牌)、Body(none、raw、form-data、x-www-form-urlencoded、binary、GraphQL)、每请求重定向/SSL/Cookie/超时设置。
- **变量与脚本**:全局、集合、环境、Local/iterationData 优先级解析与 `{{$guid}}` 等动态变量;请求与集合级 Pre-request / Tests 脚本,提供 `pm.environment`、`pm.globals`、`pm.collectionVariables`、`pm.variables`、`pm.iterationData`、`pm.request`、`pm.response`、`pm.test`、`pm.expect`(Chai)、`pm.sendRequest`、`pm.execution.setNextRequest` 与 console 捕获。
- **Response**:状态/耗时/大小、Pretty/Raw/Preview、JSON 语法着色、Headers、Cookies、Test Results、原始 HTTP 请求与响应(请求行/请求头/请求体、状态行/响应头/响应体)、重定向步骤、截断提示,保存响应体或完整响应。
- **原始 HTTP 报文**:发送前可从 Send 菜单或右侧工具栏预览解析变量/鉴权/Cookie 后的请求报文;发送后在 Response 的 Raw Request 与 Raw Response 标签分别查看实际发出的请求行/请求头/请求体,以及返回的状态行/响应头/响应体,均可复制;二进制体按 base64 展示并提示,响应截断时给出标记。
- **环境与历史**:环境/Globals 变量表(Initial/Current、Secret、启用开关)、激活环境切换;请求历史列表、搜索、重放与删除。
- **其他工具**:Collection Runner(迭代、延迟、CSV/JSON 数据文件、停止策略、下一请求控制、汇总统计与结果表)、Cookie 管理器、代码片段生成(14 种语言)、全局搜索、浅色/深色主题、设置与本地数据清理。

## 快速开始

需要 Node.js `>=24.9`(使用内置 `node:sqlite`)与 pnpm 11。

```sh
pnpm install
pnpm run build
pnpm start        # 打开 http://127.0.0.1:4810
```

开发时并行运行两个进程:API `pnpm run dev`(4810)与 Vite 前端 `pnpm run dev:web`(5173,代理 `/api`)。

数据库默认位于 `~/.local/share/postman-studio/postman-studio.db`,首次启动自动建库并执行迁移。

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
- 界面文案以英文为主,通过 i18n 字典集中管理。
