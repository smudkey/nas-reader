# 第三方组件说明

NAS书库使用以下主要组件。各组件权利归对应作者，完整许可适用各自源代码及分发文件。本说明不替代法律许可复核，也不为应用本身另行指定开源许可证。

| 组件 | 用途 | 上游许可/地址 |
|---|---|---|
| React / React DOM / Scheduler | 界面 | MIT · https://github.com/facebook/react |
| Lucide | 图标 | ISC · https://github.com/lucide-icons/lucide |
| fflate | 压缩读取 | MIT · https://github.com/101arrowz/fflate |
| PDF.js | PDF画布与文字层 | Apache-2.0 · https://github.com/mozilla/pdf.js |
| foliate-js（固定提交78914ae，含本地兼容修补） | EPUB排版 | MIT · https://github.com/johnfactotum/foliate-js |
| Python | 服务运行时 | PSF许可 · https://www.python.org/ |
| FastAPI / Uvicorn | 本地Web服务 | MIT / BSD-3-Clause · https://fastapi.tiangolo.com/ · https://www.uvicorn.org/ |
| pypdf / Beautiful Soup / bleach | 文字与结构解析 | BSD-3-Clause / MIT / Apache-2.0 |
| Pillow | 封面缩略图验证与压缩 | HPND · https://github.com/python-pillow/Pillow/blob/main/LICENSE |
| OCRmyPDF | 本地OCR流程 | MPL-2.0 · https://github.com/ocrmypdf/OCRmyPDF |
| Tesseract | 文字识别 | Apache-2.0 · https://github.com/tesseract-ocr/tesseract |
| Ghostscript | OCR PDF处理依赖 | AGPL-3.0等，以镜像包版权文件为准 · https://www.ghostscript.com/ |
| Noto CJK | 中文字体 | SIL Open Font License · https://github.com/notofonts/noto-cjk |
| Capacitor | Android / iOS 容器 | MIT · https://github.com/ionic-team/capacitor |
| AndroidX | Android 系统兼容组件 | Apache-2.0 · https://github.com/androidx/androidx |
| core-js | 旧版 WebView 兼容 | MIT · https://github.com/zloirock/core-js |
| noble-hashes | 手机端文件指纹 | MIT · https://github.com/paulmillr/noble-hashes |
| Tesseract.js / Tesseract.js-core | 手机端离线 OCR | Apache-2.0 · https://github.com/naptha/tesseract.js · https://github.com/naptha/tesseract.js-core |
| Tesseract 语言数据 | 离线中文、英文识别 | Apache-2.0（上游模型） · https://github.com/tesseract-ocr/tessdata · https://github.com/naptha/tessdata |

前端主要依赖的完整许可位于`frontend/public/licenses/`，随前端构建分发于`/licenses/`；foliate-js原始许可也保留在vendor目录。运行镜像还包含Debian包及间接依赖，版本和版权文件可在镜像中通过`dpkg-query`及`/usr/share/doc/*/copyright`核对，对应源码可从同版本Debian仓库或上游获取。

APK 含有网页依赖的许可、Tesseract.js 及其核心许可和 core-js 许可。该 APK 不含 NAS 镜像中的 OCRmyPDF、Ghostscript 和 Noto CJK。完整依赖版本可在 `mobile/package-lock.json` 和 `mobile/android/` 下的 Gradle 文件核对。

公开分发前需复核二进制组件完整许可与对应源代码分发要求，保留必要版权声明与源码获取信息。随附应用源码归档包含应用代码、构建脚本和公开依赖文件，不包含用户图书、数据库或签名私钥。
