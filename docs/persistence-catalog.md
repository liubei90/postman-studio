# 持久化 schema 目录

由 `pnpm run gen-persistence-catalog` 生成，不要手改。

Schema 摘要：sha256:fb0304383037b308c845578f176c59f7d946379a7a74cb7d95b948eed8704663

## 表

### `_migrations`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `name` | `TEXT` | 否 | 是 | 否 | — | — |
| `applied_at` | `TEXT` | 是 | 否 | 否 | — | — |

### `collections`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `id` | `TEXT` | 否 | 是 | 否 | — | — |
| `workspace_id` | `TEXT` | 是 | 否 | 否 | — | `workspaces(id)` |
| `name` | `TEXT` | 是 | 否 | 否 | — | — |
| `description` | `TEXT` | 是 | 否 | 否 | `''` | — |
| `auth_json` | `TEXT` | 是 | 否 | 否 | `'{"type":"none","params":{}}'` | — |
| `variables_json` | `TEXT` | 是 | 否 | 否 | `'[]'` | — |
| `scripts_json` | `TEXT` | 是 | 否 | 否 | `'{"preRequest":"","test":""}'` | — |
| `sort_order` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `created_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `updated_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `kind` | `TEXT` | 是 | 否 | 否 | `'folder'` | — |
| `content` | `TEXT` | 是 | 否 | 否 | `''` | — |

### `cookies`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `id` | `TEXT` | 否 | 是 | 否 | — | — |
| `workspace_id` | `TEXT` | 是 | 否 | 否 | — | `workspaces(id)` |
| `name` | `TEXT` | 是 | 否 | 否 | — | — |
| `value` | `TEXT` | 是 | 否 | 否 | — | — |
| `domain` | `TEXT` | 是 | 否 | 否 | — | — |
| `path` | `TEXT` | 是 | 否 | 否 | `'/'` | — |
| `expires` | `TEXT` | 否 | 否 | 否 | — | — |
| `http_only` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `secure` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `same_site` | `TEXT` | 否 | 否 | 否 | — | — |
| `host_only` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `created_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `updated_at` | `TEXT` | 是 | 否 | 否 | — | — |

### `environments`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `id` | `TEXT` | 否 | 是 | 否 | — | — |
| `workspace_id` | `TEXT` | 是 | 否 | 否 | — | `workspaces(id)` |
| `kind` | `TEXT` | 是 | 否 | 否 | `'environment'` | — |
| `name` | `TEXT` | 是 | 否 | 否 | — | — |
| `variables_json` | `TEXT` | 是 | 否 | 否 | `'[]'` | — |
| `sort_order` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `created_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `updated_at` | `TEXT` | 是 | 否 | 否 | — | — |

### `folders`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `id` | `TEXT` | 否 | 是 | 否 | — | — |
| `collection_id` | `TEXT` | 是 | 否 | 否 | — | `collections(id)` |
| `parent_folder_id` | `TEXT` | 否 | 否 | 否 | — | `folders(id)` |
| `name` | `TEXT` | 是 | 否 | 否 | — | — |
| `description` | `TEXT` | 是 | 否 | 否 | `''` | — |
| `sort_order` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `created_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `updated_at` | `TEXT` | 是 | 否 | 否 | — | — |

### `history`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `id` | `TEXT` | 否 | 是 | 否 | — | — |
| `workspace_id` | `TEXT` | 是 | 否 | 否 | — | `workspaces(id)` |
| `request_id` | `TEXT` | 否 | 否 | 否 | — | `requests(id)` |
| `collection_id` | `TEXT` | 否 | 否 | 否 | — | `collections(id)` |
| `name` | `TEXT` | 是 | 否 | 否 | — | — |
| `method` | `TEXT` | 是 | 否 | 否 | — | — |
| `url` | `TEXT` | 是 | 否 | 否 | — | — |
| `status` | `INTEGER` | 否 | 否 | 否 | — | — |
| `status_text` | `TEXT` | 是 | 否 | 否 | `''` | — |
| `duration_ms` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `size_bytes` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `error` | `TEXT` | 否 | 否 | 否 | — | — |
| `sent_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `request_json` | `TEXT` | 是 | 否 | 否 | — | — |
| `response_json` | `TEXT` | 否 | 否 | 否 | — | — |

