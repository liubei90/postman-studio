# Agent Note: 同步 G.9 与预算目标,并补上 unknown 断言门禁

Status: implemented

## Problem

核心规范的这一轮更新带来三条变化:G.9 要求改输入时按效果给旧值分级;G.5 放宽为允许分支里有一个简单操作,操作数扩到属性/元素访问链;G.3 不再要求门禁因过期清单条目失败。kit 的规则文本需要跟上。

另外两个缺口:`AGENTS.md` 已有「禁止新增 `as unknown` 断言」的规则,却没有 G.3 要求的门禁;预算 manifest 只有单一上限,无法区分「期望目标」与「硬护栏」,也没有要求每个常驻 `AGENTS.md` 都有条目。根 `AGENTS.md` 的命令块还很长,与上游「清单属于 `package.json` 与开发文档」的做法相反。

## Decision

- **同步 G.9 / G.5 / G.3**:`docs/core-guidelines/general.md` 新增 G.9(无效果、效果丢失、不可忽略三档,按效果不按形态;评审执行、无门禁),README 目录加一行;G.5 增加短路例外与「简单分支」的定义,操作数扩为属性/元素访问链;G.3 改为容忍过期清单条目并按需清理。
- **新增 `verify-no-unknown-casts` 门禁**:AST 扫 `apps/`、`packages/`、`tools/`、`scripts/`,拒绝 `as unknown`、`<unknown>` 与含 `unknown` 的断言联合;类型注解与 `unknown[]`/`Record<string, unknown>` 不匹配。kit 当前 0 处,不需要基线;并入 `check:all` 与 CI,`AGENTS.md` 的规则链接到检查器。
- **预算 manifest 改为 `{ target, ceiling }`**:`scripts/doc-budgets.manifest.json` 的每一项同时写期望目标与硬上限;`verify-doc-budgets` 校验 `target <= ceiling`、超上限、缺文件,以及每个常驻 `AGENTS.md` 都有条目;`packages/devkit-repo` 的 `readDocBudgets` 同步解析新形状(控制台仍读 `ceiling` 作为 `limit`)。`docs/AGENTS.md` 的预算规则改写为「达到或低于 target 保留至少 5% ceiling 余量;高于 target 时冻结 ceiling」。
- **根 `AGENTS.md` 命令块瘦身**:只留高频命令,完整脚本与测试层级清单指向 `package.json`、`docs/development.md`、`docs/testing.md`;`docs/development.md` 的 CI 与 `check:all` 描述同步新增门禁。
- **预算**:AGENTS.md 瘦身后目标 2320 / 上限 2440;general.md 因 G.9 升到 6057 units,target 保持 4790、ceiling 冻结到 6380;asset-ownership 与 development 各补到 5% ceiling 余量;三个笔记子树的 `AGENTS.md` 首次纳入预算。

## Alternatives considered

- **不移植 G.9** —— 否决:输入兼容性(删字段、收窄值域、改必填)是核心规范的通用部分,缺了它,"改输入"只剩零散评审意见。
- **给 unknown 断言门禁带基线账本** —— 否决:kit 全文 0 处断言,YAGNI;将来确有存量时再加清单。
- **只保留单一数字预算** —— 否决:无法表达"目标"与"护栏"两级,也无法落实"高于 target 冻结 ceiling"的规则。
- **继续在 AGENTS 里列全部命令** —— 否决:与 `package.json` 重复,每次加脚本都要改两处;上游已把清单移到开发文档。

## Consequences

- `check:all` 现在 19 个 gate;`verify-no-unknown-casts` 有 7 个单测与负向对照。
- `doc-budgets.manifest.json` 进入 `{ target, ceiling }` 形状;控制台、测试 fixture 与 `verify-doc-budgets` 全部同步;新增的不预算 `AGENTS.md` 会被门禁拒绝。
- `docs/core-guidelines/general.md` 当前 6057 units,高于 target 4790、低于 ceiling 6380;后续内容只能靠搬迁或浓缩回到 target 以下,ceiling 在此之前冻结。
- 根 `AGENTS.md` 的命令块缩短,预算目标降到 2320。