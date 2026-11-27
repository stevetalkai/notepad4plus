# 项目瑞典语 Monaco 文案来源与检查

日期：2026-10-04。目标依赖固定为 Monaco Editor 0.54.0。

## 原始来源

英文及文案身份来自本机 `node_modules/monaco-editor/esm/` 的三个公开文件：
`nls.keys.json`、`nls.messages.json`、`nls.metadata.json`。模块数为 172，运行时需要
2033 个文案位置，其中有 1986 个唯一的模块/键组合；重复的 47 个位置必须保留。
同一英文在不同模块中出现时仍保留各自的模块/键身份，不按另一版本的数字编号对应。

依赖的公开发行记录与固定版本下载地址：

- https://registry.npmjs.org/monaco-editor/0.54.0
- https://registry.npmjs.org/monaco-editor/-/monaco-editor-0.54.0.tgz
- 发布包完整性：`sha512-hx45SEUoLatgWxHKCmlLJH81xBo0uXP4sRkESUpmDQevfi+e7K1VuiSprK6UpQ8u4zOcKNiH0pMvHvlMWA/4cw==`

2026-10-04 再次读取微软两个目录，均没有瑞典语包：

- https://api.github.com/repos/microsoft/vscode-loc/contents/i18n
- https://api.github.com/repos/microsoft/vscode-loc-deprecated/contents/i18n
- 微软当前支持语言说明：https://github.com/microsoft/vscode-loc

未发现能按当前模块/键完整对应、许可明确的第三方瑞典语资源。因此本资源由项目
开发代理逐批翻译公开英文生成，**不是 Microsoft 官方瑞典语翻译**，没有从其他
版本的数组位置拼接，也没有安装第三方语言扩展。

本轮尝试按 `copilot-mini-assist` 技能启动已有本地翻译桥，但 SDK 与 CLI 的时间
格式不兼容导致启动失败，未产生翻译结果；本次启动进程随后退出，端口检查确认已
关闭。最终译文由 Codex 开发代理生成和抽查，不把辅助桥未完成的调用写成来源。
没有提交用户正文、文件路径、剪贴板或私人配置到翻译服务。

## 可复现生成

`sv.translations.json` 是可维护的项目译文源，每条记录有 `module`、`key`、
`english` 和 `translation`。源文件同时锁定依赖版本、英文清单和模块/键清单的
SHA-256 指纹。`sv.json` 是按已安装依赖顺序生成的加载数组，不作为人工编辑入口。
两个数据文件每行最多三项，均小于 800 行。

从 TauriApp 目录运行：

```
rtk proxy node scripts/generate-monaco-swedish.mjs --write
rtk proxy node scripts/generate-monaco-swedish.mjs --check
rtk proxy node --test scripts/generate-monaco-swedish.test.mjs
```

生成不联网、不启动服务、不安装依赖。全部记录验证成功后才写入运行时资源与来源
清单；默认及 `--check` 只核对已有文件。依赖版本、模块顺序、英文或对应键变化时
必须重新审核，脚本拒绝直接套用旧数字位置。

检查包括：所有位置完整且非空、源记录没有额外或重复模块/键、metadata 的模块键和
英文顺序一致、数字参数的编号及出现次数、ASCII 数值、反引号代码、引号内代码
字面、驼峰标识、Markdown 链接目标和 URL、HTML、变量、实际换行、字面转义、菜单
`&&` 标记和强调标记。Unicode 与 JSON 转义由 JSON 解析和重新序列化验证，不要求
把瑞典语的 å、ä、ö 写成 Unicode 转义。全部结果及资源指纹由 `sv.sources.json` 记录。

格式检查只证明译文能保持调用参数和结构；英文与瑞典语相同的快捷键、技术名称、
格式模板或月份缩写不视为缺项。全文已经有项目译文，但尚未经过瑞典语母语人员
逐项审校，**不能声明全部语义或措辞已经人工确认正确**。开发代理抽查不等于母语
人工审校，语义状态随源记录保存，后续应重点检查无障碍说明和较长设置描述。

项目统一术语包含：`kortkommando`（快捷键）、`förslag på raden`（行内建议）、
`inbäddade tips`（嵌入提示）、`Snabbrättning`（快速修复）、`förhandsvisning`
（预览）、`fragment`（片段）、`förslagsrutan`（建议框）、`jämförelseredigerare`
（比较编辑器）。属性名称、代码示例、命令 URI 和技术值保留英文原样。

## 许可与分发

公开英文来源属于 Monaco Editor，Microsoft 以 MIT 许可发布。本资源是该英文的
项目衍生译文，不声称属于微软语言包，也不以葡萄牙语的 vscode-loc 来源代替本资源
来源。`sv.LICENSE.txt` 保存安装包中 Monaco MIT 许可的原文，发行资源还包含
`public/licenses/monaco-editor-swedish.txt` 的相同声明；分发本资源或其主要
部分时必须随资源保留 Microsoft 版权和许可声明。

官方许可文件：https://github.com/microsoft/monaco-editor/blob/main/LICENSE.txt

Monaco 本身依赖的完整许可保留义务继续适用。此说明不改变应用其他代码或用户
文件的许可，不新增在线翻译运行时；应用启动仅使用打包的本地文案。
