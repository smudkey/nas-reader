# NAS 书库

在 NAS 上搭建家人共享的书库，用浏览器阅读，在 Android 手机或平板上下载后离线续读。只想管理电脑里的电子书？**书香纳馆（Shuxiang）** 是独立的 Windows 和 macOS 本地版，无需 NAS。Android 也可以独立使用。

**1.3.3** · [下载安装](#下载与安装) · [更新说明与校验文件](https://github.com/smudkey/nas-reader/releases/tag/v1.3.3) · [部署书库](#开始使用) · 作者：Dong Kuifeng

## 下载与安装

| 平台 | 1.3.3 下载 | 使用方式 |
| --- | --- | --- |
| Windows 10 / 11 x64 | [书香纳馆 · EXE 安装程序](https://github.com/smudkey/nas-reader/releases/download/v1.3.3/Shuxiang-1.3.3-Windows-x64-Setup.exe) | 独立本机书库，可选安装位置 |
| macOS 13+ · Apple 芯片 | [书香纳馆 · ARM64 ZIP](https://github.com/smudkey/nas-reader/releases/download/v1.3.3/Shuxiang-1.3.3-darwin-arm64.zip) | M 系列 Mac，本地使用 |
| macOS 13+ · Intel | [书香纳馆 · x64 ZIP](https://github.com/smudkey/nas-reader/releases/download/v1.3.3/Shuxiang-1.3.3-darwin-x64.zip) | Intel Mac，本地使用 |
| Android | [NAS 书库 · APK](https://github.com/smudkey/nas-reader/releases/download/v1.3.3/nas-reader-android-1.3.3.apk) | 本地阅读或连接 NAS |
| 飞牛及其他 NAS | [安装与部署](#开始使用) | 飞牛应用商店或 Docker Compose |

Windows 安装包未签名。两个 macOS 包仅使用临时签名，未经 Apple 公证，尚未在 Mac 实机验证。可下载 [SHA-256 校验文件](https://github.com/smudkey/nas-reader/releases/download/v1.3.3/SHA256SUMS-1.3.3.txt) 核对四个客户端文件。

![NAS 书库网页版首页，展示最近阅读、全部图书和真实封面缩略图](docs/screenshots/library.png)

## 主要功能

- **整理藏书**：上传或扫描导入 PDF、EPUB、TXT、Markdown，自动提取封面、识别重复文件。按书名、元数据与正文匹配已有主题，无法确定的放入「待分类」，可手动调整或批量重试。
- **自定义首页**：保留最近阅读与书架同屏的布局，或切换到高级模式，从阅读优先、知识回顾、极简模式、藏书管理中选择预设。
- **舒适阅读**：保留原书版式，也能把 PDF 重排为适合屏幕的单栏或双栏。支持扫描件 OCR、沉浸翻页、排版调整和语音朗读。
- **记录与回顾**：划线高亮、添加批注和书签，按书整理笔记，通过阅读报告回顾时间分布和阅读趋势。
- **多人共用**：共享同一套藏书，每位读者独立保存书单、进度、笔记和统计。通过消息中心查看公告。
- **跨设备续读**：Android 可按本下载，联网后同步进度与笔记。在家可优先连接局域网，外出可通过 Tailscale 或 HTTPS 访问。

**1.3.3 阅读与备份改进**：优化 PDF 文字重排和 EPUB 章节层级，减少句中断行、图题分离和插图跨页。支持按项目导出、恢复书库记录，后台备份时可以继续使用书库。JSON 备份不包含原书、OCR 结果和排版缓存，请另行保存原书。

[导入与维护](docs/import-workflow.md) · [多用户管理](docs/reader-accounts.md) · [书单与阅读报告](docs/discovery-and-reports.md) · [阅读器设置](docs/reader-v2.2.md) · [Android 连接与同步](mobile/README.md#连接)

## 书香纳馆 · 桌面本地版

图书、笔记和进度保存在这台电脑上，不连接或同步 NAS，也不用另装 Docker 或 Python。可以直接打开本机文件夹扫描藏书，扫描不会移动原书。

1. **安装**：Windows 运行安装程序，选择可写的专用目录。Mac 在「关于本机」查看芯片类型，下载对应 ZIP，解压后将「书香纳馆.app」移到「应用程序」。
2. **建立书库**：首次打开设置本机书库密码。点击「添加 → 导入文件」选几本书，或用「添加 → 扫描文件夹」整理整个目录。
3. **管理数据**：Windows 默认使用安装目录下的 `Library`，Mac 默认使用应用旁的 `Shuxiang Library`。如需换盘或位置不可写，从左下角头像进入「设置 → 备份与恢复 → 本机书库数据 → 更改位置」。外部扫描的原书仍在原目录。

![书香纳馆桌面版：主题分类、最近阅读、阅读目标与推荐图书](docs/shuxiang/images/home.png)

[桌面版使用手册](docs/shuxiang/功能使用手册.md) · [安装、迁移、卸载与构建](desktop/README.md) · [阅读首页与主题分类](docs/MVP.md)

## 网页和手机界面预览

![全部图书的封面网格，展示真实图书缩略图以及搜索和分类入口](docs/screenshots/library-grid.png)

![网页版阅读器，展示分页正文、暖纸背景和排版设置](docs/screenshots/reading.png)

<img src="docs/screenshots/android-library.png" alt="Android 客户端书库首页，展示最近阅读、NAS 图书封面和底部导航" width="330">

## 开始使用

**飞牛 NAS**：先安装并启动 Docker，在飞牛应用商店搜索「NAS 书库」（`dk-nas-reader`），安装后点击桌面图标打开。其他 NAS 可按下方 Docker Compose 步骤自行部署。

**Android**：从 [GitHub Releases](https://github.com/smudkey/nas-reader/releases/latest) 下载 APK 安装。打开应用即可导入本地图书；如需连接书库，在「设置 → NAS 连接与同步」填写 NAS 书库地址和密码，登录后会回到手机版书库。使用下载图标可逐本保存供离线阅读。最低安装系统为 Android 6.0，建议更新 Android System WebView。同签名旧版本可直接覆盖升级。

**iOS**：仓库仅提供 iOS 工程，暂无 iPhone 或 iPad 安装包。上方的 macOS 下载仅适用于 Mac 电脑。

### NAS / 网页部署

1. **准备 Docker。** 在飞牛应用中心安装并启动 Docker；其他 NAS 或 Linux 主机需要 Docker Engine 和 Compose 插件。登录 NAS 终端后，运行 `docker version` 和 `docker compose version`，确认当前账号可以调用 Docker。
2. **下载源码并创建配置。** 在 NAS 上选择存放项目的目录，执行：

   ```sh
   git clone --branch v1.3.3 https://github.com/smudkey/nas-reader.git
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
| `desktop/` | 书香纳馆 Windows / macOS 本机服务、桌面窗口与安装程序 |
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
