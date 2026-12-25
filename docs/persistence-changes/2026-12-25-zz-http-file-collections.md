# 持久化变更：HTTP 文件集合

Schema-Digest: sha256:c7df5666e0e736e0046b5b61594b9fd1108e94f4045d4a1f54e2f56845393544
Predecessor: 2026-12-25-initial-schema.md

## 变更

- `collections` 表新增 `kind TEXT NOT NULL DEFAULT 'folder'`,取值为 `folder` 或 `http`。
- `collections` 表新增 `content TEXT NOT NULL DEFAULT ''`,保存 HTTP 文件集合的原始文本。
- 既有集合行由默认值补充为文件夹集合与空内容,不改写已有 `variables_json`、`scripts_json` 或文件夹/请求数据。

## 兼容性

- 新增列使用非空默认值,旧数据库启动时自动迁移;旧客户端不读取 `kind`/`content` 时行为不变。
- HTTP 文件集合不包含文件夹或保存的请求;接口拒绝在该类集合上创建文件夹/请求或导出为 Postman 集合。
- `kind` 只在创建时确定,更新接口不允许改变集合类型。

## 验证与回滚

- 自动化测试覆盖创建、更新、复制、类型限制与从 HTTP 文件执行请求;持久化门禁校验 schema 摘要与目录。
- 回滚需从备份恢复数据库,或执行 `ALTER TABLE collections DROP COLUMN content; ALTER TABLE collections DROP COLUMN kind;` 并移除迁移记录;已创建的 HTTP 文件集合无法由旧版本读取,应先导出内容。
