# Agent Note: 第二种集合类型——HTTP 文本文件

Status: implemented

## Problem

现有 Collection 是文件夹式的请求集合。用户需要第二种 Collection:一个可像 VS Code 一样直接编辑的文本文件,文件里可以定义变量、请求和请求体,并在每个请求行上方提供发起请求按钮、把响应内联显示在对应请求下方;长响应自动折叠并可预览全部内容。JetBrains HTTP Client 与 VS Code REST Client 使用相近的 `.http` 语法,可作为格式参考。

## Decision

- **集合类型(已被取代)**:`collections` 曾通过 `0002_http_file_collections.sql` 新增 `kind`/`content`,把 HTTP 文件作为集合类型;`0003_http_file_requests.sql` 与启动数据迁移后 HTTP 文件成为 `requests.kind='http'` 的请求,详见 [HTTP 文件作为请求与集合树拖拽](2026-12-31-http-files-as-requests.md)。`collections.kind`/`content` 仅作为兼容列保留,不再由 API 写入。
- **共享解析器**:`packages/shared/src/http-file.ts` 实现 `parseHttpFile`,支持 `@name = 'value'` 变量(去除单/双引号,值后可跟引号外 `//`/`#` 注释(引号后空格可有可无,未加引号的值需以空白分隔))、`#`/`//` 注释、`###` 分隔与请求名、`# @name`、`# @strictSSL true|false` 请求级证书校验开关(默认 `true`,仅作用于下一个请求;全局开关见 [全局 HTTPS 证书校验开关](2026-12-31-global-strict-ssl-setting.md))、请求行(可在 `{{var }}` 内含空格)、请求头、无空行分隔的 JSON/文本请求体,以及 `{{var}}` 模板;请求体自动识别 JSON 或文本。
- **Host 执行**:新增 `HttpFileService` 与 `POST /api/http-file/send`;Host 重新解析存储的 `content`(或请求携带的未保存 `content`),把文件变量作为 local 变量交给现有 `HttpService`,复用变量解析、鉴权、Cookie 罐、历史与原始 HTTP 请求/响应采集。文件变量优先级高于环境与全局变量,不会写回数据库。
- **响应变量**:变量值以未加引号的 `#<name>.<path>` 开头时视为响应取值;请求可用 `# @name <identifier>` 或 `### <identifier>` 显式命名,也可用 1-based `resN` 自动别名引用。路径支持点属性、`[0]` 数组下标和 `["key"]` 引号键;无路径时取原始响应体,非路径值尝试解析 JSON(字符串原样,数字/布尔转字符串,null 转空串,对象/数组序列化为 JSON)。Host 每次发送后按规范 key(`responseName ?? resN`)在内存缓存响应体、错误与请求/静态变量指纹;后续请求发送前用共享 `resolveHttpFileVariables` 解析,只对当前请求模板引用的变量报错。缺失响应、过期指纹、网络错误、二进制、非 JSON 或路径错误返回带变量名/行号的 `BadRequestError`,不发送请求;同一响应变量在文件变量中按最后定义生效。解析器把语法/未知响应/重复名称/冲突别名错误写入 `errors`,编辑器顶部告警条与行高亮显示,并用当前内联响应实时显示运行期路径错误;cURL/Postman 导入导出不受影响。
- **计算值悬浮与原始报文**:编辑器通过 CodeMirror `hoverTooltip` 为变量声明和 `{{var}}` 引用提供悬浮信息;前端从当前内联响应与文件/环境/集合/全局作用域即时组合计算值(展开嵌套 `{{...}}`,动态 `$...` 标注发送时生成),响应变量未捕获或解析失败时显示原因。内联响应卡片与 Preview 弹窗新增 Raw Request/Raw Response 页签:原始请求/响应直接使用 Host 已捕获的 `HttpResponseData.rawRequest/rawResponse`(预览缺失时回退拼接 raw response),与普通请求 Response 面板一致展示实际发送/收到的报文,Preview 可按页签复制并提示二进制/截断状态。
- **编辑与内联 UI**:Web 使用 CodeMirror 6 实现带行号、编辑、语法着色(变量、方法、URL、头、JSON/文本体与 `{{var}}`)的 HTTP 文件编辑器。每个请求行上方用块级 widget 渲染 Run 按钮;行号旁折叠标记可折叠 `# @script` 块与 JSON 请求体(含嵌套对象,忽略字符串与模板占位符内的括号);响应存储于 store 的 `httpFileResponses`(按 tab 与请求 key),在请求下方渲染响应卡片。响应超过 8 行或 1600 字符自动折叠,提供 Preview 弹窗(完整 Body、Headers、Raw Response)与 Show all/Collapse 内联切换。顶部 Guide 弹窗按请求、文件变量、响应数据、JavaScript 模块与自签证书分组展示语法与示例,替代常驻提示语。
- **文件编辑与保存**:新增 `httpFile` 标签页类型,包含可持久化草稿与 dirty 标记以及 `requestId`;编辑器修改草稿,Save 通过 `PATCH /api/requests/:id` 写入 HTTP 文件请求的 `content`。HTTP 文件在所属集合/文件夹内显示为带文件图标与 HTTP 标记的请求行,可通过集合/文件夹右键菜单新建,右键提供打开、重命名、复制、导出原始 `.http` 与删除。
- **内联状态**:草稿与 tabs 通过工作区 UI 状态持久化;内联响应保存在当前页面的 store 中,刷新后不恢复,但切换标签页保留。

