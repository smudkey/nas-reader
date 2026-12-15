# 部署和构建

普通用户登录、读者管理、数据备份范围和 TXT / Markdown 搜索请参阅[多用户书库与文本检索](reader-accounts.md)。

## 通过 Docker Compose 部署

### 1. 准备 NAS 和源码

飞牛 fnOS 用户先在「应用中心」安装并启动 Docker。其他 NAS 或 Linux 主机需要 Docker Engine 和 Compose 插件。在 NAS 终端（或用 SSH 登录）确认能够使用 Docker。首次构建需要访问容器镜像和依赖仓库；运行时无需为本地 OCR 另配云服务。

```sh
docker version
docker compose version
git clone --branch v1.2.18-r2 https://github.com/smudkey/nas-reader.git
cd nas-reader
cp .env.example .env
```

也可以下载 [1.2.18 修订版 2 的 Source code 压缩包](https://github.com/smudkey/nas-reader/releases/tag/v1.2.18-r2)，在 NAS 解压后进入有 `compose.yaml` 的项目根目录，再复制配置文件。

### 2. 创建目录并配置 .env

准备一个已有的藏书目录和一个独立的可写数据目录，使用两个不同的绝对路径。以下路径是示例，按你的 NAS 存储方式替换。

```dotenv
READER_PORT=8765
READER_UID=1000
READER_GID=1000
READER_DATA=/srv/nas-reader/data
READER_LIBRARY=/srv/books
COOKIE_SECURE=0
```

| 配置 | 如何填写 |
| --- | --- |
| `READER_PORT` | 浏览器使用的 NAS 端口；`8765` 已被占用时，可换成其他空闲端口。 |
| `READER_UID`、`READER_GID` | 运行书库的普通 NAS 账号的数字用户 ID 和组 ID。用该账号执行 `id -u`、`id -g` 查询，示例的 `1000` 不适用于所有设备。 |
| `READER_DATA` | 宿主机的数据目录，挂载为 `/data`。数据库、笔记、进度、封面、上传的原件和识别结果保存在这里。运行账号需要读写权限。 |
| `READER_LIBRARY` | 宿主机的藏书目录，挂载为只读的 `/library`。运行账号需要能读取书籍，并进入目录和子目录。 |
| `COOKIE_SECURE` | 可信局域网内使用 HTTP 时为 `0`；通过 HTTPS 入口访问时设为 `1`。 |

通过 NAS 的目录权限设置为运行账号分配最小权限。应用数据目录只给需要维护书库的账号访问。第一次启动前确认 `.env` 中的两个目录确实位于预期的存储卷。

### 3. 构建并启动

```sh
docker compose config --quiet
docker compose build app
docker compose up -d --no-build --pull never
docker compose ps
```

`app` 提供网页和 API，`worker` 处理扫描、结构整理与文字识别。两者复用本地构建的镜像；分别执行构建和启动可以确保后台服务从本机获取镜像。首次启动时，`worker` 会等 `app` 的健康检查通过。若服务没有就绪，运行：

```sh
docker compose logs --tail=80 app worker
```

### 4. 首次登录并扫描目录

1. 从同一局域网打开 NAS 的书库地址。以 `192.168.1.20` 为例，浏览器打开 `http://192.168.1.20:8765`；也可运行 `curl http://192.168.1.20:8765/api/health` 检查服务。请使用 NAS 的实际地址和 `READER_PORT`。
2. 首次使用时，在 NAS 终端执行 `docker compose exec -T app cat /data/setup-token.txt`，或在配置的 `READER_DATA` 目录读取 `setup-token.txt`。将设置码填入网页，再设置至少 12 个字符的管理员密码。设置码只需用来创建管理员；不要把它发给其他人。
3. 登录后打开「设置 → 目录与导入 → 添加目录」，添加 `/library` 或其子目录，例如 `/library/理财`。这是**容器内**的藏书路径，浏览时应使用它。根据需要勾选包含子目录，再点「添加并扫描」。
4. 到「书籍导入」查看扫描和结构整理进度。扫描支持 PDF、EPUB、TXT、Markdown；也可以在网页上传书籍。从应用中移出图书不会删除原文件。
5. 如果需要 Android 同步，在 Android 客户端的「设置 → NAS 连接与同步」填写 NAS 书库的完整地址和端口。在家选择「家庭局域网」，外出可切换至「Tailscale 专网」或 HTTPS。具体设置见[手机客户端说明](../mobile/README.md#连接)。

### 5. 维护与排查

- **打不开网页**：检查 `docker compose ps` 和 `docker compose logs --tail=80 app`，确认端口未被占用、NAS 防火墙允许所在局域网访问。修改端口后重新运行启动命令。
- **扫描不到书籍**：确认 `READER_LIBRARY` 对应正确的 NAS 目录，应用里填的是 `/library` 或子目录。运行 `docker compose exec -T app ls -la /library` 核对容器能读到文件；若报权限错误，检查 UID、GID 和 NAS 的目录访问权限。
- **设置码不正确**：从这次部署的 `READER_DATA` 读取设置码，避免用到另一套实例的文件。若页面显示登录而非首次设置，使用已有管理员密码。
- **备份和升级**：备份 `READER_DATA`、`.env` 和原始藏书目录；为保证 SQLite 和文件一致，复制数据前可用 `docker compose stop` 暂停，完成后执行 `docker compose up -d --no-build --pull never`。升级前查看目标版本的发行说明、备份数据，切换到相应源码版本后重新构建、启动，继续使用原有数据目录。
- **通过反向代理访问**：为域名配置可信 HTTPS，将请求转发到 NAS 的书库端口，并传递浏览器访问时的原始 `Host`。在 `.env` 设 `COOKIE_SECURE=1` 后执行 `docker compose up -d --no-build --pull never` 应用配置。此后用 HTTPS 入口登录。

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

飞牛安装包优先复用系统现有的 `trim-default`，找不到时使用 Docker 内置 `bridge`。应用通过宿主机端口提供网页访问，Web 与后台任务通过挂载的应用数据目录和 SQLite 交接任务，无需独立网段、固定容器 IP 或服务名解析。应用不创建或删除 Docker 网络。启动日志会记录所使用的现有网络。

飞牛注册包名为 `dk-nas-reader`，应用名称为「NAS 书库」。构建飞牛安装包请使用当前主分支中包含 `appname=dk-nas-reader` 的源码。

### 1. 构建离线安装包

在 Linux x86_64 的开发机安装 Docker、Node.js 22.12 或更新版本、npm、Python 3.12 或更新版本，以及[飞牛官方打包工具 fnpack](https://developer.fnnas.com/)。获取对应版本的源码后，从仓库根目录执行：

```sh
python3 tools/check_release_version.py
npm --prefix frontend ci
npm --prefix frontend run build

version=1.2.18
image="dk-nas-reader-local:$version"
archive="dist/dk-nas-reader-runtime-$version-amd64.tar.gz"
mkdir -p dist
docker build --platform linux/amd64 --provenance=false --sbom=false -t "$image" .
docker image save --output "${archive%.gz}" "$image"
gzip -c "${archive%.gz}" > "$archive"

python3 - "$image" "$archive" <<'PY'
import hashlib
import json
import subprocess
import sys
from pathlib import Path

image, archive_path = sys.argv[1:]
archive = Path(archive_path)
info = json.loads(subprocess.check_output(
    ["docker", "image", "inspect", image], text=True
))[0]
with archive.open("rb") as stream:
    digest = hashlib.file_digest(stream, "sha256").hexdigest()
metadata = {
    "os": info["Os"],
    "architecture": info["Architecture"],
    "image": image,
    "image_id": info["Id"],
    "sha256": digest,
}
Path(str(archive) + ".json").write_text(json.dumps(metadata, indent=2) + "\n")
PY

python3 tools/build_fpk.py --fnpack fnpack \
  --frontend-dist frontend/dist --image-archive "$archive" --output-dir dist
```

正式包默认签名。可以使用已配置到 `fnpack` 的证书，或在最后一条命令追加 `--key /安全目录/developer.key --cert /安全目录/developer.crt`。证书和私钥放在仓库外。只在本机验证时可追加 `--development` 构建未签名候选包；飞牛系统可能显示第三方来源提示。GitHub 发行页和飞牛应用中心审核是两条独立流程。

### 2. 在飞牛应用中心安装

1. 在应用中心选择「手动安装」，选取生成的 `dk-nas-reader-<版本>-fnos-offline.fpk`。
2. 安装向导填写访问端口（默认 `8765`）和至少 12 个字符的管理员密码。可填写最多两个 NAS 文档根目录的绝对路径；留空时使用应用自动创建的 `dk-nas-reader/documents` 共享目录。
3. 如果要扫描现有藏书，给 `dk-nas-reader` 应用用户授予所选目录的读取和遍历权限。若安装时未授权，先完成安装，再在飞牛应用配置中授权并填写文档根目录。
4. 从飞牛桌面打开「NAS 书库」，用安装时设置的密码登录。通过 `.fpk` 安装不需要手工读取首次设置码。进入「设置 → 目录与导入 → 添加目录」，选择已授权的目录或子目录，再点「添加并扫描」。
5. 安装或启动失败时，在飞牛应用中心查看错误，确认 Docker 已启动、端口空闲、目录已授权。NAS 管理员可查看 `/var/log/dk-nas-reader/lifecycle.log` 获取安装和启动详情。

## Android 与 iOS

按[手机客户端说明](../mobile/README.md)构建。运行 `npm ci` 和移动端构建时保留仓库的 `frontend/`，移动端构建会读取其中的阅读器资源和许可证。Android 需 JDK 21、Android SDK Platform 35 和 Build Tools；覆盖升级要求应用 ID 与签名均相同。iOS 需 Xcode、CocoaPods 和 Apple 开发签名。
