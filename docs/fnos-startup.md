# 飞牛启动失败：数据库无法打开

自 1.2.16 起，启用应用时会自动修复飞牛应用数据目录内现有 SQLite 数据库及其日志文件的所有者和必要权限。正常升级不需要卸载，也不会改写原书或删除记录。如果文件是符号链接、硬链接或来自嵌套挂载，应用会拒绝自动处理并提示原因。

应用中心提示启动失败，生命周期日志出现 `dk-nas-reader-web is unhealthy` 时，查看 Web 容器的最后日志：

```bash
sudo docker logs --tail 60 dk-nas-reader-web
```

若日志有 `sqlite3.OperationalError: unable to open database file`，核对容器的应用用户和数据挂载，然后查看数据库文件的所有者与权限：

```bash
sudo docker inspect --format '{{.Config.User}} {{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}} rw={{.RW}}{{end}}{{end}}' dk-nas-reader-web
```

如果挂载可写，且数据库属于另一个用户、当前应用用户无法读写，先停止 Web 和后台任务。随后由 NAS 管理员把**确认为应用数据库的普通文件** `reader.sqlite3` 的所有者改为上面显示的 UID:GID；如存在 WAL 或 SHM 文件，也应分别检查其所有者和权限。使用实际显示的挂载路径与 UID:GID，避免递归修改权限、删除 WAL 或重建书库。重新从应用中心启用，并核对书籍、封面和阅读记录。

卸载 1.2.16 时，向导默认保留应用数据。只有选择「删除应用及用户数据」才清理书库数据库、配置、笔记、封面、阅读记录、书单及应用内上传的文件。授权的 NAS 原书目录和默认共享文档目录不在应用清理范围内。要从空库重来，请先备份重要数据和上传原件，升级到 1.2.16 后使用这个卸载选项。重装并授权原书目录后，在「设置 → 文档目录」添加并扫描。
