# 第三方许可

- JavaScript 依赖及其固定版本记录在 [package-lock.json](package-lock.json)。`npm run build` 会把已安装运行依赖的许可证和版权声明汇总到 `dist/third-party-licenses/JavaScript-NOTICES.txt`，并把免费版的 GPL 正文复制到 `dist/LICENSE`。
- Rust 依赖及其固定版本记录在 [Cargo.lock](src-tauri/Cargo.lock)。`npm run tauri build` 在打包前生成 `third-party-licenses/Notices.txt`，作为桌面应用资源分发，汇总前端、静态资源与目标平台的 Rust 许可声明。每个 Rust 依赖都附有相同版本的源码下载地址，包括使用 MPL 2.0 的依赖。包内缺失的许可正文取自[对应的上游发布版本](scripts/native-dependency-licenses)。
- 应用内置的 libxml2 源码归档及许可证一并保存在 [vendor 目录](src-tauri/vendor/README.md)。
- KaTeX 公式字体使用 SIL 开放字体许可证 1.1。版权人及保留的字体名称取自字体文件。[字体声明](public/third-party-licenses/KaTeX-Fonts-OFL.txt) · [SIL 官方许可正文](https://openfontlicense.org/open-font-license-official-text/)
- Monaco 附带的 Codicons 字体使用 CC BY 4.0。随应用保留 Microsoft 和贡献者署名、原字体来源和许可正文。[字体声明](public/third-party-licenses/Codicons-NOTICE.txt) · [Monaco 对应的 VS Code 源码许可声明](https://github.com/microsoft/vscode/blob/484fdf69b8509c1c9370d913b32e9f6d3a68cc99/ThirdPartyNotices.txt#L2826)
- Monaco 编辑器的葡萄牙语和瑞典语翻译分别保留来源记录，许可证副本位于 [翻译许可目录](public/licenses)。[葡萄牙语来源](src/i18n/monaco/pt-BR.sources.md) · [瑞典语来源](src/i18n/monaco/sv.sources.md)
- 文本比较算法中的 Swift 衍生代码、Unicode 数据与其他内置资源的声明随构建产物分发。[第三方声明目录](public/third-party-licenses)

以下 JavaScript 依赖的 npm 包未单独提供许可文件。构建时会使用随源码保存的对应声明。

| 依赖 | 许可来源 |
| --- | --- |
| `@vscode/l10n` 0.0.18 | [该发布版本的 MIT 许可](https://github.com/microsoft/vscode-l10n/blob/fc7e3d79ddb91a2cc24a9730aad912026a43dbf2/LICENSE) |
| `format` 0.2.2 | [该版本 README 中的版权声明](https://github.com/samsonjs/format/tree/4f898096759776b7c84fa7a25b13c923dadfe46e) · [作者的 MIT 许可证正文](https://sjs.mit-license.org/) |
| `rehype-katex` 7.0.1、`remark-math` 6.0.0 | 两个发布版本使用相同的 MIT 许可证。[rehype-katex](https://github.com/remarkjs/remark-math/blob/88a9497e1ede93b958237c85edbf5651faeca7af/license) · [remark-math](https://github.com/remarkjs/remark-math/blob/d5d0660b150810a535bbb07eac6cc96a4510aa24/license) |
| `fastdom` 1.0.12、`strictdom` 1.0.1 | 对应 npm 归档中 `README.md` 的完整 MIT 许可证。[fastdom](https://www.npmjs.com/package/fastdom/v/1.0.12) · [strictdom](https://www.npmjs.com/package/strictdom/v/1.0.1) |
