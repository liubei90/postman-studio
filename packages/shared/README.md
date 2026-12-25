# @postman-studio/shared

前后端唯一的契约来源,同时被 `apps/web` 与 `apps/api` 以源码平面(TypeScript `paths`)和产物平面(`lib/index.d.ts`)消费。

## 内容

- `src/brand.ts`:品牌 ID 类型与随机 ID 生成。
- `src/errors.ts`:`AppError` 基类与稳定错误码子类(`BadRequestError`、`NotFoundError`、`ConflictError`、`ImportError`、`InternalError` 等);产品源码不直接使用内置 Error 构造器。
- `src/model.ts`:请求/集合/文件夹/环境/历史/Cookie/响应/设置的类型与 Zod schema,包含所有默认值、HTTP 方法、认证与 Body 枚举。
- `src/api.ts`:HTTP 端点输入 schema、响应 DTO(`AppSnapshot`、`SendRequestResult`、`RunnerResult`、`CollectionImportResult` 等)以及 `ApiEnvelope`。
- `src/http.ts`、`src/factory.ts`:Content-Type 映射、大小格式化、请求与设置默认工厂。
- `src/http-file.ts`:`.http` 文本集合解析器、默认模板与请求定义转换;Host 执行与 Web 内联按钮共用。

## 约定

- 修改 schema 或 DTO 时同时更新后端服务、前端调用与测试。
- 品牌 ID 不能由裸字符串互换;`z.string().transform(...)` 是边界入口。
- 运行 `pnpm run typecheck` 与 `pnpm run test` 验证两个消费端。
