# Agent Note: HTTP 文件内联 JavaScript 模块计算

Status: implemented

## Problem

HTTP 文件请求的鉴权头与请求体字段需要在发送时实时计算(例如联通 MID 平台按当前时间戳、随机流水号与 MD5 生成签名),静态变量与响应变量无法表达这类计算。用户需要在 `.http` 文件里维护可复用的 JavaScript 模块,并在 URL、Header、Body 或静态变量中用 `{{@module.expression}}` 取得实时结果,例如 `{{@auth.getToken()}}`。

## Decision

- **内联模块语法**:`.http` 文件用 `# @script <name>` 与 `# @end` 包裹一个同步 CommonJS 风格 JavaScript 模块,`<name>` 是唯一且以字母或下划线开头的标识符;模块通过 `module.exports`/`exports` 导出函数或值,模板用 `{{@module.expression}}` 求值,例如 `{{@uni.getUniBssHead()}}`。脚本块可以位于请求之前或之后,解析器把脚本块与请求体分开。
- **共享解析与诊断**:`packages/shared/src/http-file-scripts.ts` 提供 `parseHttpFileScriptExpression`、`scanHttpFileScriptReferences` 与 `HttpFileScript`;`parseHttpFile` 输出 `scripts` 并校验重复模块名、缺失 `# @end`、孤立的 `# @end`、非法模块名、非法表达式与引用未定义模块。诊断进入现有编辑器顶部告警与行高亮。
- **每次发送实时求值**:`apps/api/src/services/http-file-scripts.ts` 的 `HttpFileScriptEvaluator` 为每次 `POSTMAN_STUDIO_SCRIPT_TIMEOUT_MS` 受限的发送创建求值器;模块首次被引用时在独立 `node:vm` 上下文执行一次并缓存导出,同一请求内相同表达式只求值一次并复用结果。每次发送重新创建上下文,时间戳与随机数等值随发送刷新。
- **脚本环境**:脚本可使用标准 JavaScript、`require('node:crypto' | 'node:buffer' | 'node:url' | 'node:querystring')`、`Buffer`、`URL`、`URLSearchParams`、`atob`/`btoa`、`window.atob`/`window.btoa`(Base64 编码/解码,UTF-8 文本用 `Buffer.from(text, 'utf8').toString('base64')`)、`md5()`、`sha256()`、`timeFormat()`(dayjs 风格子集)、只读 `variables` 与只读 `request.body`。`variables` 是 `HttpService.variableSnapshot` 合并的文件/环境/集合/全局变量快照,文件变量优先,不含 `$` 动态变量;脚本内修改不写回任何作用域。`request.body` 是本次实际发送的请求体文本:Host 先对 body 完成 `{{@...}}` 脚本占位符与普通 `{{变量}}` 替换(与发送使用同一变量作用域)再缓存,Header 等脚本读取到的是同一份字符串,保留缩进与换行、末尾按解析器裁掉空白;在请求体自身的脚本中读取它会被判定为循环引用并返回 `400`。URL、Header 与 body 的脚本求值仍在 `HttpService` 的集合 pre-request 脚本之前完成。
- **返回值与失败**:返回字符串原样插入;数字、布尔与 `bigint` 转字符串;对象与数组用 `JSON.stringify` 序列化;`undefined`、`null`、函数、Promise、循环引用或语法/运行时异常在发送前报错。求值范围是当前请求及它引用的静态文件变量;未定义模块、语法或运行时错误与不可插入的返回值返回 `400 BAD_REQUEST` 并带 HTTP 文件行号与模块/表达式名,超时返回 `408 SCRIPT_TIMEOUT`,均不发送请求。
- **作用域与缓存**:`@token = '{{@auth.token()}}'` 这类被引用的静态文件变量先求值再作为 local 变量交给 `HttpService`,变量优先级保持文件高于环境与全局;响应捕获指纹包含所引用脚本模块的源码,脚本变化使已有捕获过期。脚本模块随 HTTP 文件请求的 `content` 保存、复制与导出,不读取本地文件,不新增数据库表或迁移。
- **编辑器**:脚本块行与 `{{@...}}` 占位符有独立着色;悬浮 `{{@module.expr}}` 显示 JavaScript 表达式作用域与发送时求值提示,不在浏览器执行脚本;模块语法与引用告警显示在顶部诊断中。

## Alternatives considered

**外部 `.js` 文件路径引用**:与集合内容保存在 SQLite、复制与导出可移植的架构冲突;路径基准(数据目录或进程 cwd)缺乏唯一答案,且未保存的编辑器草稿无法携带脚本内容。内联模块随 HTTP 文件请求内容保存、复制与导出,不引入本地文件系统依赖。

**仅用 IntelliJ 风格 `< {% ... %}` pre-request 脚本块设置变量**:需要为每个请求写脚本且不能在模板里直接表达返回值;`{{@module.expression}}` 更直接并可在多个请求复用同一模块。现有 Postman `pm` 脚本 API 继续用于普通请求的 pre-request/tests 脚本,两者互不混用。

**在前端求值**:脚本只能在 Host 沙箱执行;前端悬浮无法也不应执行任意代码。求值集中在 Host 才能复用变量作用域、执行超时与结构化错误。

**允许 `async` 脚本**:等待 Promise 需要异步求值贯通请求构建与超时控制;同步签名类计算不需要异步,首版返回 Promise 明确报错。

## Consequences

- 脚本模块随 HTTP 文件内容保存、导出、复制与删除,无需额外文件或表结构;原 TypeScript 鉴权逻辑需要在 `.http` 文件中重写为同步 JS 模块。
- 同一请求内相同表达式共享一次求值结果;需要同一份签名数据的多个字段应返回一个对象(如 `{{@uni.getUniBssHead()}}` 序列化为 JSON)或在该模块内缓存,避免多次调用产生不同时间戳。
- `variables` 是发送开始时的文件/环境/集合/全局变量快照;脚本计算出的静态变量不会回写进本次 `variables`,脚本也不能修改作用域。
- 测试覆盖:共享解析器测试验证脚本块、诊断与表达式扫描;Host 集成测试经真实 `/api/http-file/send` 与本地 echo 服务验证 `variables`、`request.body`(与实际收到的 body 字节及普通变量替换结果一致)、`require('node:crypto')`、`md5`/`timeFormat`、`window.btoa`/`window.atob` Base64 编码与解码、重复表达式复用、每次发送重新求值、对象序列化、请求体引用自身时的循环引用报错、错误与超时、脚本源码指纹;Web 测试验证脚本引用悬浮不执行脚本。
- 与 [HTTP 文件](2026-12-25-http-file-collections.md) 共同生效;该笔记记录 HTTP 文件的基础语法与内联响应机制。
