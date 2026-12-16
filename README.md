# NAS 书库

把 NAS 上的电子书整理成一家人都能用的私人书库。用浏览器翻书、做笔记，出门前把想看的书下载到 Android 手机或平板，离线也能读。没有 NAS 时，Android 客户端也可以独立使用。

**1.3.0 修订版 2** · [下载 Android APK](https://github.com/smudkey/nas-reader/releases/download/v1.3.0-r2/nas-reader-android-1.3.0.apk) · [更新说明与校验文件](https://github.com/smudkey/nas-reader/releases/latest) · [安装与部署](#开始使用) · 作者：Dong Kuifeng

![NAS 书库网页版首页，展示最近阅读、全部图书和真实封面缩略图](docs/screenshots/library.png)

## 主要功能

- **整理藏书**：上传或扫描导入 PDF、EPUB、TXT、Markdown，自动提取封面、识别重复文件，支持全文搜索、自定义书单和智能书单。
- **舒适阅读**：保留原书版式，也能把 PDF 重排为适合屏幕的单栏或双栏。支持扫描件 OCR、沉浸翻页、排版调整和语音朗读。
- **记录与回顾**：划线高亮、添加批注和书签，按书整理笔记，通过阅读报告回顾时间分布和阅读趋势。
- **多人共用**：共享同一套藏书，每位读者独立保存书单、进度、笔记和统计。
- **跨设备续读**：Android 可按本下载，联网后同步进度与笔记。在家可优先连接局域网，外出可通过 Tailscale 或 HTTPS 访问。

**1.3.0 更新**：改善 PDF 页码过滤、断行和编号衔接。沉浸阅读时，设置、导航和朗读面板显示在上下工具栏之间，正文保持原位。手机和平板的列表新增封面，在线阅读未下载的书也会记录本机阅读时长和笔记。

[导入与维护](docs/import-workflow.md) · [多用户管理](docs/reader-accounts.md) · [书单与阅读报告](docs/discovery-and-reports.md) · [阅读器设置](docs/reader-v2.2.md) · [Android 连接与同步](mobile/README.md#连接)

## 界面预览

![全部图书的封面网格，展示真实图书缩略图以及搜索和分类入口](docs/screenshots/library-grid.png)

![网页版阅读器，展示分页正文、暖纸背景和排版设置](docs/screenshots/reading.png)

<img src="docs/screenshots/android-library.png" alt="Android 客户端书库首页，展示最近阅读、NAS 图书封面和底部导航" width="330">

## 开始使用

**飞牛 NAS**：先安装并启动 Docker，在飞牛应用商店搜索「NAS 书库」（`dk-nas-reader`），安装后点击桌面图标打开。其他 NAS 可按下方 Docker Compose 步骤自行部署。

**Android**：从 [GitHub Releases](https://github.com/smudkey/nas-reader/releases/latest) 下载 APK 安装。打开应用即可导入本地图书；如需连接书库，在「设置 → NAS 连接与同步」填写 NAS 书库地址和密码，登录后会回到手机版书库。使用下载图标可逐本保存供离线阅读。最低安装系统为 Android 6.0，建议更新 Android System WebView。同签名旧版本可直接覆盖升级。

**iOS**：仓库仅提供 iOS 工程。由于没有 macOS 环境，无法构建 Apple 客户端。

### NAS / 网页部署

1. **准备 Docker。** 在飞牛应用中心安装并启动 Docker；其他 NAS 或 Linux 主机需要 Docker Engine 和 Compose 插件。登录 NAS 终端后，运行 `docker version` 和 `docker compose version`，确认当前账号可以调用 Docker。
2. **下载源码并创建配置。** 在 NAS 上选择存放项目的目录，执行：

   ```sh
   git clone --branch v1.3.0-r2 https://github.com/smudkey/nas-reader.git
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
