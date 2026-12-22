"""Bounded, reader-scoped data for the home page. Never opens a document."""
from collections import defaultdict, deque
from datetime import datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo
import json
from pydantic import BaseModel, Field

from .statistics import summarize
from .topics import ACTIVE, tag_key


class HomeRequest(BaseModel):
    library: str | None = None
    section: Literal['stats','review','recommend','latest','list']
    limit: int = Field(default=10, ge=1, le=10)
    batch: int = Field(default=0, ge=0, le=1000000)
    include_daily: bool = True


def metrics(db, today):
    start = today.isoformat()
    end = (today + timedelta(days=1)).isoformat()
    # Use the same overlap and midnight rules as the full report, without
    # loading word exposures or sorting a year's worth of activity.
    intervals = db.execute("""SELECT book_id,start,end,sequence FROM intervals
        WHERE julianday(end)>=julianday(?) AND julianday(start)<=julianday(?)""",
        (start+'T00:00:00+08:00', end+'T00:00:00+08:00'))
    seconds = summarize(map(dict, intervals), (), start, start)['seconds']
    streak = int(seconds > 0)
    # Activity records are short but can span two dates. Stop at the first gap.
    cursor = today - timedelta(days=1)
    while True:
        lo = cursor - timedelta(days=30)
        rows = db.execute("""SELECT DISTINCT date(start,'+8 hours'), date(end,'-0.001 seconds','+8 hours')
            FROM intervals WHERE julianday(end)>julianday(?) AND julianday(end)<=julianday(?)
            AND julianday(end)>julianday(start)""", (lo.isoformat()+'T00:00:00+08:00',
            (cursor+timedelta(days=1)).isoformat()+'T00:00:35+08:00'))
        dates = {d for row in rows for d in row}
        while cursor>=lo and cursor.isoformat() in dates:
            streak+=1
            cursor-=timedelta(days=1)
        if cursor>=lo:
            break
    month, year = db.execute("""SELECT count(DISTINCT CASE WHEN julianday(recorded)>=julianday(?)
        THEN book_id END),count(DISTINCT book_id) FROM reading_completions
        WHERE julianday(recorded)>=julianday(?) AND julianday(recorded)<julianday(?)""",
        (start[:7]+'-01T00:00:00+08:00',start[:4]+'-01-01T00:00:00+08:00',end+'T00:00:00+08:00')).fetchone()
    return dict(minutes=int(seconds//60), streak=streak, month=month,year=year)


def reviews(db,today,include_daily=True):
    # Project short text only. Full note and original use the existing note
    # routes, so a large PDF annotation never travels with the home page.
    base=""" FROM notes n JOIN books b ON b.id=n.book_id
        WHERE NOT EXISTS(SELECT 1 FROM removed_books x WHERE x.book_id=b.id)
        AND (trim(n.note)<>'' OR trim(n.quote)<>'')"""
    columns="""SELECT n.id,n.book_id,n.version_id,n.kind,n.page,n.updated,b.title,
        substr(n.note,1,320) note,substr(n.quote,1,320) quote,
        (SELECT id FROM versions v WHERE v.book_id=b.id AND v.available=1
         AND (v.id=n.version_id OR n.version_id IS NULL) ORDER BY v.created LIMIT 1) readable"""
    eligible=base+" AND (trim(n.note)<>'' OR n.kind IN ('annotation','highlight','region'))"
    prior=eligible+" AND julianday(n.created)<julianday(?)"
    args=(today.isoformat()+'T00:00:00+08:00',)
    count=db.execute('SELECT count(*)'+prior,args).fetchone()[0]
    if not count:
        prior,args=eligible,()
        count=db.execute('SELECT count(*)'+prior).fetchone()[0]
    entry=None
    if count and include_daily:
        entry=dict(db.execute(columns+prior+" ORDER BY n.created,n.id LIMIT 1 OFFSET ?",
                              (*args,today.toordinal()%count)).fetchone())
    important=base+" AND n.important=1"
    total=db.execute('SELECT count(*)'+important).fetchone()[0]
    featured=[]
    if total:
        # Select a maximum of three IDs before fetching their text.
        query="""WITH ranked AS (SELECT n.id,n.updated,
            row_number() OVER (PARTITION BY n.book_id ORDER BY n.updated DESC,n.id) pos
            """+important+""" AND n.id<>?)
            SELECT id FROM ranked WHERE pos=1 ORDER BY updated DESC,id LIMIT 3"""
        ids=[r[0] for r in db.execute(query,(entry['id'] if entry else '',))]
        for nid in ids:
            featured.append(dict(db.execute(columns+base+" AND n.id=?",(nid,)).fetchone()))
    return dict(entry=entry,featured=featured,total=total)


def selection(db,body):
    from .catalog import cards
    available="""EXISTS(SELECT 1 FROM versions v WHERE v.book_id=books.id
        AND v.available=1 AND v.format IN ('pdf','epub','md','markdown','txt'))"""
    if body.section!='recommend':
        ids=[r[0] for r in db.execute(f"""SELECT id FROM books WHERE {ACTIVE} AND {available}
            ORDER BY created DESC,id LIMIT ?""",(body.limit,))]
        return dict(books=cards(db,ids),more=False)
    recent=db.execute(f"""SELECT books.topic,books.tags FROM books
        JOIN versions v ON v.book_id=books.id JOIN progress p ON p.version_id=v.id
        WHERE {ACTIVE} AND status IN ('reading','finished') GROUP BY books.id
        ORDER BY max(p.updated) DESC LIMIT 12""")
    topics,tags=set(),set()
    for topic,values in recent:
        if topic:topics.add(topic)
        tags.update(tag_key(t) for t in json.loads(values or '[]'))
    groups=defaultdict(list)
    for i,(bid,topic,values,fav) in enumerate(db.execute(f"""SELECT id,topic,tags,favorite FROM books
        WHERE status='to_read' AND {ACTIVE} AND {available} ORDER BY created DESC,id""")):
        same=topic in topics
        match=next((v for v in json.loads(values or '[]') if tag_key(v) in tags),None)
        score=30*same+25*bool(match)+20*bool(fav)+15*(i<10)+10*(not same)
        reason='我的收藏' if fav else '相关：'+match if match else '常读主题' if same else '最近加入' if i<10 else '探索主题'
        groups[topic].append((-score,i,bid,reason))
    # Interleave themes; select only one card per work, not per file.
    pending=deque(sorted((deque(sorted(group)) for group in groups.values()),key=lambda g:g[0]))
    ranked=[]
    while pending:
        group=pending.popleft()
        ranked.append(group.popleft())
        if group:pending.append(group)
    size=len(ranked)
    start=(body.limit*body.batch)%size if size else 0
    selected=(ranked[start:]+ranked[:start])[:body.limit]
    books=cards(db,[r[2] for r in selected])
    for book,row in zip(books,selected):
        book['reason']=row[3]
    return dict(books=books,more=size>body.limit)


def add_home(router, store):
    @router.post('/home')
    def home(body: HomeRequest):
        from .discovery import check_library
        with store.db() as db:
            db.execute('BEGIN')
            check_library(db,body.library)
            today=datetime.now(ZoneInfo('Asia/Shanghai')).date()
            if body.section=='stats':return metrics(db,today)
            if body.section=='review':return reviews(db,today,body.include_daily)
            return selection(db,body)
