#!/bin/bash
# Only fnOS control scripts run as root. The web/worker UID is the package user.
set -eu
READER_IMAGE=__NAS_READER_RUNTIME_IMAGE__
READER_PROJECT=dk-nas-reader
READER_WEB="${READER_PROJECT}-web"
READER_WORKER="${READER_PROJECT}-worker"
reader_fail() {
  printf '%s\n' "$*" >&2
  if [ -n "${TRIM_TEMP_LOGFILE:-}" ]; then printf '%s\n' "$*" > "$TRIM_TEMP_LOGFILE"; fi
  exit 1
}
reader_docker() {
  command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 || reader_fail '请先在飞牛应用中心安装并启动 Docker，再重试 NAS 书库。'
  docker compose version >/dev/null 2>&1 || reader_fail 'Docker Compose 不可用，请更新或修复飞牛 Docker 应用。'
}
reader_env() {
  : "${TRIM_APPDEST:?}" "${TRIM_PKGVAR:?}"
  export TRIM_UID="${TRIM_UID:-$(id -u "${TRIM_USERNAME:-$READER_PROJECT}")}"
  export TRIM_GID="${TRIM_GID:-$(id -g "${TRIM_USERNAME:-$READER_PROJECT}")}"
  [[ "$TRIM_UID" =~ ^[0-9]+$ && "$TRIM_GID" =~ ^[0-9]+$ ]] && [ "$TRIM_UID" -gt 0 ] || reader_fail '未取得飞牛专用应用用户，已停止以避免容器使用 root。'
  local shared="${TRIM_DATA_SHARE_PATHS:-}"
  shared="${shared%%:*}"
  export READER_LIBRARY_ROOT_1="${wizard_library_root:-$shared}"
  export READER_LIBRARY_ROOT_2="${wizard_library_root2:-$READER_LIBRARY_ROOT_1}"
  [ -n "$READER_LIBRARY_ROOT_1" ] || reader_fail '文档共享目录尚未就绪，请检查飞牛共享目录资源。'
  if [ "${1:-}" = check ]; then
    [ -d "$READER_LIBRARY_ROOT_1" ] && [ -d "$READER_LIBRARY_ROOT_2" ] || reader_fail '文档根目录不存在，请检查安装配置；留空可使用应用共享目录。'
  fi
}
reader_data() {
  umask 077
  # TRIM_PKGVAR itself is a framework-controlled path; never traverse an
  # app-writable child as root. Log parents stay outside the container bind.
  mkdir -p "$TRIM_PKGVAR"
  chown "$TRIM_UID:$TRIM_GID" "$TRIM_PKGVAR/"
  local logroot="${READER_SYSTEM_LOG_DIR:-/var/log/$READER_PROJECT}"
  case "$logroot" in "$TRIM_PKGVAR"|"$TRIM_PKGVAR"/*) reader_fail '控制日志目录不能放在应用可写的数据目录内。';; esac
  [ ! -L "$logroot" ] || reader_fail '控制日志目录不能是符号链接。'
  install -d -m 700 -o 0 -g 0 "$logroot"
  READER_LOG="$logroot/lifecycle.log"
  [ ! -L "$READER_LOG" ] || reader_fail '控制日志文件不能是符号链接。'
  touch "$READER_LOG"; chmod 600 "$READER_LOG"
}
reader_owned() {
  local name project
  for name in "$READER_WEB" "$READER_WORKER"; do
    project="$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$name" 2>/dev/null || true)"
    [ -z "$project" ] || [ "$project" = "$READER_PROJECT" ] || reader_fail "容器名称 $name 已被其他项目占用，未修改该容器。"
  done
}
reader_image_matches() {
  local identities="$TRIM_APPDEST/docker/image.ids" current
  [ -s "$identities" ] || reader_fail '安装包缺少镜像身份清单，请重新下载安装包。'
  if grep -qvE '^sha256:[0-9a-f]{64}$' "$identities"; then reader_fail '安装包镜像身份清单无效，请重新下载安装包。'; fi
  current="$(docker image inspect --format '{{.Id}}' "$READER_IMAGE" 2>> "$READER_LOG" || true)"
  printf 'Docker runtime ID: %s\n' "${current:-not found}" >> "$READER_LOG"
  [[ "$current" =~ ^sha256:[0-9a-f]{64}$ ]] && grep -Fxq -- "$current" "$identities"
}
reader_load_image() {
  local folder="$TRIM_APPDEST/docker"
  [ -f "$folder/image.tar.gz" ] && [ -f "$folder/image.sha256" ] && [ -s "$folder/image.ids" ] || reader_fail '安装包缺少离线运行镜像或身份清单，请重新下载安装包。'
  if ! (cd "$folder" && sha256sum -c image.sha256) >> "$READER_LOG" 2>&1; then
    reader_fail "离线镜像校验失败，请重新下载安装包。日志：$READER_LOG"
  fi
  printf '%s\n' 'Accepted config/manifest IDs:' >> "$READER_LOG"
  cat "$folder/image.ids" >> "$READER_LOG"
  if ! reader_image_matches; then
    printf '%s\n' 'Importing bundled runtime image' >> "$READER_LOG"
    docker load --input "$folder/image.tar.gz" >> "$READER_LOG" 2>&1 || reader_fail "导入运行镜像失败，请检查 Docker 和剩余空间。日志：$READER_LOG"
  fi
  reader_image_matches || reader_fail "运行镜像身份校验失败，实际 ID 已记录。日志：$READER_LOG"
}
reader_compose() { docker compose -p "$READER_PROJECT" -f "$TRIM_APPDEST/docker/docker-compose.yaml" "$@"; }
reader_install() {
  reader_docker; reader_env check; reader_data; reader_load_image
  if [ ! -f "$TRIM_PKGVAR/reader.sqlite3" ]; then
    local password="${wizard_admin_password:-}"
    [ "${#password}" -ge 12 ] || reader_fail '首次安装需要至少12个字符的管理员密码。'
    # Write inside a nonroot, network-disabled container. Root never opens a
    # pathname beneath the app-writable data directory, even during bootstrap.
    printf '%s' "$password" | docker run --rm --interactive --pull never --network none \
      --user "$TRIM_UID:$TRIM_GID" --read-only --cap-drop ALL --security-opt no-new-privileges \
      --volume "$TRIM_PKGVAR:/data:rw" --entrypoint python "$READER_IMAGE" -c '
import os,sys,tempfile
fd,path=tempfile.mkstemp(prefix=".bootstrap.",dir="/data")
try:
 with os.fdopen(fd,"wb") as stream:stream.write(sys.stdin.buffer.read())
 os.replace(path,"/data/bootstrap-password")
finally:
 if os.path.exists(path):os.unlink(path)
' >> "$READER_LOG" 2>&1 || reader_fail "初始化管理员密码失败。日志：$READER_LOG"
  fi
}
reader_start() {
  reader_docker; reader_env check; reader_data; reader_owned
  if ! reader_image_matches; then reader_load_image; fi
  printf '%s\n' 'Starting NAS Reader' >> "$READER_LOG"
  reader_compose up -d --no-build --pull never >> "$READER_LOG" 2>&1 || reader_fail "书库服务启动失败。日志：$READER_LOG"
}
reader_stop() {
  reader_docker; reader_env; reader_data; reader_owned
  reader_compose stop >> "$READER_LOG" 2>&1 || reader_fail "停止书库服务失败。日志：$READER_LOG"
}
reader_status() {
  local name
  for name in "$READER_WEB" "$READER_WORKER"; do
    [ "$(docker inspect --format '{{.State.Running}}' "$name" 2>/dev/null || true)" = true ] || return 3
  done
  [ "$(docker inspect --format '{{.State.Health.Status}}' "$READER_WEB" 2>/dev/null || true)" = healthy ] || return 3
}
reader_remove() {
  reader_docker; reader_env; reader_data; reader_owned
  reader_compose down >> "$READER_LOG" 2>&1 || reader_fail "清理书库容器失败。日志：$READER_LOG"
  # Never remove bind directories, original books, images or data volumes here.
}
