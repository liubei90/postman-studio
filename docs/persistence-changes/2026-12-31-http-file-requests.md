# 持久化变更：HTTP 文件请求化

Schema-Digest: sha256:fb0304383037b308c845578f176c59f7d946379a7a74cb7d95b948eed8704663
Predecessor: 2026-12-25-zz-http-file-collections.md

## 变更

- `requests` 表新增 `kind TEXT NOT NULL DEFAULT 'request'`,取值为 `request` 或 `http`。
- `requests` 表新增 `content TEXT NOT NULL DEFAULT ''`,保存 HTTP 文件的原始文本。
- HTTP 文件成为归属于集合/文件夹的请求行,复用 `collection_id`、`folder_id` 与 `sort_order`。
- 应用启动时 `migrateLegacyHttpFileCollections` 把旧 `collections.kind='http'` 行转为 `kind='folder'`、`content=''`,并在 `requests` 中插入 id 等于旧集合 id 的 HTTP 文件请求(content 复制旧内容),同时回填历史记录的 `request_id`。`collections` 的 `kind`/`content` 保留为兼容列,API 不再写入。

## 兼容性

- 新增列使用非空默认值,旧数据库启动时自动迁移;旧 HTTP 文件集合 id 作为新请求 id 保留,已有 `httpFile` 标签页缺少 `requestId` 时由客户端按 collectionId 解析并写回。
- 旧版本仍可读取迁移后的 folder 集合,但无法识别新 HTTP 文件请求的 `kind`/`content`;回滚需恢复备份或删除新增列并把转换过的集合恢复为 `kind='http'` 与旧 content。

## 验证与回滚

- 自动化测试覆盖旧库迁移、HTTP 文件请求 CRUD、跨集合/文件夹移动排序与 Postman 导出跳过 HTTP 文件;`pnpm run gen-persistence-catalog` 与 `pnpm run verify-persistence-changes` 通过。
- 回滚:从备份恢复数据库,或删除 `requests.kind`/`requests.content` 列、删除迁移记录,并把旧 HTTP 文件集合适用于旧版本。
