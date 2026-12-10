# NAS 书库

NAS 书库是一款自托管的私人电子书管理与阅读工具。把 NAS 上的藏书整理成可搜索的书库，在电脑、平板或手机上阅读；Android 客户端也可独立使用，导入或下载的书断网照样能读。

**当前版本：1.2.14 · 作者：Dong Kuifeng**

[下载 Android APK](../../releases/latest/download/nas-reader-android-1.2.14.apk) · [查看发行说明与 SHA-256](../../releases/latest) · [部署和构建](docs/install-and-build.md)

![NAS 书库网页版「在读」页面，展示真实图书封面缩略图、书名和阅读状态](docs/screenshots/library.png)

## 主要功能

| 功能 | 可以做什么 |
| --- | --- |
| 书库管理 | 扫描已授权的 NAS 目录，或上传 PDF、EPUB、TXT、Markdown；按文件内容判重，移出书库时保留原文件，可随时恢复。 |
| 分类与书单 | 搜索书名，按作者、出版社和标签浏览；编辑封面与出版信息；创建、排序自定义书单，并记录待读、在读、已读、收藏及心愿。 |
| 原版与文字重排 | PDF 支持原页显示、缩放和裁白边；EPUB 保留原书样式。文字重排支持字号、栏宽、行距、背景和沉浸翻页。PDF 有文字层时直接提取，扫描页可运行 OCR，图表可回看原页。 |
| 记录与回顾 | 划选高亮、写备注和笔记，收藏书签；按图书查看笔记，查看阅读时间、天数与趋势。 |
| 手机离线与同步 | 默认本地模式，可导入手机文件或按本下载 NAS 图书。联网后同步进度与笔记，进度冲突可选择保留位置；同一 PDF 可复用两端已有的识别正文。 |
| 语音朗读 | 支持连续朗读、语速调整和逐句高亮；可用音色取决于设备提供的语音引擎。 |

## 界面预览

主图和下方的封面网格截自实际运行的书库，展示真实图书缩略图。

![全部图书的封面网格，展示真实图书缩略图以及搜索和分类入口](docs/screenshots/library-grid.png)

下方的阅读器和手机端截图使用演示数据。

![网页版阅读器，展示分页正文、暖纸背景和排版设置](docs/screenshots/reading.png)

<img src="docs/screenshots/android-library.png" alt="手机客户端界面预览，展示本机导入的图书列表和底部导航" width="330">

## 开始使用

**Android**：下载 APK 后安装。打开应用即可导入本地图书；如需连接书库，在右下角「设置」填写 NAS 书库地址。最低安装系统为 Android 6.0，建议更新 Android System WebView。同签名旧版本可直接覆盖升级。

**NAS / 网页**：复制 `.env.example` 为 `.env`，填写 NAS 上的文档与数据路径，再运行 `docker compose up -d --build`。打开书库端口（默认 `8765`）完成首次设置。飞牛应用中心安装包可以从仓库中的打包源文件自行构建；本发行仅提供 APK 下载。

**iOS**：仓库提供 iOS 工程。使用 macOS、Xcode 和自己的 Apple 开发团队构建并签名，步骤见[手机客户端说明](mobile/README.md)。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `backend/` | FastAPI 服务、SQLite 数据、目录扫描、OCR、同步及测试 |
| `frontend/` | React 网页书库、阅读器及测试 |
| `mobile/` | Capacitor 移动端、Android / iOS 工程和离线阅读 |
| `packaging/fnos/` | 飞牛应用清单、桌面入口、安装向导及生命周期脚本 |
| `tools/` | 打包、源码导出与版本检查 |

应用原创代码采用 [MIT 许可](LICENSE)。第三方组件沿用各自的许可，见[第三方组件说明](THIRD_PARTY_NOTICES.md)。
