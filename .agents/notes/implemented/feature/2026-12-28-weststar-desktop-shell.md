# Agent Note: Weststar 桌面壳与 Windows 单文件打包

Status: implemented

## Problem

Postman Studio 目前是 Node Host + 浏览器前端。需要在 Windows 上作为一个原生窗口应用运行，并尽量把运行时、前端与桌面壳打成一个可分发的单文件可执行程序，同时复用本机已有的 Weststar SDL 浏览器内核而不是 Electron。

## Decision

- **桌面启动器**:新增 `desktop/weststar/main.mjs`。它用 `loadConfig/createApplication/listen` 在当前 Node 进程内启动 Host,绑定 `127.0.0.1` 临时端口,再用 `--app --window-size=WxH <url>` 启动 Weststar;Weststar 窗口关闭后关闭 HTTP 服务、应用与 SQLite,并用数据目录下的 `desktop.lock` 保证单实例。支持 `POSTMAN_STUDIO_WESTSTAR_BIN` 覆盖壳路径和 headless 冒烟模式 `POSTMAN_STUDIO_DESKTOP_SMOKE=1`。
- **最小 Weststar app 模式补丁**:`desktop/weststar/patches/weststar-app-mode.patch` 针对上游 Weststar commit `972a3d150d75d967996ccee130bdd520f4a70d6d`,只增加 `--app` 隐藏浏览器工具栏并保留正常窗口装饰、页面标题与 F11,不引入 DSH 专用的 preload/native bridge。
- **Windows 构建与打包**:新增 `desktop-weststar-windows` GitHub Actions workflow(MSYS2 UCRT64 编译 Weststar 并复制其 DLL,Node 24.9 + pnpm 构建 Host/Web,使用 `node-linker=hoisted` 的无符号链接生产运行时,复制 Windows node.exe,编译无控制台的 C 启动器 `postman-studio.exe`,用 NSIS 生成 `PostmanStudio-Portable.exe` 与 `PostmanStudio-Setup.exe`)。便携 exe 首次运行把运行时解压到 `%LOCALAPPDATA%\PostmanStudio` 后启动,安装器安装到同目录并创建快捷方式;两者均附带真实 headless 冒烟检查(加载前端并断言 "Welcome to Postman Studio")。
- **GitHub Release Assets**:workflow 申请 `contents: write`,在 `desktop-v*` tag push 或手动 dispatch 传 `release_tag` 时调用 `gh release create/upload`(幂等,已存在则 `--clobber` 更新并刷新 notes),上传 `PostmanStudio-Portable.exe`、`PostmanStudio-Setup.exe` 与 `SHA256SUMS.txt`;普通 dispatch 不带 tag 时只产出 Actions artifact 不创建 Release。
- **文档与边界**:桌面壳细节与命令见 [desktop/weststar/README.md](../../../../desktop/weststar/README.md);根 README 增加入口。桌面版默认使用常规 SQLite 数据目录与同一 Host API,不改变 ACP/MCP 行为;ACP 仍依赖本机 DSH CLI。

## Alternatives considered

**Electron/Tauri**:需要引入新的重型运行时和跨工具链构建,且用户已有 Weststar 壳;未采用。**直接把前端放进 Weststar 内置浏览器而不启动 Host**:API、SQLite、脚本与 MCP 都在 Host,不能只靠静态前端;因此仍在本地启动 Node Host,Weststar 只负责窗口与页面渲染。**每次都解压便携运行时到临时目录**:启动慢且退出即删;改为按版本标记缓存到 `%LOCALAPPDATA%\\PostmanStudio`。

## Consequences

- Windows 机器无需预装 Node;便携 exe 是单文件分发,首次启动有解压开销,数据仍写入常规 Postman Studio 数据目录(卸载不删除用户数据)。
- 本地 Linux 已用 Xvfb 验证 Node 启动器 + Weststar `--app` 窗口渲染(窗口标题 `Postman Studio`)与冷启动冒烟;Windows 交叉编译由 GitHub Actions windows-2025 产出并做 headless 冒烟;tag/`release_tag` 会将三个资产发布到对应 GitHub Release。
- 未打包 DSH CLI,因此桌面壳内 ACP 初始不可用(可通过环境/安装 DSH 后使用);HTTP 文件、MCP stdio 与现有 Host 能力保持原样。
