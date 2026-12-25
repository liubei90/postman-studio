# Agent Note: 侧栏折叠与原始 HTTP 请求查看

Status: implemented

## Problem

左侧集合面板固定占用水平空间,用户希望在需要时临时收起以扩大请求/响应区域,且收起状态应随工作区恢复。另一方面,Postman 工作流常需要核对实际发出的 HTTP 请求报文(请求行、Host 与自动头、鉴权头、Cookie 与请求体),仅看配置表单不足以排查与服务端之间的差异。

## Decision

- **侧栏折叠**:`WorkspaceUiState` 新增 `sidebarCollapsed`(默认 `false`),由 `workspaceUiStateSchema` 为旧状态补默认值并随 UI 状态持久化到 SQLite。左侧图标栏始终保留,顶部切换按钮与面板标题栏按钮负责收起;收起后点击任意导航图标会同时切换视图并展开面板,移动端继续使用抽屉模式。
- **原始 HTTP 请求**:`HttpService` 构造报文视图并写入 `HttpResponseData.rawRequest`,响应页新增 Raw Request 标签展示实际发送的请求行、解析后的头与请求体,支持复制。新增 `POST /api/http/raw-request` 返回不发送请求、不执行脚本的预览,供发送前从 Send 菜单或右侧工具栏查看。请求体为二进制时按 base64 展示并提示。
- **报文构造**:form-data 请求改由 Host 自建 multipart 边界与字节体,使 Content-Type、Content-Length 与 Raw Request 视图和真实发送字节一致;自动补充 Host、Accept-Encoding 与 Content-Length(缺失时)。预览会解析变量、集合/请求鉴权与 Cookie 罐,但不运行 Pre-request 脚本。

## Alternatives considered

**只在前端拼接原始请求**:前端缺少集合/环境变量、继承鉴权与 Cookie 罐的最终解析结果,容易与真实发送不一致;因此把构建逻辑留在 Host。

**复用脚本执行后的环境做预览**:预览若运行 Pre-request 脚本会产生环境变量写入等副作用;预览保持只读,真实发送后的 Raw Request 标签则来自实际发送路径。

**为折叠状态新增数据库列**:现有 UI 状态已以 JSON 存储,只需扩展 `WorkspaceUiState` schema 并给旧数据默认值即可,无需迁移 SQL。

## Consequences

- 旧工作区的 `ui-state` JSON 缺少 `sidebarCollapsed` 时按 `false` 解析;新 UI 状态会写回该字段,不影响已有数据。
- 历史记录中的响应对象若缺少 `rawRequest`(旧版本或旧数据库),Raw Request 标签显示不可用提示,重新发送后即可查看。
- 发送预览不包含 Pre-request 脚本对请求的改动;需要核对脚本处理后结果时请使用发送后的 Raw Request 标签。
- 相关架构决策见 [Postman Studio 架构](../architecture/2026-12-25-postman-studio-client.md)。
