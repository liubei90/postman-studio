# Postman Studio Web

`apps/web` 是 Postman Studio 的浏览器客户端(React 19 + Vite),只负责操作、展示与本地交互状态。

## 结构

- `src/state/store.tsx`:唯一应用状态仓库。快照数据来自 `GET /api/state`,标签页、草稿、布局与环境选择通过 `PUT /api/workspaces/:id/ui-state` 回写 SQLite;响应体与发送中状态只保留在当前页面内存。
- `src/api/client.ts`:强类型 `fetch` 封装,统一解析 `ApiEnvelope` 并把错误转换为 `AppError` 子类。
- `src/components/`:`HttpFileEditor` 使用 CodeMirror 6 渲染 HTTP 文件的变量/请求语法着色、请求上方的 Run widget 与请求下方的内联响应卡片,长响应可 Preview 弹窗查看;响应变量定义(如 `@token = #res1.data.token`)在编辑器顶部提示语法/引用错误,并用已显示的响应实时提示 JSON 解析、路径缺失等取值错误。悬浮变量声明或 `{{var}}` 时展示当前计算值、作用域与未解析占位符/失败原因;悬浮 `{{@module.expr}}` 显示 JavaScript 表达式作用域与发送时求值提示,不执行脚本;顶部 Guide 弹窗按请求、文件变量、响应数据、JavaScript 模块与自签证书分组展示语法与示例;行号旁折叠标记可折叠 `# @script` 块与 JSON 请求体(含嵌套对象),忽略字符串与模板占位符内的括号;内联响应卡片与 Preview 弹窗都可切换 Body、Raw Request、Raw Response(原始请求/响应取自 Host 实际发送与捕获的数据,支持复制)。
- `src/components/`:`CollectionTree` 将 HTTP 文件显示为集合/文件夹内的请求行;请求与 HTTP 文件支持拖拽排序及拖到其他集合/文件夹移动,右键菜单可新建 HTTP 文件。
- `src/components/`:`AcpPanel` 是右侧 ACP 助手面板;对话状态来自 Host 的 `/api/acp/*`,面板打开时调用 `/api/acp/connect` 加载 DSH 提供的模型与推理强度选项并在配置栏按 provider 分组显示模型选项(分组来自所镜像的 DSH profile 中配置的提供商)、在标签旁显示当前 provider 分组并支持切换,切换成功后选择保留到新对话;运行期间每 500ms 轮询状态并同步刷新工作区快照,结束后再刷新一次,因此 Agent 通过 MCP 创建的集合/请求等会出现在侧栏与当前界面。
- `src/components/`:工作台外壳、集合树、环境/历史面板、请求编辑器(Params/Authorization/Headers/Body/Scripts/Settings)、Response 面板、集合运行器、环境与集合编辑器,以及设置/导入/Cookie/代码片段弹窗。
- `src/utils/`:URL 与 Query/Path 变量同步、方法样式、格式化与剪贴板/下载助手。
- `src/i18n/`:所有用户可见文案的字典与 `t()` 查表。
- `src/styles/`:主题 token(`theme.css`)、基础与控件样式、布局、请求与响应样式、ACP 面板样式(`acp.css`);最后加载的 `polish.css` 是统一的视觉刷新层(表面层次、焦点环、阴影与欢迎页布局)。主题切换只改 `html[data-theme]` 与 CSS 变量。

## 开发与构建

- `pnpm run dev:web`:启动 Vite(5173),把 `/api` 代理到 `http://127.0.0.1:4810`。
- `pnpm run build:web`:输出到 `apps/web/dist`,由 Host 在 4810 端口直接托管。
- 前端不直接访问 SQLite,也不直接向目标服务器发包;所有请求都由 Host 的 `/api/http/send` 执行。

## HTTP file editor

![HTTP file collection editor](../../docs/images/http-file-editor.png)

## ACP assistant

ACP 助手面板从左侧图标栏或底部状态栏的 `ACP` 按钮打开;它在当前工作区通过 Host 启动的 DeepSeek Harness ACP session 交互,展示推理折叠、流式 Assistant 文本、工具调用卡片、状态与错误提示。输入框支持 Enter 发送、Shift+Enter 换行;运行时显示 Stop,可取消当前 turn 或新建对话;窄视口下面板变为覆盖式抽屉。

![ACP assistant panel](../../docs/images/acp-assistant.png)
