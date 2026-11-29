# notePad++++ — Text editor for macOS, Windows, and Linux

**English** · [简体中文](README.zh-CN.md)

notePad++++ (also known as notePad4plus) is a Notepad++ alternative for Mac. This repository contains the free, open-source edition for Windows and Linux. Edit text files up to 2 GiB, replace text across folders with automatic backups, and preview Markdown as you write.

## Downloads

- On **macOS**, download the app for free and purchase Pro in the app to unlock advanced features. [Explore notePad++++ for Mac](https://notepad-plus-plus-mac.com/en/) · **[Download on the Mac App Store](https://apps.apple.com/us/app/notepad-code-markdown/id6759166160?mt=12)**
- **Windows x64**: [Download Lite](https://github.com/stevetalkai/notepad4plus/releases/tag/v0.1.0-windows-lite.1).
- **Linux amd64**: [Download the DEB preview](https://github.com/stevetalkai/notepad4plus/releases/tag/v0.1.0-deb.1), tested on Ubuntu 24.04 LTS and Debian 13.
- [Build the Windows or Linux edition from source](#development).

**Mac App Store rating snapshot** · 4.8 out of 5 from 611 ratings

![macOS rating screenshot showing 4.8 out of 5 from 611 ratings](docs/screenshots/macos-rating.png)

## Feature highlights

These screenshots show notePad++++ on macOS.

### Tabs and syntax highlighting

Keep related files open in tabs and read highlighted JSON beside its structure tree.

![notePad++++ on macOS showing tabs, highlighted JSON, and a JSON tree](docs/screenshots/macos-tabs.webp)

### Column editing

Select a rectangular block to change the same part of several aligned lines at once.

![Column selection highlighting the same prefix across five lines in notePad++++ on macOS](docs/screenshots/macos-column-editing.webp)

### Folder search

Search across the files in a workspace and open a match to see it in context.

![Workspace search for customer IDs in sample log files in notePad++++ on macOS](docs/screenshots/macos-folder-search.webp)

### Live Markdown preview

Write Markdown beside a live preview of your headings, checklists, tables, and code.

![Markdown source beside the rendered checklist and table in notePad++++ on macOS](docs/screenshots/macos-markdown-preview.webp)

## Features

Open up to 100 tabs. When you quit, the editor keeps unsaved new documents and changes to existing files so you can pick up where you left off. If it fails to save the drafts, it shows a warning and keeps the window open.

- **Large files** open in chunks starting at 16 MiB for `.log` files and above 32 MiB for other text files, up to 2 GiB per file. You can edit, save, use Save As, search, and work in split views. Large-file mode limits document previews.
- **Logs and folder search** offer ERROR, WARN, and INFO highlighting. Search a folder from disk or choose a subfolder in the workspace tree.
- **Desktop integration** lets you right-click a folder in Windows File Explorer to open it as a workspace. On Linux, the `.deb` package adds the editor to the list of apps that can open folders.
- **Editing** supports tabs, pinned tabs, side-by-side and stacked splits, and a four-pane grid with saved layouts and pane sizes. Send tabs or files from the tree to groups 1–4, or compare and swap adjacent groups. Choose from common encodings and line endings, including UTF-8, UTF-16, GBK, GB18030, Big5, and Shift-JIS. The editor alerts you to changes on disk and saves a history copy before writing a regular file, so you can compare or restore it.
- **Compare** tabs, saved versions, clipboard text, and files on disk side by side or inline.
- **Workspaces** include a file tree that loads on demand, Quick Open, folder search and replace, bookmarks, and line markers. Folder replacement saves a backup first and records each run.
- **Scripts** include 46 built-in text-processing scripts and support custom JavaScript. Scripts run in a separate process with file and network access blocked. The editor applies the results after you confirm them.
- **Structured documents** support browsing, formatting, and searching JSON, JSONC, and JSON5. You can also browse YAML and check its syntax, validate XML, and preview SQL.
- **Markdown and HTML** offer live previews. Markdown includes a table of contents with source navigation, table and link editing, document checks, and image insertion. You can turn a new plain-text document into Markdown when pasting an image and save it before inserting the image. Previews follow the editor theme. Mermaid diagrams render in order, with separate settings for previews and exports. HTML includes a document structure panel.
- **Text and build files** have four groups of text transformations in the context menu. Makefile and CMake support includes syntax highlighting, folding, indentation, symbol navigation, and default filenames.
- **Export** to HTML, PDF, or a long image, and print documents. PDF and long image exports carry a watermark.
- **AI tools** can translate, summarize, correct grammar, polish text, explain code, and assist with writing. These features send the selection or current document to the service you configure. That service's pricing applies.
- **Interface** options include 11 languages, light and dark themes, focus mode, snippets, and a command palette. Hide individual toolbar buttons or switch to a compact toolbar and restore it later. The app remembers these choices. The status bar lets you view, copy, or clear the last 100 messages.
- **Recovery** reloads the interface after a renderer error and restores unsaved text, editor groups, and comparison views from the app's in-memory copy. It can reload up to three times in 60 seconds. Updates for typical documents are grouped about every 500 milliseconds. Larger drafts are saved locally in chunks after about three seconds of inactivity. A normal quit saves the latest draft. An unexpected shutdown can lose recent unsaved input.

## Development

The desktop app uses Rust with Tauri 2, React for the interface, and Monaco Editor for editing. [Tauri](https://v2.tauri.app/) · [Monaco Editor](https://microsoft.github.io/monaco-editor/)

- Node.js 20.19 or later
- Rust 1.90, selected automatically by `src-tauri/rust-toolchain.toml` for this project
- CMake to build the statically linked XML validator from the pinned source in `src-tauri`
- On **Windows**, Microsoft C++ Build Tools, WebView2, and the Windows 10 SDK version 1903 or later. Folder search with regular expressions uses the system ICU library.
- On **Linux**, WebKitGTK 4.1, pkg-config, and ICU development packages such as `libicu-dev` on Ubuntu

See the platform-specific setup instructions. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

```sh
npm ci
npm run tauri dev       # Run the desktop development build
npm run dev             # Preview the interface in a browser with file access disabled
```

Run `npm run tauri build` on Windows or Linux to create installers. The build bundles licenses and source links for third-party dependencies in `third-party-licenses/Notices.txt`. Distribute the corresponding source code alongside any free-edition installer you publish. [Third-party licenses](THIRD_PARTY.md)

## Tests and checks

```sh
npm test
npm run build
node scripts/check-editor-resource-build.js
cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

## Project structure

| Path | Purpose |
| --- | --- |
| `src/main.jsx`, `src/App.jsx` | Frontend entry point and main window layout |
| `src/extensions.js` | Registry for menu actions, sidebar sections, themes, and other extensions registered before startup |
| `src/components/`, `src/styles/` | Shared controls such as toolbars, tabs, status bars, and dialogs |
| `src/features/<feature>/` | Interface, state, and tests for each feature |
| `src/features/split/` | Four editor groups, split sizes, group targets, and shared document models |
| `src/features/toolbar/`, `statusHistory/` | Toolbar visibility settings and status message history |
| `src/features/buildLanguages/`, `textActions/` | Makefile and CMake language support and context-menu text transformations |
| `src/features/preview/`, `markdownPreview/core/mermaidRenderer.js` | Preview colors and sequential Mermaid rendering |
| `src/features/documents/RendererCheckpoint.js`, `useRendererViewRecovery.js` | Send changed documents only and restore group layouts, views, and comparisons after reload |
| `src/features/layout/workspaceExtensions.js` | Fields supported by main-window extensions |
| `src/platform/` | Desktop commands, menus, and window events |
| `src/i18n/` | Interface strings in 11 languages under `locales/*.json`, with keys prefixed by `app.` |
| `src-tauri/src/lib.rs` | Native entry point for registering commands, plugins, and menus |
| `src-tauri/src/files/` | File access, encoding, version checks, and safe writes |
| `src-tauri/src/workspace/` | File tree, index, folder search and replace, backups, and run history |
| `src-tauri/src/scripts/` | Script library and restricted execution process |
| `src-tauri/src/renderer_recovery/` | Detect renderer errors, limit reloads, and retain an in-memory copy for recovery |
| `src-tauri/src/api/` | Public interfaces for applications that wrap the shared library |
| `src-tauri/capabilities/` | Commands the main window can call |

## Contributing

Issues and pull requests are welcome. Please read the contributing guide first. Contributions require agreement to the Contributor License Agreement (CLA). [Contributing guide](CONTRIBUTING.md) · [CLA](CLA.md)

## License

The free edition's source code is licensed under the GNU General Public License version 3 or later (GPL-3.0-or-later). Third-party components retain their own licenses and copyright notices. [Project license](LICENSE) · [Third-party license details](THIRD_PARTY.md)
