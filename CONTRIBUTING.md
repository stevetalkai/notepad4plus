# 参与贡献

感谢你愿意改进 notePad++++。

## 提交前

1. **同意 CLA**：第一次提交 Pull Request 时，请在描述里写上这一行（每位贡献者只需写一次）：

   ```
   I have read the CLA (CLA.md) and agree to its terms.
   ```

   没有这句话的 Pull Request 无法合并。

2. **较大的改动先开 Issue** 说明想法，避免做了却和计划冲突。
3. **注明第三方代码和资源的来源。** 在提交说明中给出原始链接和许可证，并保留原版权声明。

## 代码约定

- 一个功能一个目录（`src/features/<功能>/`），界面、状态和数据分开，避免超长文件。
- 新的界面文字加到 `src/i18n/locales/` 的全部 11 个语言文件，键名用 `app.` 前缀；`npm test` 会检查各语言是否齐全、占位符是否一致。
- 新的原生命令需要在 `src-tauri/capabilities/` 里登记。
- 脚本执行必须保持受限：不能访问网络、文件或进程。

## 检查

提交前请确认以下命令全部通过：

```sh
npm test
npm run build
cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --check
```

## 许可证

你的贡献会以 [GPL-3.0-or-later](LICENSE) 随项目发布，并按 [CLA](CLA.md) 授权给维护者。
