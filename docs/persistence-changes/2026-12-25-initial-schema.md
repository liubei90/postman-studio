# 持久化变更：Postman Studio 初始 schema

Schema-Digest: sha256:0449872bb50149988c56eeb630eeb70a99501ea3f1af8503fb9107ea46e1099f
Predecessor: none

## 变更

初始迁移 `apps/api/migrations/0001_initial.sql` 建立 `_migrations`、`workspaces`、`collections`、`folders`、`requests`、`environments`、`history`、`cookies`、`settings` 与 `workspace_ui_state` 十张表。集合与请求通过外键归属工作区与集合，JSON 列保存请求定义、脚本、认证、变量和响应快照，配对索引覆盖集合树、请求排序、历史时间线和 cookie 唯一身份。

## 兼容性

这是空库到首个可用版本的唯一变化，没有旧数据需要迁移。表结构只新增表与索引，所有后续迁移按文件名顺序只向前执行。

## 验证与回滚

`pnpm run verify-persistence-catalog` 与 `pnpm run verify-persistence-changes` 校验摘要与记录链。回滚时删除迁移文件并恢复到本记录之前的空 schema，同时清理测试数据目录 `~/.local/share/postman-studio` 中的数据库文件。
