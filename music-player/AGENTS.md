# 本地音乐

本地音乐，Wails 3（Go 后端 + 原生 JavaScript 前端），支持 macOS、Windows 和 Android。

## 功能

- 选择音乐文件夹，只扫描该文件夹下的 `mp3 / flac / wav / m4a / aac / ogg / opus`（不遍历子文件夹）
- 打开没有音乐文件的文件夹会提示且不加入已打开文件夹；有之前可用的文件夹会自动退回
- 歌名、歌手优先读内嵌标签；标签缺失时按文件名 `-` 两侧的重复规律推断，单段文件名歌手显示“无”
- 播放 / 暂停、上一首 / 下一首；顺序播放、列表循环、单曲循环、列表随机
- 顺序播放最后一首自然播完后回到第一首并暂停；此歌循环次数用完后继续播放下一首
- 进度条拖动定位；桌面端左下角菜单与音量滑块
- 桌面端右下角播放列表按钮，右侧滑出播放列表抽屉
- 歌词：优先内嵌歌词，其次同目录同名 `.lrc`；带时间轴的歌词会逐行高亮
- 歌词时间轴调整在菜单的“歌词调节”里进入，并可写回内嵌歌词或 `.lrc`
- 默认暗色主题，可切换亮色；桌面与移动端响应式布局（手机端按截图排版，显示全部歌词）
- 手机端右上角三点菜单：主题切换、定时关闭（15 / 30 / 60 分钟或自定义 10–120 分钟）、此歌变速、此歌循环、歌词调节
- 桌面端左下角菜单提供与手机端相同的设置；手机端双击歌词可跳到该句并播放
- 桌面端和手机端统一在播放列表顶部用文件夹名按钮切换播放目录；手机端抽屉避开系统状态栏
- 歌手歌单的顶部虚拟目录显示为“{歌手}的歌单”，点开只显示已打开的目录（只显示上级目录 / 当前目录）
- 点击歌手只打开歌曲列表；点击「播放该列表」才切换到歌手临时歌单，当前歌曲放到第一位并保持播放，播完继续下一首
- 深色主题使用纯黑底色，浮层使用中性深灰蓝；界面使用系统字体
- 双语歌词同时间戳或相邻的原文 / 译文两句同时高亮并靠近，组与组之间留间隙
- 历史文件夹（最多 10 个），每个文件夹记住上次播放的曲目与进度，下次打开自动续播
- macOS 文件关联：`mp3 / flac / wav / m4a / aac / ogg / opus` 可在右键「打开方式」中选择「本地音乐」
- 播放状态（当前文件夹、曲目、进度、音量、播放模式）持久化

## 环境要求

- **Go ≥ 1.26**（Wails v3.1.0 的最低要求）
- Node.js ≥ 20 与 npm
- macOS 需要 Xcode Command Line Tools（cgo）

两个容易踩的环境问题：

- `go.mod` 要求 1.26，如果本机 `go` 版本更低且设置了 `GOTOOLCHAIN=local`，会直接报
  `go.mod requires go >= 1.26.0`。用 `~/sdk/go1.26.0/bin/go`（并把 `GOROOT` 指过去），
  或执行 `go env -w GOTOOLCHAIN=auto` 让 Go 自动切换工具链。
- Wails 需要 cgo：如果 `go env` 里 `CGO_ENABLED=0`，构建会报
  `undefined: requires_CGO_ENABLED_1_or_build_tag_purego`。构建时加 `CGO_ENABLED=1`，
  或改用实验性的纯 Go 后端 `-tags purego`。

## 常用命令

```bash
# 开发：Go 改动自动重建，前端由 vite dev server 提供（后端会把静态资源代理过去）
CGO_ENABLED=1 wails3 task dev

# 构建可执行文件 -> bin/music-player
CGO_ENABLED=1 wails3 task build

# 打包 macOS 应用 -> bin/本地音乐.app
CGO_ENABLED=1 wails3 task package

# 无 GUI 的 HTTP 服务模式 -> bin/music-player-server（默认端口 8080）
CGO_ENABLED=1 wails3 task build:server

# 测试
go test .                          # 后端：歌词解析、状态存储、HTTP 处理器
npm test --prefix frontend         # 前端：URL 构造等纯函数
```

只改前端时，可以单独跑 `npm run dev --prefix frontend`（端口 9245）。

## 一键打包

```bash
./scripts/package.sh
```

脚本提供 macOS `.app`、Windows `.exe`、Android arm64 APK 和全部平台四个选项，产物写入 `bin/`。Windows 环境存在 NSIS 时会额外生成安装包。

## 项目结构

```
main.go              应用入口：创建窗口，把自定义 handler 交给 Wails
server.go            HTTP 处理器：/api/* 与 /audio/*，其余交给静态资源或 vite dev server
library.go           扫描文件夹、读取标签与歌词、解析 LRC
state.go             播放状态与历史文件夹的持久化
frontend/index.html  播放器界面
frontend/src/app.js  界面逻辑（播放、歌词、文件夹菜单、状态保存）
frontend/src/api.js  与后端约定的 URL 构造等纯函数（有单测）
frontend/src/style.css
demo.html            界面设计稿（各状态示意，不参与构建）
```

`frontend/dist`、`frontend/bindings`、`bin` 都是构建产物，已在 `.gitignore` 中忽略。

## 前后端接口

所有参数都放在 **base64url 路径段**里，不使用 query string（Android 的资源处理器会丢掉 query）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/bootstrap` | 平台、历史文件夹、当前文件夹、音量、播放模式 |
| GET | `/api/pick-folder` | 打开系统目录选择框，返回 `{"path": "..."}`；不支持时返回空路径 |
| GET | `/api/open/<b64 路径>` | 打开文件夹，返回曲目列表与上次播放位置 |
| GET | `/api/remove-folder/<b64 路径>` | 从历史中移除文件夹 |
| GET | `/api/track/<b64 路径>` | 曲目标签与歌词 |
| GET | `/api/save/<b64 JSON>` | 保存播放状态 |
| GET | `/audio/<b64 路径>` | 音频流，支持 Range |

`/api/track` 与 `/audio` 只接受**历史文件夹内**的音频文件，避免 WebView 任意读取本地文件。

状态文件位置：`~/Library/Application Support/music-player/state.json`（macOS）。

## 已知限制

- Android 版暂不支持选择文件夹（`/api/pick-folder` 返回空路径）
- 专辑封面、把文件夹拖进窗口打开尚未实现（CSS 里预留了样式）
- 进度条与音量条只支持指针拖动，没有键盘与无障碍支持
- 歌词时间轴调整只写回 MP3 内嵌歌词；其它格式会更新同名 `.lrc`
