# XML 引擎固定来源

仓库内的 `libxml2-2.15.4-source.tar.xz` 由官方归档重新打包。移除了 `test/wap.xml` 和 `result/` 中对应的七份测试结果。保留其余文件，包括构建源码和许可。

- 来源：<https://download.gnome.org/sources/libxml2/2.15/libxml2-2.15.4.tar.xz>
- 官方校验文件：<https://download.gnome.org/sources/libxml2/2.15/libxml2-2.15.4.sha256sum>
- 官方归档 SHA-256：`98087fd181d9070724f3fbc65c7377db03038eb92bd882374daff44940138821`
- 项目归档 SHA-256：`b8f437b21383b93bf5cb43321c5c864897669f5913a990f4e4ed382a260f512d`
- 归档中保留 `Copyright`，应用附带 [许可正文](../../public/third-party-licenses/libxml2-Copyright.txt)及[源码中的附加声明](../../public/third-party-licenses/libxml2-Source-NOTICES.txt)。

从免费版根目录重新打包时，指定下载的官方归档和一个新输出路径。

```sh
python3 scripts/prepare-libxml2-source.py /path/to/libxml2-2.15.4.tar.xz /path/to/libxml2-2.15.4-source.tar.xz
```

构建只读取本地归档，每次核对校验值；不下载、不链接系统旧 XML 库。CMake 静态编译库，用同一构建安装的头文件编译桥接。启用完整 DTD／XSD 1.0，关闭 catalog、HTTP、动态模块、官方程序和测试。

Linux／macOS 使用系统 iconv 支持扩展规则编码；Windows 使用 Windows 10 1903 及更新系统的合并 ICU 库，适配说明见 [Windows 编码构建](windows-icu/README.md)。静态库、头文件和系统依赖名称均在构建时明确指定；不能把本机编译视为 Windows／Linux 已通过，两个目标平台的实际构建和规则编码仍需验收。
