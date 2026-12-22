"""Per-reader interface preferences. A revision prevents stale devices overwriting changes."""
import json
import secrets
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .discovery import check_library

Module = Literal['resume','stats','topics','pinned','picks','daily','notes','list']
Group = Literal['reading','topics','shelves']
Label = Annotated[str, Field(min_length=1,max_length=120)]
Count = Literal[4,6,8,10]
KEY = 'interface:v1'


class Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class Sections(Strict):
    order: list[Module] = Field(min_length=8,max_length=8)
    hidden: list[Module] = Field(max_length=8)
    limit: Count


class Layout(Strict):
    mode: Literal['classic','advanced']
    landing: Literal['home','all','last']
    density: Literal['compact','standard','relaxed']
    view: Literal['grid','list']
    layout: Sections
    groups: list[Group] = Field(min_length=3,max_length=3)
    hiddenGroups: list[Group] = Field(max_length=3)
    navItems: list[Literal['notes','stats','to_read','reading','finished','favorite','wishlist','removed','import']] = Field(max_length=9)
    links: list[Literal['shelves','notes','stats','reading','favorite','wishlist']] = Field(min_length=3,max_length=3)
    shortcuts: list[Literal['add','refresh','layout','view','filter','fulltext','sort']] = Field(max_length=7)
    tools: list[Literal['toc','bookmark','listen','search','notes','focus']] = Field(max_length=6)
    metrics: list[Literal['today','streak','month','year']] = Field(max_length=4)
    detailActions: list[Literal['favorite','shelf','edit','share','status','download']] = Field(max_length=6)
    card: Literal['favorite','shelf','none']
    download: bool
    recent: Literal[1,2,3,4]
    style: Literal['hero','cards']
    picks: Literal['both','recommend','latest']
    latest: Count
    notes: Literal[1,2,3]
    topics: list[Label] = Field(max_length=12)
    pinned: list[Label] = Field(max_length=12)


class Update(Strict):
    library: str | None = None
    revision: int = Field(default=0,ge=0,le=2**53-1)
    profile: Layout | None = None


def add_layout(router,store):
    @router.post('/layout')
    def sync_layout(body: Update):
        with store.db() as db:
            db.execute('BEGIN IMMEDIATE' if body.profile else 'BEGIN')
            check_library(db,body.library)
            row=db.execute('SELECT value FROM preferences WHERE key=?',(KEY,)).fetchone()
            current={'revision':0,'profile':None}
            if row:
                try:
                    current=Update.model_validate_json(row[0]).model_dump(exclude={'library'})
                except (ValueError,TypeError):
                    pass
            if not body.profile:
                return current
            if current['revision']!=body.revision:
                return dict(current,conflict=True)
            data=body.profile.model_dump()
            for group in [data,data['layout']]:
                if any(isinstance(v,list) and len(v)!=len(set(v)) for v in group.values()):
                    raise HTTPException(422,'布局中存在重复项目')
            if not {'resume','picks','list'}.difference(data['layout']['hidden']):
                raise HTTPException(422,'请至少保留一个图书入口')
            saved=dict(revision=secrets.randbits(50)+1,profile=data)
            db.execute('INSERT OR REPLACE INTO preferences VALUES (?,?)',(KEY,json.dumps(saved)))
            return saved
