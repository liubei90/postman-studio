# Agent Note: 采用核心编码规范与 CSS 选择器规则

Status: implemented

## Problem

模板有按 artifact 组织的[防御模式](../../../../docs/defensive-patterns/README.md)(评审某类 artifact 的已知缺陷),但没有"怎么写代码"的编号规范:"公共接口参数不用回调""能脚本检查的规则要配门禁"这类跨功能规则没有家,只能散落在评审意见里。DeepSeek Harness 新引入的 `docs/core-guidelines/`(仿 C++ Core Guidelines)正好补上这一层。

同时,上游给前端组件补了一条 CSS 选择器规则:最右复合选择器必须带键,避免 `:not()`、`:empty()`、`:has()` 在每次样式重算时对全量元素求值,长列表里一条这样的规则会把每个流式增量变成整文档工作。

## Decision

- **迁移 core-guidelines 的通用部分**:`README.md` 与 `general.md`(G.1–G.8),中文,规则 ID 保留。G.1 定义规则格式(ID、祈使句标题、理由/正反例/执行);G.2 禁止公共接口的函数类型参数,给出 `Promise`、`AsyncIterable`、事件、服务四类替代与两类例外;G.3 要求能脚本检查的规则在同一变更里带门禁,清单只缩小;G.4 只存状态、派生值用函数/方法计算;G.5 禁止嵌套三元、操作数保持字面量级;G.6 基础设施里不实现具体业务;G.7 在集成点把外部数据翻译成领域类型;G.8 让非法状态不可表示。
- **迁移 F.1**:布局与动画用 CSS 与浏览器机制,不用实时 JS 校准;补"视觉时序"规则(延迟/相位/循环用 CSS 动画设置与可合成关键帧,禁止用 Web Animations API 控制时序,需用性能 trace 验证);用例与例外保留,链接改指 kit 的带键选择器规则。
- **不迁移 B / P / D**:B 依赖 Cordis 的 `ctx.on` 生命周期与插件注册面,P 面向 model-visible 工具描述,D 在上游仍是空节;搬过来没有对应机制,会变成空话。
- **根 `AGENTS.md` 置顶 `## Coding standards`**:写代码时阅读并遵循核心规范,改动相应 artifact 时先读防御模式(与上游的放置一致)。
- **在 `client-components.md` 增加"样式与选择器"一节**:最右复合选择器要有关键类或属性,组件为"非空/焦点/展开"等状态写出键;带键的复合选择器可用 `:not()`/`:empty()`,无法加键的规则用 `/* css-selector-gate: <理由> */` 注释豁免。
- **给 G.5 配门禁**:新增 `verify-no-nested-ternary` 拒绝嵌套条件表达式(函数体/类体等"调用时才运行"的代码不算嵌套),接入 `check:all` 与 CI;kit 现存的 9 处嵌套三元已改为 `if`/`switch`。
- **CSS 选择器门禁待补**:上游的 `verify-css-selectors`(含 baseline 与 `--prune`)尚未移植。kit 的 `apps/web` 还没有真实样式文件,现在加门禁只会空转,也构造不出负向对照。规则里写明"门禁待补",这是 G.3 的已登记缺口。

## Alternatives considered

- **同时迁移 B 与 P** —— 否决:Cordis 生命周期事件与工具描述在 kit 里没有对应运行时,规则无法落地。
- **同时迁移 F 与 D** —— 否决:上游就是两个占位空节,没有内容可搬。
- **现在就实现 CSS 选择器门禁** —— 暂时否决:没有样式文件可扫,门禁是空转;等 `apps/web` 有真实 CSS 后按 G.3 补检查器与 baseline,并把规则从"评审 + 待补"升级为门禁。
- **只扩展防御模式、不建 core-guidelines** —— 否决:跨功能的代码设计规则与"单 artifact 的已知缺陷类别"是两类东西,混在一起会让防御模式失去按 artifact 路由的清晰度。

## Consequences

- 文档层级增加 `core-guidelines/`;`AGENTS.md` 顶部要求写代码时遵循核心规范,并按 artifact 先读防御模式。
- G.3 从此约束后续新增规则:能脚本检查就必须带门禁,清单只缩小。G.5 的门禁 `verify-no-nested-ternary` 已进入 `check:all` 与 CI。
- **已知缺口**:CSS 选择器规则暂无门禁,前端成形后补 `verify-css-selectors` 与 baseline;补上之前该规则只有评审执行。
- 新增三份常驻文档并提高 `client-components.md` 的预算上限。
