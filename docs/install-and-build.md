# 部署和构建

## 通过 Docker Compose 部署

1. 在 NAS 或 Linux 主机上安装 Docker Engine 和 Compose 插件。
2. 复制 `.env.example` 为 `.env`。填入已存在的藏书目录 `READER_LIBRARY` 和应用数据目录 `READER_DATA`。让配置的 `READER_UID` / `READER_GID` 可以读取藏书、写入数据目录。
3. 运行 `docker compose up -d --build`。浏览器打开 `http://<NAS 地址>:8765`；如果修改了 `READER_PORT`，使用实际端口。从数据目录的 `setup-token.txt` 读取首次设置码，并在页面设置管理员密码。不要分享设置码。
4. 在「设置 → 文档目录」添加需要扫描的目录。Compose 部署将配置的藏书目录以只读方式挂载到容器的 `/library`；应用数据和上传文件独立存入 `/data`。

建议备份应用数据目录和原始藏书。若通过反向代理访问，使用可信 HTTPS，在代理传递原始 Host 并在书库配置 `COOKIE_SECURE=1` 后重建服务。

## 本地开发

需要 Python 3.12、Node.js 22.12 或更新版本，以及 npm。以下是 Linux/macOS shell 示例；Windows 可使用 `.venv\Scripts\python.exe` 运行 Python 命令。

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
DATA_DIR="$PWD/data" RUN_WORKER=1 python -m uvicorn --app-dir backend app.main:app --host 127.0.0.1 --port 8765
```

网页版可直接在本机打开。完整扫描版 OCR 需要系统提供 OCRmyPDF、Tesseract 及所需的语言数据；Dockerfile 已安装中英文组件。

从仓库根目录运行 `python tools/check_release_version.py` 核对各端版本。测试命令：

```sh
(cd frontend && node --experimental-strip-types --test tests/*.test.ts)
npm --prefix mobile test
python -m pip install pytest httpx
PYTHONPATH=backend python -m pytest backend/tests
```

## 飞牛 fnOS

打包目标为 Linux x86_64，应用清单最低系统版本为 fnOS 1.2.1200；项目部署环境为 fnOS 1.2.1202。需先在飞牛应用中心安装并启动 Docker。

仓库包含应用向导、生命周期脚本和构建工具。使用 Linux 环境、[飞牛官方打包工具](https://developer.fnnas.com/)、构建完成的网页产物，以及 Linux amd64 的 `nas-reader-local:1.2.14` 运行镜像。离线镜像归档需有同名的 `.json` 元数据，字段为 `os`、`architecture`、`image`、`image_id`、`sha256`。详见 `python tools/build_fpk.py --help`。正式包需要自己的飞牛开发者证书和匹配私钥；应用中心审核与 GitHub 发行是独立流程。

## Android 与 iOS

按[手机客户端说明](../mobile/README.md)构建。运行 `npm ci` 和移动端构建时保留仓库的 `frontend/`，移动端构建会读取其中的阅读器资源和许可证。Android 需 JDK 21、Android SDK Platform 35 和 Build Tools；覆盖升级要求应用 ID 与签名均相同。iOS 需 Xcode、CocoaPods 和 Apple 开发签名。