## Alternatives considered

**单独建表或存为本地文件**:会引入第二套集合/选择器/回收逻辑;复用现有存储表保持工作区快照、删除与历史引用一致(HTTP 文件现复用 `requests` 表,见 [HTTP 文件作为请求与集合树拖拽](2026-12-31-http-files-as-requests.md))。未采用本地文件系统以维持“前端只操作展示、数据在 SQLite”的架构。

**前端解析并调用 `/api/http/send`**:会让变量、请求构建与执行分散在前后端两处;Host 必须能独立解析保存的文件,因此解析器放在共享包、执行由 Host 完成。

**使用 Monaco 或 textarea**:Monaco 体积大且集成成本高;textarea 难以在文档流中插入按钮与响应卡片。选择 CodeMirror 6,通过 `StateField` 装饰插入 widget。

**把响应放到右侧独立面板**:不满足“响应展示在编辑区这个请求下方”的要求;采用文档内联卡片并保留 Preview 弹窗查看完整内容。

## Consequences

- HTTP 文件支持静态/响应变量、注释、`###`、请求头与 raw 请求体;响应捕获保存在 Host 内存,重启后需重新运行上游请求,上游请求块/引用静态变量变化会使旧捕获按指纹判为过期;悬浮变量值来自当前编辑器内联响应与作用域快照,不触发额外请求;内联 `# @script` JavaScript 模块计算见 [HTTP 文件内联 JavaScript 模块计算](2026-12-31-http-file-script-modules.md),暂不支持 IntelliJ 风格的脚本块、文件引用、multipart 文件语法与 GraphQL 语法。
- 无 `###` 分隔时依赖空行/请求体结束启发式识别下一个请求;标准 `###` 方式最可靠。
- 内联响应使用请求的 `index:method:url` 作 key;编辑请求方法或 URL 后旧响应不再显示,重新发送即可。
- 持久化 schema 新增变更记录 `docs/persistence-changes/2026-12-25-zz-http-file-collections.md`,HTTP 文件请求化变更见 `docs/persistence-changes/2026-12-31-http-file-requests.md`。
- 解析与内联 widget 实现见 [HTTP 文件集合编辑器](../architecture/2026-12-25-postman-studio-client.md) 相关架构说明与源码文档。
- 块级 Run/响应 widget 的光标、外层 padding 包装与 CodeMirror 6.44.5 依赖修正见 [HTTP 文件编辑器光标修复](2026-12-26-http-file-editor-cursor-fix.md)。
