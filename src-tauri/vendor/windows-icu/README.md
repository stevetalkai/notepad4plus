# Windows XML 扩展编码

这里仅将 libxml2 2.15.4 使用的 `<unicode/ucnv.h>` 转接到 Windows SDK 提供的 `<icu.h>`。接口声明、类型及导入标记全部来自 SDK，没有复制 ICU 头文件，也没有另外分发 ICU 库。

Windows 分支必须使用 Windows 10 1903 或更新版本的 SDK 和系统，链接合并导入库 `icu.lib`；实际运行时由系统 `icu.dll` 提供转换能力。微软明确说明，使用这个合并库时可以省略 `CoInitializeEx`，这与早期 `icuuc.lib`／`icuin.lib` 的要求不同。

官方合并头文件提供固定 libxml2 编码实现所需的 `ucnv_open`、`ucnv_close`、`ucnv_convertEx`、`ucnv_setToUCallBack`、`ucnv_setFromUCallBack`，以及 `UCNV_TO_U_CALLBACK_STOP`／`UCNV_FROM_U_CALLBACK_STOP`、错误码和 `UChar`。SDK 不提供 `U_ICU_VERSION`，这里不编造版本号，也不把操作系统中的实现描述成某个独立 ICU 发布版本。

构建接入需要在 Windows 的 libxml2 CMake 配置中设置：

- `CMAKE_MODULE_PATH=<src-tauri>/vendor/cmake`
- `LIBXML2_WITH_ICU=ON`
- `LIBXML2_WITH_ICONV=OFF`

`FindICU.cmake` 创建 `ICU::uc` 导入目标，为它添加本目录的包含路径并链接 `icu`。配置阶段只编译并链接一个小检查程序，核对 libxml2 用到的所有转换函数、回调及错误码；不会执行该程序。显式设置低于 Windows 10 1903 的 `NTDDI_VERSION` 会被拒绝。非 Windows 分支转交 CMake 自带的 `FindICU.cmake`，不使用这里的头文件。

此目标服务于本项目私有的静态 libxml2 构建；不将生成的 libxml2 安装目录作为独立开发库分发。应用的 Rust 链接步骤仍须保留已有的 `icu` 系统库链接。

这些文件补充的是构建路径。Shift_JIS、GBK 等转换的实际结果仍需在 Windows 上验收；未执行 Windows 构建或编码测试，不能以本机 macOS 校验代替。

来源：

- [微软 ICU 系统库说明](https://learn.microsoft.com/en-us/windows/win32/intl/international-components-for-unicode--icu-)
- [微软官方 SDK 合并 ICU 头文件](https://github.com/microsoft/win32metadata/blob/main/generation/WinSDK/RecompiledIdlHeaders/um/icu.h)
- [微软官方 SDK 目标版本常量](https://github.com/microsoft/win32metadata/blob/main/generation/WinSDK/RecompiledIdlHeaders/shared/sdkddkver.h)
- [固定 libxml2 2.15.4 官方源码归档](https://download.gnome.org/sources/libxml2/2.15/libxml2-2.15.4.tar.xz)，其中 `encoding.c` 的 `LIBXML_ICU_ENABLED` 分支及 `CMakeLists.txt` 为本适配依据。
