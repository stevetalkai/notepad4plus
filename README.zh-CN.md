# notePad++++ — 适用于 macOS、Windows 和 Linux 的文本编辑器

[English](README.md) · **简体中文**

本仓库提供 notePad++++（也叫 notePad4plus）的 Windows 和 Linux 免费开源版。支持编辑最大 2 GiB 的文本文件、在整个文件夹中查找和替换文本，并在替换前自动备份文件。写 Markdown 时可以实时预览。

## 下载

- **macOS** 免费下载，可在应用内购买 Pro。[了解 notePad++++ Mac 版](https://notepad-plus-plus-mac.com) · **[从 Mac App Store 下载](https://apps.apple.com/us/app/notepad-code-markdown/id6759166160?mt=12)**
- **Windows x64**：[下载 Lite 版](https://github.com/stevetalkai/notepad4plus/releases/tag/v0.1.0-windows-lite.1)。
- **Linux amd64**：[下载 DEB 预览版](https://github.com/stevetalkai/notepad4plus/releases/tag/v0.1.0-deb.1)，已在 Ubuntu 24.04 LTS 和 Debian 13 测试。
- [从源码构建 Windows 或 Linux 版](#开发)。

**macOS 评分截图** · 4.8 / 5，611 个评分

![macOS 评分截图显示 611 个评分，平均 4.8 分，满分 5 分](docs/screenshots/macos-rating.png)

## 功能截图

以下截图来自 notePad++++ 的 macOS 版。

### 多标签与语法高亮

把相关文件放在多个标签里，编辑器左侧显示带语法高亮的 JSON，右侧展示结构树。

![notePad++++ macOS 版中的文件标签、JSON 语法高亮和结构树](docs/screenshots/macos-tabs.webp)

### 列编辑

选中矩形区域，一次修改多行中对齐的文字。

![notePad++++ macOS 版通过列选择同时选中五行相同的前缀](docs/screenshots/macos-column-editing.webp)

### 文件夹搜索

在整个工作区里搜索内容，打开任意匹配结果查看上下文。

![notePad++++ macOS 版在工作区中搜索示例日志里的客户编号](docs/screenshots/macos-folder-search.webp)

### Markdown 实时预览

一边编写 Markdown，一边预览标题、任务清单、表格和代码块。

![notePad++++ macOS 版将 Markdown 源码与渲染后的清单和表格并排显示](docs/screenshots/macos-markdown-preview.webp)

## 功能

最多可打开 100 个标签。退出时会保留未保存的新文档和现有文件里的修改，下次打开后可继续编辑。暂存失败时，编辑器会提示并保留窗口。

- `.log` 达到 16 MiB、其他文本超过 32 MiB 时分块打开，单个文件上限为 2 GiB。大文件可编辑、保存、另存为、分屏和查找。大文件显示模式会限制文档预览。
- 日志中的 ERROR、WARN、INFO 等级会在编辑器中高亮。文件夹搜索可直接选择磁盘目录，也可在工作区文件树里选择子目录。
- 安装 Windows 版后，可以在资源管理器中右键选中的文件夹，用编辑器打开为工作区。Linux 的 deb 安装包会把编辑器列为文件夹的可选打开方式。
- **文件**：多标签、固定标签；单组、左右、上下与四格编辑，记住布局和比例；标签与文件树可指定第 1–4 组，相邻组可比较或交换。支持常见编码（UTF-8/16、GBK、GB18030、Big5、Shift-JIS 等）与换行方式；外部修改提醒；普通文件保存前自动保留历史副本，可比较和恢复。
- **比较**：两个标签、保存版本、剪贴板、磁盘文件之间的并排或行内比较。
- **工作区**：按需加载的文件树、快速打开、文件夹搜索与替换（替换前自动备份，保留运行记录）、书签与行标记。
- **脚本**：46 个内置文本处理脚本，也可以写自己的 JavaScript 脚本；脚本在独立进程中受限运行，不能访问网络或文件，结果确认后才写入文档。
- **结构化文档**：JSON / JSONC / JSON5 浏览、格式化与搜索；YAML 浏览与语法检查；XML 校验；SQL 预览。
- **Markdown 与 HTML**：实时预览、目录与源码定位、表格与链接编辑、文档检查、图片插入；新建纯文本粘贴图片时可转成 Markdown、另存为后插图。预览支持主题配色，Mermaid 预览和导出按顺序渲染，分别使用各自配置；HTML 预览与结构面板。
- **文本与构建文件**：右键提供四组文本转换菜单；Makefile / CMake 专用高亮、折叠、缩进、符号导航与默认文件名。
- **导出**：HTML、PDF 与长图片（带水印）、打印。
- **AI**：翻译、摘要、语法修正、润色、解释代码与写作助手。运行这些功能时，选中的文字或当前文档的内容会发送给你配置的服务，费用按该服务的规则计算。
- **界面**：11 种语言，深浅色，专注模式，代码片段，命令面板；工具栏逐项隐藏和精简/恢复，记住自定义设置；状态栏可查看、复制和清空最近 100 条消息。
- **异常恢复**：页面渲染进程异常时自动重载，利用原生进程中的内存副本恢复未保存文本、编辑组与对比视图，60 秒内最多重载 3 次。普通文档约每 500 毫秒合并一次更新。较大的草稿在停止输入约 3 秒后分块写入本机，正常退出时会立即保存最新草稿。应用异常结束前尚未保存的输入可能丢失。

## 开发

项目使用 Rust 和 React，基于 [Tauri 2](https://v2.tauri.app/) 和 [Monaco Editor](https://microsoft.github.io/monaco-editor/) 构建。

需要：

- Node.js 20.19 或更新版本
- Rust 1.90（`src-tauri/rust-toolchain.toml` 会自动选择，不改变全局默认版本）
- CMake（XML 校验引擎从 `src-tauri` 内的固定源码静态构建）
- Windows：Microsoft C++ 构建工具、WebView2，以及 Windows 10 1903 或更新的 SDK（目录正则使用系统 ICU）
- Linux：WebKitGTK 4.1、pkg-config 和 ICU 开发包（例如 Ubuntu 的 `libicu-dev`）

各系统的具体依赖见 [Tauri 官方说明](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run tauri dev       # 启动桌面开发版
npm run dev             # 只在浏览器里查看界面（不能读写真实文件）
```

在 Windows 或 Linux 上运行 `npm run tauri build` 生成安装包。构建会把许可证和第三方依赖的源码链接放入安装包的 `third-party-licenses/Notices.txt` 资源文件。发布免费版安装包时，请和对应版本的源码一并提供。[第三方许可](THIRD_PARTY.md)

## 测试与检查

```sh
npm test
npm run build
node scripts/check-editor-resource-build.js
cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

## 代码结构

| 位置 | 职责 |
| --- | --- |
| `src/main.jsx`、`src/App.jsx` | 前端入口与主窗口组合 |
| `src/extensions.js` | 扩展注册表：其他版本可在启动前注册额外功能（菜单动作、侧栏区块、主题包等） |
| `src/components/`、`src/styles/` | 工具栏、标签、状态栏、对话框等通用界面 |
| `src/features/<功能>/` | 每个功能一个目录：界面、状态和测试放在一起 |
| `src/features/split/` | 四组视图、布局和比例、组目标与文档模型共享 |
| `src/features/toolbar/`、`statusHistory/` | 工具栏可见性设置与状态消息记录 |
| `src/features/buildLanguages/`、`textActions/` | Makefile/CMake 语言支持与右键文本转换 |
| `src/features/preview/`、`markdownPreview/core/mermaidRenderer.js` | 预览配色与按顺序执行的 Mermaid 渲染 |
| `src/features/documents/RendererCheckpoint.js`、`useRendererViewRecovery.js` | 只发送变动文档，重载后恢复组布局、视图和对比状态 |
| `src/features/layout/workspaceExtensions.js` | 主窗口扩展接口的字段说明 |
| `src/platform/` | 桌面命令调用、菜单与窗口事件 |
| `src/i18n/` | 11 种语言的界面文案（`locales/*.json`），键名统一用 `app.` 前缀 |
| `src-tauri/src/lib.rs` | 原生入口：注册命令、插件与菜单 |
| `src-tauri/src/files/` | 文件授权、编码、磁盘版本检查和安全写入 |
| `src-tauri/src/workspace/` | 文件树、索引、文件夹搜索替换、备份与运行记录 |
| `src-tauri/src/scripts/` | 脚本库与受限执行进程 |
| `src-tauri/src/renderer_recovery/` | 渲染进程异常监听、重载次数限制与原生内存副本 |
| `src-tauri/src/api/` | 对外公开的精简接口，供包装这个库的其他应用使用 |
| `src-tauri/capabilities/` | 主窗口可调用的命令清单 |

## 贡献

欢迎提交 Issue 和 Pull Request，提交前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。所有贡献需要同意[贡献者许可协议（CLA）](CLA.md)。

## 许可证

免费版的项目代码按 [GNU 通用公共许可证第 3 版或更新版本（GPL-3.0-or-later）](LICENSE) 发布。第三方组件保留各自的许可证和版权声明。来源及构建产物中的许可文件见 [第三方许可](THIRD_PARTY.md)。
