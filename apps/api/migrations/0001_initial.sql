-- Postman Studio initial persistence schema.
-- All JSON columns store validated application JSON; every id is a UUID string.

CREATE TABLE IF NOT EXISTS _migrations (
  name TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  auth_json TEXT NOT NULL DEFAULT '{"type":"none","params":{}}',
  variables_json TEXT NOT NULL DEFAULT '[]',
  scripts_json TEXT NOT NULL DEFAULT '{"preRequest":"","test":""}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  parent_folder_id TEXT REFERENCES folders(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  folder_id TEXT REFERENCES folders(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT 'GET',
  url TEXT NOT NULL DEFAULT '',
  params_json TEXT NOT NULL DEFAULT '[]',
  path_variables_json TEXT NOT NULL DEFAULT '[]',
  headers_json TEXT NOT NULL DEFAULT '[]',
  body_json TEXT NOT NULL DEFAULT '{}',
  auth_json TEXT NOT NULL DEFAULT '{"type":"inherit","params":{}}',
  scripts_json TEXT NOT NULL DEFAULT '{"preRequest":"","test":""}',
  settings_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS environments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  kind TEXT NOT NULL DEFAULT 'environment',
  name TEXT NOT NULL,
  variables_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  request_id TEXT REFERENCES requests(id),
  collection_id TEXT REFERENCES collections(id),
  name TEXT NOT NULL,
  method TEXT NOT NULL,
  url TEXT NOT NULL,
  status INTEGER,
  status_text TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  sent_at TEXT NOT NULL,
  request_json TEXT NOT NULL,
  response_json TEXT
);

CREATE TABLE IF NOT EXISTS cookies (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id),
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  domain TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  expires TEXT,
  http_only INTEGER NOT NULL DEFAULT 0,
  secure INTEGER NOT NULL DEFAULT 0,
  same_site TEXT,
  host_only INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspace_ui_state (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id),
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_collections_workspace ON collections(workspace_id, sort_order);
CREATE INDEX idx_folders_collection ON folders(collection_id, parent_folder_id, sort_order);
CREATE INDEX idx_folders_parent ON folders(parent_folder_id);
CREATE INDEX idx_requests_collection ON requests(collection_id, folder_id, sort_order);
CREATE INDEX idx_requests_folder ON requests(folder_id);
CREATE INDEX idx_environments_workspace ON environments(workspace_id, sort_order);
CREATE INDEX idx_history_workspace_sent ON history(workspace_id, sent_at);
CREATE INDEX idx_history_request ON history(request_id);
CREATE INDEX idx_cookies_workspace ON cookies(workspace_id);
CREATE UNIQUE INDEX idx_cookies_identity ON cookies(workspace_id, name, domain, path);
