# App 盒子

App 盒子是一个原生 macOS 启动器，把常用 App 和后台脚本命令放进同一个图标网格。

## 功能

- 选择 `.app` 后自动读取名称和系统默认图标。
- 添加文件夹后使用文件夹名称和系统图标，双击用 Finder 打开。
- 添加启动脚本命令、退出脚本命令、附加操作和自定义图标。
- 双击或按回车启动，单击只选中。
- 拖动图标可调整顺序，重启后保持。
- 脚本命令在后台执行，不打开 Terminal。
- 右键“退出”可退出目标 App，或执行脚本命令的退出脚本命令。
- 点击菜单栏盒子图标可显示或隐藏盒子；关闭主窗口会退出 App 盒子。
- 脚本命令支持添加多个“其它操作”，保存后会出现在右键菜单中。
- 重新显示盒子或操作脚本命令时，会自动刷新脚本命令的运行状态。
- 执行退出脚本命令后，会在 1 秒、3 秒、5 秒再次检查运行状态。
- 脚本命令可配置一条运行状态检查命令；通过 grep 匹配到非空字符串时显示为运行中。
- 脚本命令失败时发送系统通知，并可在窗口底部查看退出码和错误输出。
- 条目与图标保存在本机，重启应用后继续保留。

## 构建

需要 macOS 14 或更高版本，以及可用的 Swift 6 / Xcode Command Line Tools：

```bash
cd app-box
chmod +x build.sh
./build.sh
open AppBox.app
```

如果系统提示应用无法验证，请右键 `AppBox.app`，选择“打开”。这是未公证本地构建版本的预期行为。

如果本机 Command Line Tools 的 Swift 编译器与 SDK 版本不一致，可指定一套匹配的 Swift 工具链：

```bash
APPBOX_SWIFT=/path/to/swift-toolchain/usr/bin/swift ./build.sh
```

## DMG 安装包

```bash
chmod +x package-dmg.sh
./package-dmg.sh
```

安装包生成在 `dist/AppBox-<版本号>.dmg`，其中包含 App 和 Applications 快捷入口。

## 数据位置

```text
~/Library/Application Support/AppBox/library.json
~/Library/Application Support/AppBox/Icons/
```

## 脚本命令安全

脚本命令会由 `/bin/zsh -lc` 在当前用户权限下执行。只添加你理解并信任的脚本命令；App 盒子不会联网同步脚本命令，也不会内置示例命令。

## 测试

仓库提供不依赖 XCTest 框架的端到端核心测试脚本：

```bash
./test.sh
```

自定义工具链时：

```bash
APPBOX_SWIFTC=/path/to/swift-toolchain/usr/bin/swiftc \
APPBOX_SDK=/Library/Developer/CommandLineTools/SDKs/MacOSX15.2.sdk \
./test.sh
```
