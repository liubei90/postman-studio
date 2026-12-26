# Agent Note: HTTP 文件编辑器光标与内联组件修复

Status: implemented

## Problem

在 HTTP 文件集合中,响应卡片和 Run 控件是 CodeMirror 的块级 widget。把光标放到响应卡片下方空行直接输入时,文字会落到响应卡片上方的前一行(或与下一行合并),必须先输入换行才正常;在请求行前的空行输入还会触发页面异常 `RangeError: Invalid array length`,导致编辑器状态没有更新、保存按钮也不进入未保存状态。

## Decision

- 将直接依赖 `@codemirror/view` 升级到 `^6.44.5`。6.44.4 的 `isAtDocEnd` 在遇到后续兄弟节点是块级 widget 时缺少 `cur = next`,会在连续 widget 上无限向数组 push;6.44.5 已补上该赋值,修复了输入前空行时的异常。
- 块级 widget 根节点不再使用垂直 margin:`.pm-http-run-wrap` 与 `.pm-http-response-wrap` 作为无 margin 的外层包装,用 padding 提供视觉间距(Run 行与响应卡片的边框、背景和阴影放在内层 `.pm-http-run-row` / `.pm-http-response-card`)。这符合 CodeMirror 对块级装饰的测量约束,使编辑器高度图与实际 DOM 坐标一致。
- Run 控件改为放在请求行起始位置、`block: true` 且 `side: -1`;响应控件放在请求最后一行末尾、`block: true` 且 `side: 1`。两者均属于合法的 WidgetBefore/WidgetAfter 块装饰,不占用相邻文本行的光标位置。
- 解析器与请求执行语义不变;输入修复后页面数据、未保存态与保存流程按原有 draft 状态工作。

## Alternatives considered

**只调整 Run/响应 widget 的位置或加空白行**:无法修复 6.44.4 的抛出异常与未提交状态;加空行还会污染用户文件内容。

**自己 patch `@codemirror/view`**:上游 6.44.5 已修复同一问题,直接升级并锁定最低版本更可维护。

**把间距保留为 margin 并调用 requestMeasure**:文档明确不建议块级装饰使用垂直 margin;用外层 padding 包装从根本上匹配测量模型。

**改用行内 widget 或独立响应面板**:无法保持“每个请求上方 Run、响应内联在请求下方”的交互要求。

## Consequences

- 在响应卡片下方的空行输入、在请求前空行输入、在正文行或请求行编辑都直接落在光标所在行;无需先输入换行,也不会再出现未保存态不更新。
- `@codemirror/view` 最低版本为 6.44.5;后续若改动块级 widget 的容器样式,必须保持根节点无垂直 margin 并使用 padding 包装。
- 已通过真实浏览器对空行、正文行、大响应折叠后的下方空行与页面异常监听验证,测试与文档门禁后续运行。
