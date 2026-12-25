# F: 前端

适用于渲染 Web UI 的客户端包与应用。

<a id="f1"></a>
## F.1: 布局和动画用 CSS 与浏览器机制,不用实时 JS 校准

### 理由

- **先定义需求,再选手段。** 大多数布局与动效不需要精确测量:轻微误差,或让浏览器跑动画并重排,通常就满足需求。即使 JS 能让结果更精确或更好验证,也不是用 JS 的理由;CSS 或浏览器机制能做到,就不要用 JS。
- **必须用 JS 时,控制重绘、重排与重渲染。** 限制对 `getBoundingClientRect`、`offsetHeight`、`scrollHeight` 的频繁或无谓读取,`useLayoutEffect` 里的重复工作,以及它们引发的重渲染。
- **出现观察器或逐帧动画,说明需求本身该重定义。** `ResizeObserver` 或 `MutationObserver` 处理布局、尺寸或可见性时,先问为什么 CSS 做不到。用 `requestAnimationFrame` 逐帧读写布局的动画通常会卡顿;逐帧写样式去复现 CSS 动画、滚动时间线或视图时间线能表达的效果(例如跑马灯),也应改用 CSS。只保留没有 CSS 等价物的逐帧动画,例如画布计算、指针跟随拖拽、输入驱动的弹簧。
- **CSS 也有成本。** 大范围匹配的 `:has()`、覆盖大段祖先的选择器、沿深继承链使用的 CSS 变量,都会让局部改动触发大范围样式重算与布局;选择器与变量保持在局部。

### 反例

```tsx ignore-check
useLayoutEffect(() => setCollapsed(list.scrollHeight > list.clientHeight), [items])
const width = useObservedWidth(containerRef)
const tick = () => { x += 2; el.style.transform = `translateX(${x}px)`; requestAnimationFrame(tick) }
```

三处都把工作搬进了 JS:一次重排加额外重渲染、一次宽度订阅、一个逐帧主线程循环;需求本身用一个约束和一段动画就能满足。

### 正例

```css
/* 宽度范围交给布局引擎 */
.panel { width: clamp(300px, calc((100% - var(--content-width)) / 2 - 48px), 360px); }
/* 父级给容器高度;滚动位置驱动显现 */
.container { container-type: size; block-size: 100%; }
.steps { max-height: 100cqh; }
.fade-in { animation: fade linear both; animation-timeline: view(); }
/* 跑马灯只移动 transform,在合成层完成 */
.marquee { animation: marquee 12s linear infinite; }
```

组件只保留数据与类名:不再测量、不持有尺寸 state、不跑 effect。

### 备选

- 尺寸、位置与可见性:用 `clamp()`、`container-type` 配合容器查询单位、被样式化元素自身带键的 `:has()`、`sticky` 与 `scroll-snap` 代替 JS 计算;选择器范围遵循[带键选择器规则](../defensive-patterns/client-components.md#keyed-selectors),变量就近声明。
- 动画:逐帧读写布局,或逐帧写样式去表达 CSS 动画、滚动或视图时间线能表达的效果,改用 `transition`、`@keyframes` 与滚动或视图时间线,不用 `requestAnimationFrame`;只动画 `transform` 与 `opacity`,以便合成。
- 视觉时序:延迟、相位对齐、循环与呼吸效果用 CSS 动画设置与可合成关键帧;不要用 Web Animations API 控制这些时序。例如在设置 `startTime` 前用 `getAnimations()` 读动画状态,会强制同步样式重算。若合成层驱动的 CSS 无法达到目标,只有在 UI 允许时简化或去掉效果;否则报告限制,不实现该改动。
- 测量不可避免时:集中到一个注入的测量钩子,读一次并在同一帧提交;`ResizeObserver` 或 `MutationObserver` 只用于外部变化源,并说明为什么 CSS 做不到。

### 例外

- 虚拟化、canvas、WebGL 与原生绘制。
- 必须把尺寸交给宿主、写入持久化数据,或用于与样式无关的决策。
- JS 必须驱动的命令式第三方控件,例如地图与编辑器。
- `useLayoutEffect`:见[防御模式的客户端组件页](../defensive-patterns/client-components.md)的约束。

### 说明

实时 JS 校准指在运行时读取布局结果,或逐帧写样式来决定布局、尺寸、可见性、滚动或动画进度。它适用于渲染 Web UI 的客户端组件及其浏览器侧服务;服务端没有布局,不适用。

### 执行

评审:新改动里的实时校准都标记——在 `useLayoutEffect` 里读布局属性并据此 `setState` 或写样式;频繁或无谓读取 `getBoundingClientRect`、`offsetHeight`、`scrollHeight`;为尺寸或可见性用 `ResizeObserver`/`MutationObserver`;用 `requestAnimationFrame` 逐帧读写布局,或逐帧写样式去表达 CSS 动画、滚动或视图时间线能表达的效果(除 CSS 无对应机制时);范围过大的选择器或 CSS 变量。问作者:什么必须精确、什么可以放松、为什么浏览器机制做不到。

若提议用 Web Animations API 控制视觉时序,即使它是唯一能满足要求时序的实现,也拒绝。本规则覆盖的 CSS 效果要在目标浏览器验证时序,并用性能 trace 确认合成层推进动画、主线程没有逐帧工作;多个实例需要保持相位时,在负载下错峰启动与重启后测量相位差,并与容差比较。