### `requests`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `id` | `TEXT` | 否 | 是 | 否 | — | — |
| `collection_id` | `TEXT` | 是 | 否 | 否 | — | `collections(id)` |
| `folder_id` | `TEXT` | 否 | 否 | 否 | — | `folders(id)` |
| `name` | `TEXT` | 是 | 否 | 否 | — | — |
| `description` | `TEXT` | 是 | 否 | 否 | `''` | — |
| `method` | `TEXT` | 是 | 否 | 否 | `'GET'` | — |
| `url` | `TEXT` | 是 | 否 | 否 | `''` | — |
| `params_json` | `TEXT` | 是 | 否 | 否 | `'[]'` | — |
| `path_variables_json` | `TEXT` | 是 | 否 | 否 | `'[]'` | — |
| `headers_json` | `TEXT` | 是 | 否 | 否 | `'[]'` | — |
| `body_json` | `TEXT` | 是 | 否 | 否 | `'{}'` | — |
| `auth_json` | `TEXT` | 是 | 否 | 否 | `'{"type":"inherit","params":{}}'` | — |
| `scripts_json` | `TEXT` | 是 | 否 | 否 | `'{"preRequest":"","test":""}'` | — |
| `settings_json` | `TEXT` | 是 | 否 | 否 | `'{}'` | — |
| `sort_order` | `INTEGER` | 是 | 否 | 否 | `0` | — |
| `created_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `updated_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `kind` | `TEXT` | 是 | 否 | 否 | `'request'` | — |
| `content` | `TEXT` | 是 | 否 | 否 | `''` | — |

### `settings`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `key` | `TEXT` | 否 | 是 | 否 | — | — |
| `value_json` | `TEXT` | 是 | 否 | 否 | — | — |

### `workspace_ui_state`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `workspace_id` | `TEXT` | 否 | 是 | 否 | — | `workspaces(id)` |
| `state_json` | `TEXT` | 是 | 否 | 否 | — | — |
| `updated_at` | `TEXT` | 是 | 否 | 否 | — | — |

### `workspaces`

| 列 | 类型 | NOT NULL | PK | UNIQUE | DEFAULT | REFERENCES |
|---|---|---|---|---|---|---|
| `id` | `TEXT` | 否 | 是 | 否 | — | — |
| `name` | `TEXT` | 是 | 否 | 否 | — | — |
| `description` | `TEXT` | 是 | 否 | 否 | `''` | — |
| `created_at` | `TEXT` | 是 | 否 | 否 | — | — |
| `updated_at` | `TEXT` | 是 | 否 | 否 | — | — |

## 索引

| 索引 | 表 | 列 | UNIQUE |
|---|---|---|---|
| `idx_collections_workspace` | `collections` | `workspace_id`, `sort_order` | 否 |
| `idx_cookies_identity` | `cookies` | `workspace_id`, `name`, `domain`, `path` | 是 |
| `idx_cookies_workspace` | `cookies` | `workspace_id` | 否 |
| `idx_environments_workspace` | `environments` | `workspace_id`, `sort_order` | 否 |
| `idx_folders_collection` | `folders` | `collection_id`, `parent_folder_id`, `sort_order` | 否 |
| `idx_folders_parent` | `folders` | `parent_folder_id` | 否 |
| `idx_history_request` | `history` | `request_id` | 否 |
| `idx_history_workspace_sent` | `history` | `workspace_id`, `sent_at` | 否 |
| `idx_requests_collection` | `requests` | `collection_id`, `folder_id`, `sort_order` | 否 |
| `idx_requests_folder` | `requests` | `folder_id` | 否 |

## 已确认的变更

| 日期 | 标题 | Schema 摘要 |
|---|---|---|
| 2026-12-25 | [Postman Studio 初始 schema](persistence-changes/2026-12-25-initial-schema.md) | `sha256:0449872bb50149988c56eeb630eeb70a99501ea3f1af8503fb9107ea46e1099f` |
| 2026-12-25 | [HTTP 文件集合](persistence-changes/2026-12-25-zz-http-file-collections.md) | `sha256:c7df5666e0e736e0046b5b61594b9fd1108e94f4045d4a1f54e2f56845393544` |
| 2026-12-31 | [HTTP 文件请求化](persistence-changes/2026-12-31-http-file-requests.md) | `sha256:fb0304383037b308c845578f176c59f7d946379a7a74cb7d95b948eed8704663` |
