"""Shared library notices; publication and inbox access are separate routes."""
import time
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .accounts import current_reader
from .discovery import check_library
from .storage import uid

Platform = Literal['windows','macos','web','android','ios']
Version = Annotated[str, Field(pattern=r'^([0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}(-r[0-9]{1,6})?)?$')]
Receipt = Annotated[str, Field(pattern=r'^(local:[0-9a-f]{32}|official:[a-zA-Z0-9_.-]{1,64}):[1-9][0-9]{0,8}$')]


def version(value):
    return tuple(int(part) for part in (value if '-r' in value else value+'-r0').replace('-r','.').split('.'))


class Content(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    title: str = Field(min_length=1,max_length=80)
    body: str = Field(min_length=1,max_length=8000)
    image: str = Field(default='',max_length=90000,pattern=r'^(data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*)?$')
    priority: Literal['normal','important','urgent'] = 'normal'
    pinned: bool = False
    start: int = Field(default=0,ge=0,le=4102444800000)
    end: int = Field(default=0,ge=0,le=4102444800000)
    platforms: list[Platform] = Field(default_factory=list,max_length=5)
    recipients: list[str] = Field(default_factory=list,max_length=100)
    minimum: Version = ''
    maximum: Version = ''


class Manage(BaseModel):
    model_config=ConfigDict(extra='forbid')
    action: Literal['list','publish','withdraw']
    id: str = Field(default='',pattern=r'^([a-f0-9]{32})?$')
    revision: int = Field(default=0,ge=0)
    content: Content | None = None


class Inbox(BaseModel):
    model_config=ConfigDict(extra='forbid')
    library: str | None = None
    platform: Platform
    version: Version
    read: list[Receipt] = Field(default_factory=list,max_length=250)


def add_messages(app,store):
    with store.db() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS announcements(
            id TEXT PRIMARY KEY, revision INTEGER NOT NULL, content TEXT NOT NULL,
            published INTEGER NOT NULL, withdrawn INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS announcement_reads(
            owner TEXT NOT NULL, receipt TEXT NOT NULL, seen INTEGER NOT NULL,
            PRIMARY KEY(owner,receipt));
        """)

    @app.post('/api/announcements')
    def manage(cmd: Manage):
        if current_reader.get():
            raise HTTPException(403,'仅管理员可以发布公告。')
        with store.db() as db:
            db.execute('BEGIN' if cmd.action=='list' else 'BEGIN IMMEDIATE')
            if cmd.action=='list':
                rows=db.execute('SELECT * FROM announcements ORDER BY published DESC LIMIT 100')
                return [dict(id=r['id'],revision=r['revision'],published=r['published'],withdrawn=bool(r['withdrawn']),
                             **Content.model_validate_json(r['content']).model_dump()) for r in rows]
            stamp=int(time.time()*1000)
            if cmd.action=='withdraw':
                result=db.execute('UPDATE announcements SET withdrawn=1, revision=revision+1 WHERE id=? AND revision=? AND withdrawn=0',
                                  (cmd.id,cmd.revision))
                if not result.rowcount:
                    raise HTTPException(409,'公告已变更，请刷新后重试。')
                return {'ok':True}
            item=cmd.content
            if not item or (item.end and item.end<=max(stamp,item.start)):
                raise HTTPException(422,'下线时间须晚于现在和发布时间。')
            if item.minimum and item.maximum and version(item.minimum)>version(item.maximum):
                raise HTTPException(422,'最低版本不能高于最高版本。')
            if item.recipients:
                users={r[0] for r in db.execute('SELECT id FROM users')}
                if set(item.recipients)-users:
                    raise HTTPException(422,'指定的读者不存在。')
            key=cmd.id or uid()
            if cmd.id:
                result=db.execute("""UPDATE announcements SET content=?,published=?,revision=revision+1,withdrawn=0
                                     WHERE id=? AND revision=?""",(item.model_dump_json(),stamp,key,cmd.revision))
                if not result.rowcount:
                    raise HTTPException(409,'公告已变更，请刷新后重试。')
            else:
                db.execute('INSERT INTO announcements(id,revision,content,published) VALUES(?,1,?,?)',
                           (key,item.model_dump_json(),stamp))
            return {'id':key}

    @app.post('/api/catalog/messages')
    def inbox(cmd: Inbox):
        reader=current_reader.get()
        owner=reader.name if reader else 'admin'
        if not cmd.version:
            raise HTTPException(422,'缺少客户端版本。')
        stamp=int(time.time()*1000)
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE' if cmd.read else 'BEGIN')
            check_library(db,cmd.library)
            if cmd.read:
                db.executemany('INSERT OR IGNORE INTO announcement_reads VALUES(?,?,?)',
                               [(owner,key,stamp) for key in cmd.read])
                db.execute("""DELETE FROM announcement_reads WHERE owner=? AND rowid IN
                    (SELECT rowid FROM announcement_reads WHERE owner=? ORDER BY seen DESC,rowid DESC LIMIT -1 OFFSET 500)""",
                    (owner,owner))
            read=[r[0] for r in db.execute('SELECT receipt FROM announcement_reads WHERE owner=?',(owner,))]
            items=[]
            for row in db.execute('SELECT * FROM announcements WHERE withdrawn=0 ORDER BY published DESC'):
                item=Content.model_validate_json(row['content'])
                if (item.start>stamp or (item.end and item.end<=stamp)
                    or (item.recipients and owner not in item.recipients)
                    or (item.platforms and cmd.platform not in item.platforms)
                    or (item.minimum and version(cmd.version)<version(item.minimum))
                    or (item.maximum and version(cmd.version)>version(item.maximum))):
                    continue
                items.append(dict(id=row['id'],revision=row['revision'],published=row['published'],
                                  **item.model_dump(exclude={'recipients'})))
            items.sort(key=lambda i:(i['pinned'],i['start'] or i['published']),reverse=True)
            return {'items':items[:60],'read':read}
