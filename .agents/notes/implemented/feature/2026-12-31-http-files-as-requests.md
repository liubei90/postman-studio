# Agent Note: HTTP 文件作为请求与集合树拖拽

Status: implemented

## Problem

HTTP 文件原先建为 `collections.kind='http'` 的顶层集合,无法放进普通集合或文件夹归类,也不能与普通请求一起排序;集合树还缺少拖拽调整顺序与把请求移到其他集合的能力。

## Decision

- **数据模型**:`requests` 表新增 `kind`(`request` | `http`)与 `content`, `SavedRequest` 带 `kind`/`content`。HTTP 文件是归属于 `collection_id`/`folder_id` 的请求行;集合只表示文件夹树,不再接受 `kind='http'` 或 `content`。
- **迁移**:`0003_http_file_requests.sql` 只添加列;启动时 `migrateLegacyHttpFileCollections` 把旧 `collections.kind='http'` 转为 folder(content 清空),并插入 id 等于旧集合 id 的 HTTP 文件请求,回填历史 `request_id`。旧 `httpFile` 标签页缺少 `requestId` 时客户端按 collectionId 解析并写回;响应捕获、保存与脚本变量解析都按 HTTP 文件请求 id 维护。
- **API**:`POST /api/requests` 接受 `kind`/`content`;`PATCH /api/requests/:id` 对 HTTP 文件保存 `content`;`POST /api/requests/:id/move` 接受目标 collectionId/folderId 与可选 beforeRequestId/afterRequestId,在一个事务内按混合节点顺序重排源/目标作用域的 sort_order;`/api/http-file/send` 改为接收 `requestId`。
- **UI**:集合/文件夹右键菜单新增「新建 HTTP 文件」;HTTP 文件在集合树内显示文件图标与 HTTP 标记,点击打开原 HTTP 文件编辑器;请求与 HTTP 文件行可拖拽,放到请求行上半/下半插入前后,放到集合/文件夹行移入末尾,成功后同步打开标签页的 collectionId/folderId。Sidebar 顶层不再新建 HTTP 文件集合,Welcome 移除对应卡片。
- **边界**:Postman v2.1 导出只导出 `kind='request'` 的请求(HTTP 文件通过右键导出原始 `.http`);集合运行器跳过 HTTP 文件请求;MCP HTTP 文件工具改为按 requestId 操作,`create_request` 支持 `kind='http'`。

## Alternatives considered

**单独建 `http_files` 表**:会新增第二套树节点、排序、复制删除与历史引用逻辑;复用 `requests` 表能直接复用树、文件夹、删除级联、复制与 MCP 请求工具。

**只在前端排序并逐个 PATCH sortOrder**:跨集合移动需要更新 `collection_id`/`folder_id`,且请求与文件夹共享同一顺序空间;端点提交相对锚点(before/after request id)由 Host 在事务内归一化顺序,避免浏览器与 Node 的 locale 排序差异。

**拖拽也移动文件夹**:本次需求聚焦请求与 HTTP 文件的排序和跨集合归类;文件夹继续通过现有同集合 `parentFolderId` 更新,后续可扩展拖拽文件夹。

## Consequences

- 旧 HTTP 文件集合自动变成「同名集合 + 其中同名 HTTP 文件请求」;响应捕获仍在 Host 内存按请求 id 隔离。
- `collections.kind`/`content` 列保留为兼容列但不再写入;Postman 导出不包含 HTTP 文件;集合运行器忽略 HTTP 文件。
- 拖拽排序以混合节点顺序持久化(sort_order 归一化);测试覆盖旧库迁移、跨集合/文件夹移动排序、HTTP 文件请求 CRUD、MCP 工具与真实浏览器拖拽。
- 与 [HTTP 文件集合](2026-12-25-http-file-collections.md) 的解析器、响应变量和编辑器设计共同生效;持久化变更记录见 [HTTP 文件请求化](../../../../docs/persistence-changes/2026-12-31-http-file-requests.md)。
