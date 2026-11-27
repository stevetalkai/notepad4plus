葡萄牙语编辑器资源来源与生成

此资源只用于项目锁定的 Monaco Editor 0.54.0。目标顺序来自本机依赖的
`esm/nls.keys.json`，每条译文按模块路径和文案键查找。不会借用其他版本的数字编号。
本机 `nls.metadata.json` 的模块键及英文正文同时用于验证目标顺序。

2031 个位置来自微软 vscode-loc 的固定提交：
https://github.com/microsoft/vscode-loc/blob/bcbd7ad81b5d125fd8c429629763255ad4653c50/i18n/vscode-language-pack-pt-BR/translations/main.i18n.json

剩余两个位置来自另一个固定提交：
https://github.com/microsoft/vscode-loc/blob/0f157dee0cdcbf58cdf51a221ee94751c7f35e75/i18n/vscode-language-pack-pt-BR/translations/main.i18n.json

两个新增键都位于 `vs/editor/common/config/editorOptions`：
- `inlineSuggest.suppressInSnippetMode`
- `inlineSuggest.emptyResponseInformation`

已核对这两个键在微软 editorOptions 源码中的英文与本机 metadata 的英文相同。
生成脚本额外锁定其英文全文；未来依赖或英文变化时必须重新审核。
新版葡萄牙语资源的其余内容不会用于此资源，因为有模块删除和参数变化。

生成结果包含全部 2033 个位置，其中有 47 个重复的模块/键位置，均保留。
所有译文为非空字符串，数字参数的编号和出现数量均与本机英文一致。
每行最多 3 项，使资源文件小于 800 行。原有快捷键名称、格式模板和通用技术词
可能与英文相同；这不代表使用了缺项后备。
完整文件、键清单、英文清单、译文内容和来源的 SHA-256 指纹见 `pt-BR.sources.json`。

从 TauriApp 目录执行（需要 Node.js 和网络，不安装额外依赖）：

```
rtk proxy node scripts/generate-monaco-portuguese.mjs --write
rtk proxy node scripts/generate-monaco-portuguese.mjs --check
```

不带 `--write` 时只核对已有文件，不写入。所有内容验证完成后才开始写入。
脚本拒绝其他 Monaco 版本、键顺序、英文清单或未经审核的译文内容。

译文和官方 Monaco 资源均由 Microsoft 以 MIT 许可发布。此文件保留翻译来源的
许可原文于 `LICENSE.vscode-loc.txt`。分发译文的副本或主要部分时须随发行包保留
Microsoft 版权及许可声明；Monaco 自身依赖的许可声明也须保留。
官方翻译许可：
https://github.com/microsoft/vscode-loc/blob/0f157dee0cdcbf58cdf51a221ee94751c7f35e75/LICENSE.md

瑞典语使用单独维护的项目译文，来源与检查见 [sv.sources.md](sv.sources.md)。
它不是微软官方瑞典语包，也不使用本文件的葡萄牙语来源；尚未经过母语人员逐项审校。
