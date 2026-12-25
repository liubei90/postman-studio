# Postman Studio Host

`apps/api` 是 Postman Studio 的 Host:前端所有网络请求、持久化、脚本执行与导入导出都经由这里完成。

## 分层

- `src/index.ts` / `src/application.ts`:启动配置、依赖装配、优雅关闭与客户端启动快照。
- `src/routes.ts` / `src/router.ts` / `src/server.ts`:薄控制器、路径参数分发、静态前端托管与统一 `ApiEnvelope` 错误映射。
- `src/services/`:业务规则。`http-service` 负责变量解析、URL/Header/Body/Auth 构建、undici 发包、重定向、Cookie 罐、响应截断与历史记录;`script-runner` 提供 `node:vm` 中的 Postman 脚本 API;`collection-service`、`environment-service`、`workspace-service` 处理资源写入;`transfer-service` 处理 Postman v2.1 导入导出;`curl-import`、`codegen-service`、`runner-service` 提供导入、代码片段与集合运行。
- `src/repositories/`:基于 `node:sqlite` 的 SQL 访问,JSON 列在读取时经 Zod 校验。
- `src/db/`:连接打开、事务助手与只向前执行的迁移运行器;迁移文件位于 `migrations/`。

## 运行

`pnpm run build:artifacts` 编译后,`pnpm start` 启动 `lib/index.js`。环境变量见仓库根 [README](../../README.md)。

## 端点分组

- `/api/state`、`/api/settings`、`/api/workspaces/*`:快照、设置、工作区与 UI 状态。
- `/api/collections/*`、`/api/folders/*`、`/api/requests/*`:集合树与请求 CRUD/复制/导出。
- `/api/environments/*`、`/api/import/*`、`/api/curl/import`:环境、Postman JSON 与 cURL 导入导出。
- `/api/http/send`、`/api/http-file/send`、`/api/codegen`、`/api/runner/run`:请求执行、HTTP 文件请求执行、代码生成与集合运行。
- `/api/history/*`、`/api/cookies/*`:历史与 Cookie 罐。

## 失败语义

- 请求校验失败返回 `400 BAD_REQUEST`;缺失实体返回 `404 NOT_FOUND`;错误方法返回 `405 METHOD_NOT_ALLOWED`。
- 发送请求时的 DNS、TLS、超时、无效 URL、未解析脚本错误等作为 `HttpResponseData.error` 返回在正常信封内,并写入历史。
- 所有响应为 `ApiEnvelope<T>`;内部错误只记录到 Host 日志,不向客户端暴露堆栈或 SQL。
