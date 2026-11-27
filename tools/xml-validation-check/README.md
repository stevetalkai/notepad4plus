# XML 原生只读检查

本工具直接使用正式 XML 子进程、流式授权读取和固定库桥接，不启动 Tauri 窗口，也不提供购买权限绕过。所有样例写在本次临时目录中，结束删除自己的目录；不打开或改写用户文件。

在 `TauriApp/src-tauri/` 构建一次：

```sh
rtk proxy cargo +1.90.0 build --offline --locked --example xml-validation-check
```

然后运行实际子进程检查：

```sh
rtk proxy python3 ../tools/xml-validation-check/check.py target/debug/examples/xml-validation-check
```

检查四种模式、正文快照编码、DTD 内容模型／参数实体、XSD include／值约束、授权范围与相对路径、网络拒绝、规则诊断、大小限制和实际取消。其结果只证明这些具体样例；目标系统、正式面板和购买权限必须分别验收。

Unix 上工具还会暂停自己刚启动的一个校验子进程，验证正式父程序在十秒截止后结束并等待它退出；不暂停其他程序。该暂停选项仅在本检查工具内，不在正式协议或前端命令中。每个实际子进程编号都在结果后检查已退出。

Windows 的退出核对只读取进程状态，使用微软 [OpenProcess](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-openprocess) 和 [GetExitCodeProcess](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-getexitcodeprocess)，不用 Windows 下可能终止进程的 Python 信号接口。这部分仍须目标系统实际检查。
