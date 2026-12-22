# 消息中心 · 公告发布说明

## 给书库管理员

点击顶部铃铛 → 公告管理 → 新建公告。编辑标题、正文，可附一张不超过 64 KB 的 PNG、JPEG 或 WebP 图片。正文支持 Markdown 子集：以 ## 开头的标题、**加粗**、短横线列表和 > 引用。HTML 按普通文字显示。

- 发布前可预览。未指定账户时向本书库全部账户发送，选择后只向指定账户发送。编辑并重新发布会产生新的未读版本；撤回后，读者下次同步时从列表移除。
- 可置顶、设为普通／重要／紧急，设置发布时间、下线时间、接收平台及版本范围。时间按发布设备的本地时间输入，服务器按绝对时间判断。版本使用 1.3.1 这样的产品版本；最低和最高均含边界。
- Windows / macOS 的本地书库与服务器书库互相独立。桌面管理员发布给这台电脑上的书库账户；网页管理员发布给相应服务器上的账户。手机连接支持此功能的书库并切至书库模式后接收。管理功能在桌面和网页提供。
- 书库列表返回最新的 60 条可见公告，优先保留置顶项；管理列表最多显示最近 100 条。公告和个人回执保存于书库数据库，完整书库备份保留，旧的 JSON 备份不包含这两张表。

## 给读者

铃铛角标显示未读数。「全部」「官方公告」「书库公告」可分类浏览，点击查看即标记已读。「全部已读」作用于所有当前可见的消息。阅读中不会显示公告弹窗。回到书库后，每次应用页面启动最多自动展示一条尚未读过的重要或紧急消息，优先紧急。可单独关闭本条提醒。

应用打开且可见时后台刷新。官方源自动检查间隔 30 分钟，书库公告约每分钟检查；也可点击消息中心右上角刷新。网络不可用时保留最近一次有效官方公告和最多 40 条当前账户的书库公告文字。离线状态无法得知新的撤回操作，联网后以最新结果为准。不是操作系统后台推送，应用关闭时不弹窗。

## 给官方公告维护者

客户端只读取固定地址：https://raw.githubusercontent.com/smudkey/nas-reader/main/frontend/src/announcements.json

发布文件位于仓库的 `frontend/src/announcements.json`。首次启用时，将所附 JSON 文件按上述路径提交至 smudkey/nas-reader 的 main 分支。之后只修改这个文件即可更新公告，无须重新构建已经支持消息中心的客户端。官方源只能放公开内容，不含读者名单、私有文件地址、登录资料或密钥。

下面为格式示例。时间字段均为 Unix 毫秒，示例的发布时间为 2026 年 12 月 20 日北京时间 08:00。发布新内容时请更换 ID、时间和正文。

```json
{
  "schema": 1,
  "items": [
    {
      "id": "feature-20261220",
      "revision": 1,
      "title": "新版阅读首页",
      "body": "## 快速续读\n最近阅读右侧可直接打开同时在读的图书。",
      "priority": "normal",
      "pinned": false,
      "platforms": ["windows", "macos"],
      "minimum": "1.3.1",
      "published": 1797724800000
    }
  ]
}
```

- `priority` 为 normal、important、urgent。容量上限为 80 条、整个文件 768000 字节以内。每条标题不超过 80 字符，正文不超过 8000 字符。可选 image 为内嵌 PNG/JPEG/WebP 的 Base64 data URL，不支持外链图片。
- `platforms` 可填 windows、macos、web、android、ios。缺省或空数组表示全部；minimum、maximum 是可选版本限制；可用 start、end 指定生效和下线时间。
- 同一公告更新时保持 id，递增 revision；撤下时移除对应对象。全部撤回仍需保留文件，内容为 `{"schema":1,"items":[]}`。直接删除文件或返回错误会让客户端保留上次缓存。
- 在发布前用 Node.js 24 从项目根目录执行以下校验。正式发布后，请用客户端的刷新按钮验证。公共文件变更可能有 CDN 缓存延迟。

```bash
node --experimental-strip-types --input-type=module -e "import {parseFeed} from './frontend/src/messages.ts'; import fs from 'node:fs'; console.log(parseFeed(JSON.parse(fs.readFileSync('frontend/src/announcements.json','utf8'))).length)"
```
