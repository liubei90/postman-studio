# 核心编码规范(Core guidelines)

## 摘要

写本仓库代码的规则,仿照 [C++ Core Guidelines](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines)。每条规则有稳定 ID,以及 [G.1](general.md#g1) 规定的各个部分。

## 分节

- [G: 通用](general.md)
  - [G.1: 每条规则用标准格式写](general.md#g1)
  - [G.2: 公共接口参数不用回调](general.md#g2)
  - [G.3: 能脚本检查的规则必须同 PR 带门禁](general.md#g3)
  - [G.4: 只存状态,派生值用函数或方法计算](general.md#g4)
  - [G.5: 禁止嵌套三元表达式,操作数保持字面量级](general.md#g5)
  - [G.6: 不在基础设施里实现具体业务](general.md#g6)
  - [G.7: 在集成点把外部数据翻译成领域类型](general.md#g7)
  - [G.8: 让非法状态不可表示](general.md#g8)
  - [G.9: 改动输入后,按效果给每个旧值分级](general.md#g9)
- [F: 前端](frontend.md)
  - [F.1: 布局和动画用 CSS 与浏览器机制,不用实时 JS 校准](frontend.md#f1)

## 定位与范围

这套规范之于本仓库,相当于 C++ Core Guidelines 之于 C++:它是"怎么写代码"的标准,与代码实现什么功能无关。

规则只要在"换一个功能仍然成立"时就属于这里,例如接口、类型、错误、资源所有权、并发、状态、组件结构与数据格式。

业务领域规则不属于这里。描述某个功能、模块或产品决策必须怎么做的规则放在它的家:包 README、[architecture.md](../architecture.md),或 [Agent Note](../../.agents/notes/README.md)。只针对单个 artifact 的已知缺陷类别的评审检查,放在[防御模式](../defensive-patterns/README.md)。

## 使用方式

完成变更前,对照全部规则检查它新增或修改的代码。违反就修,或在变更里说明为什么该规则不适用。不需要顺手迁移本次没触碰的既有代码,包括门禁记录在案的既有违例([G.3](general.md#g3))。

引用规则时用 ID,例如"违反 G.2"。改动涉及的 artifact 同时读[防御模式](../defensive-patterns/README.md)。
