# Agent Note: 全局 HTTPS 证书校验开关

Status: implemented

## Problem

访问使用自签证书的内网 HTTPS 服务时,Node/undici 默认校验 HTTPS 证书并返回 `DEPTH_ZERO_SELF_SIGNED_CERT`。HTTP 文件已有请求级 `# @strictSSL false`,普通请求也有自己的 `settings.strictSSL`,但用户需要一个放在设置弹窗里的全局开关,一次关闭所有请求的证书校验,而不必逐请求配置。

## Decision

- `AppSettings` 新增 `strictSSL: boolean`,默认 `true`;旧设置记录由 Zod 默认值补全,无需数据库迁移。
- 设置弹窗「请求默认值」新增「校验 HTTPS 证书」复选框及提示文案,保存仍走现有 `PUT /api/settings`。
- 发送请求时的有效校验条件为 `appSettings.strictSSL && request.settings.strictSSL`:全局关闭后普通请求与 HTTP 文件请求都跳过证书校验;全局开启时普通请求仍受自身 Settings 控制,HTTP 文件仍可用 `# @strictSSL false` 单独关闭下一个请求。
- `pm.sendRequest` 同样使用全局 `strictSSL`。
- 验证:自签 HTTPS 集成测试覆盖全局关闭后,原本返回 `DEPTH_ZERO_SELF_SIGNED_CERT` 的请求成功返回 200。

## Alternatives considered

**只保留逐请求设置**:HTTP 文件已有 `# @strictSSL false`,但普通请求和脚本内的 `pm.sendRequest` 需要逐个修改;用户要求一个全局设置弹窗开关。全局开关与逐请求设置串联,关闭全局后不会再有请求强制开启校验,符合全局关闭的预期。

**通过环境变量或进程参数关闭**:`NODE_EXTRA_CA_CERTS`、`--use-system-ca` 需要重启 Host 且不是每位使用者都会配置;开发工具更需要在界面内即时切换。

## Consequences

- 全局关闭会同时影响所有工作区、普通请求、HTTP 文件与 `pm.sendRequest`,设置项提示文案说明其影响;只应对可信开发环境使用。
- 全局开启时行为与之前一致,逐请求设置继续有效。
- 与 [HTTP 文件](2026-12-25-http-file-collections.md) 的请求级开关配合使用。
