# NAS 书库

NAS 书库是一款自托管的私人电子书管理与阅读工具。把 NAS 上的藏书整理成可搜索的书库，在电脑、平板或手机上阅读；Android 客户端也可独立使用，导入或下载的书断网照样能读。

**当前版本：1.2.18 修订版 2 · Android 构建号 43 · 作者：Dong Kuifeng**

[下载 Android APK](https://github.com/smudkey/nas-reader/releases/download/v1.2.18-r2/nas-reader-android-1.2.18.apk) · [查看发行说明与 SHA-256](https://github.com/smudkey/nas-reader/releases/tag/v1.2.18-r2) · [部署和构建](docs/install-and-build.md)

![NAS 书库网页版首页，展示最近阅读、全部图书和真实封面缩略图](docs/screenshots/library.png)

## 主要功能

| 功能 | 可以做什么 |
| --- | --- |
| 书库管理 | 扫描已授权的 NAS 目录，或上传 PDF、EPUB、TXT、Markdown；按文件内容判重，移出书库时保留原文件，可随时恢复。 |
| 分类与书单 | 搜索书名，按作者、出版社和标签浏览；编辑封面与出版信息；创建、排序自定义书单，并记录待读、在读、已读、收藏及心愿。 |
| 原版与文字重排 | PDF 支持原页显示、缩放和裁白边；EPUB 保留原书样式。文字重排支持字号、栏宽、行距、背景和沉浸翻页。PDF 有文字层时直接提取，扫描页可运行 OCR，图表可回看原页。 |
| 记录与回顾 | 划选高亮、写备注和笔记，收藏书签；按图书查看笔记，查看阅读时间、天数与趋势。 |
| 手机离线与同步 | 默认本地模式，可导入手机文件或按本下载 NAS 图书。联网后同步进度与笔记，进度冲突可选择保留位置；同一 PDF 可复用两端已有的识别正文。 |
| 语音朗读 | 支持连续朗读、语速调整和逐句高亮；可用音色取决于设备提供的语音引擎。 |

## 1.2.18 使用指南

- [Android 连接与同步](mobile/README.md#连接)：在家优先使用家庭局域网，外出可通过 Tailscale 专网或 HTTPS 连接。在「我的书库」顶部下拉可刷新书目并同步进度和笔记。
- [多用户与文本检索](docs/reader-accounts.md)：管理员可添加独立读者账号，个人进度、书单、笔记与统计分别保存。
- [目录与导入](docs/import-workflow.md)：从已授权的根目录立即扫描，查看进度、异常和归档，设置定时扫描。
- [智能书单、全文搜索和阅读报告](docs/discovery-and-reports.md)：按规则筛选图书，从搜索结果定位正文。
- [阅读器版式](docs/reader-v2.2.md)：支持自动单双栏和按书设置。网页在线阅读不提供原件下载；需要离线阅读时，请使用 [Android 客户端](mobile/README.md)。

## 界面预览

图书书库的主图、封面网格。

![全部图书的封面网格，展示真实图书缩略图以及搜索和分类入口](docs/screenshots/library-grid.png)

如下是阅读器和手机端截图。

![网页版阅读器，展示分页正文、暖纸背景和排版设置](docs/screenshots/reading.png)

<img src="docs/screenshots/android-library.png" alt="Android 客户端书库首页，展示最近阅读、NAS 图书封面和底部导航" width="330">

## 开始使用

**Android**：下载 APK 后安装。打开应用即可导入本地图书；如需连接书库，在「设置 → NAS 连接与同步」填写 NAS 书库地址和密码，登录后会回到手机版书库。使用下载图标可逐本保存供离线阅读。最低安装系统为 Android 6.0，建议更新 Android System WebView。同签名旧版本可直接覆盖升级。

**iOS**：仓库仅提供 iOS 工程。由于没有 macOS 环境，无法构建 Apple 客户端。

### NAS / 网页部署

1. **准备 Docker。** 在飞牛应用中心安装并启动 Docker；其他 NAS 或 Linux 主机需要 Docker Engine 和 Compose 插件。登录 NAS 终端后，运行 `docker version` 和 `docker compose version`，确认当前账号可以调用 Docker。
2. **下载源码并创建配置。** 在 NAS 上选择存放项目的目录，执行：

   ```sh
   git clone --branch v1.2.18-r2 https://github.com/smudkey/nas-reader.git
   cd nas-reader
   cp .env.example .env
   ```

3. **填写 NAS 路径和权限。** 编辑 `.env`：将 `READER_LIBRARY` 换成原始藏书目录的绝对路径，将 `READER_DATA` 换成单独的应用数据目录。两个目录先在 NAS 上创建或确认存在。用 `id -u` 和 `id -g` 查询提供目录权限的普通 NAS 账号的数字 ID，填入 `READER_UID` 和 `READER_GID`。该账号需要能读取藏书、进入其子目录，并写入应用数据目录。默认端口为 `8765`，如有冲突可修改 `READER_PORT`。
4. **构建并启动服务。** 首次构建需要 NAS 能下载基础镜像和依赖。先构建网页服务使用的镜像，后台扫描与识别服务会复用它。

   ```sh
   docker compose config --quiet
   docker compose build app
   docker compose up -d --no-build --pull never
   docker compose ps
   ```

5. **完成首次设置。** 在同一局域网的浏览器打开 `http://<NAS 地址>:8765`，替换为实际地址和端口。用下方命令读取首次设置码，在页面填入设置码并创建至少 12 个字符的管理员密码。已经初始化过的书库可直接登录。

   ```sh
   docker compose exec -T app cat /data/setup-token.txt
   ```

6. **扫描文档并开始阅读。** 登录后进入「设置 → 目录与导入 → 添加目录」，添加容器内的 `/library` 或其中的子目录，点「添加并扫描」。在「导入与维护 → 任务队列」查看进度，完成后在「我的书库」打开图书。Compose 以只读方式挂载原始文档；上传的书籍、笔记和阅读记录写入 `READER_DATA`。

**飞牛应用中心安装**：在飞牛应用商店搜索「NAS 书库」（`dk-nas-reader`），安装后点击桌面图标打开。自行构建安装包的步骤见[部署与构建指南](docs/install-and-build.md)。GitHub 发行页提供 Android APK 下载。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `backend/` | FastAPI 服务、SQLite 数据、目录扫描、OCR、同步及测试 |
| `frontend/` | React 网页书库、阅读器及测试 |
| `mobile/` | Capacitor 移动端、Android / iOS 工程和离线阅读 |
| `packaging/fnos/` | 飞牛应用清单、桌面入口、安装向导及生命周期脚本 |
| `tools/` | 打包、源码导出与版本检查 |

应用原创代码采用 [MIT 许可](LICENSE)。第三方组件沿用各自的许可，见[第三方组件说明](THIRD_PARTY_NOTICES.md)。

## 自愿赞助

本项目开源免费，所有代码可自由使用。

赞助完全自愿，仅用来鼓励作者持续维护项目。

赞助后不提供任何承诺、咨询、定制或 bug 修复保证。

> 请理性打赏，量力而行。

<a href="docs/sponsor/wechat.png"><img src="docs/sponsor/wechat.png" width="200" alt="微信支付赞助二维码"></a>
<a href="docs/sponsor/alipay.png"><img src="docs/sponsor/alipay.png" width="200" alt="支付宝赞助二维码"></a>
