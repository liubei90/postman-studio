# Agent Note: 产品源码使用类型化错误

Status: implemented

## Problem

错误处理此前只有约定没有载体:产品源码抛 `new Error('...')`,消费者只能读 message,无法稳定路由;`ApiEnvelope` 已有 `{ code, message }`,但服务端失败在到达 API 边界之前没有机器可读的码。共享契约里也没有错误基类,新增错误类只能各自 `extends Error`,风格会分叉。

## Decision

- **在 `@postman-studio/shared` 提供 `AppError` 基类**:携带稳定 `code`(`UPPER_SNAKE_CASE`)与 `cause`,子类自带 `name`。消费者按 `code` 路由,不解析 message。
- **产品源码必须用类型化错误**:`apps/*/src` 与 `packages/shared/src`(共享契约包)不得直接 `new Error(...)`、`Error(...)` 或 `class X extends Error`;编程缺陷、第三方边界与"调用方只报告失败"的门禁失败,可用同行 `plain-error: <原因>` 豁免。
- **新增 `verify-typed-errors` 门禁**:按上述范围扫描,豁免注释必须在同一行;并入 `check:all` 与 CI。
- **工具与脚本不在范围内**:`scripts/`、`tools/` 与工具库(如 `packages/devkit-repo`)是开发工具,不是产品运行时,允许裸错误。
- `packages/devkit-repo` 的既有裸错误保持原样;新增产品包时把它的 `src` 加进门禁的扫描范围。

## Alternatives considered

- **只加门禁、不加基类** —— 否决:没有基类,错误类只能继续 `extends Error`,门禁会与类型化目标冲突。
- **扫描 `scripts/` 与 `tools/`** —— 否决:脚本和开发工具抛裸错误是常见且合理的,强制类型化会增加无收益的样板。
- **引入第三方错误库** —— 否决:`AppError` 只有十几行,依赖不能删掉更多代码。
- **用 `cause` 字符串匹配代替 `code`** —— 否决:message 是给人读的,改文案就会破坏消费方,这正是本决策要消除的耦合。

## Consequences

- 产品包新增失败路径需要先定义 `AppError` 子类与其 `code`;跨包消费者路由到共享 `code`。
- `AppError` 基类自身用同行 `plain-error` 豁免,是唯一豁免的产品源码位置。
- `verify-typed-errors` 进入 `check:all`(18 个 gate)与 CI;负向对照覆盖裸 `new Error`、`Error(...)`、`extends Error` 与豁免行。
- 错误处理技能新增「Typed errors」一节,AGENTS 的 API 与错误规则同步指向 `AppError`。
