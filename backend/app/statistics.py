from datetime import datetime,timedelta,date,timezone
from zoneinfo import ZoneInfo
from collections import defaultdict
import heapq
import json

def dt(value):
    d=datetime.fromisoformat(value.replace('Z','+00:00'))
    return d.replace(tzinfo=timezone.utc) if d.tzinfo is None else d

def reading_dates(store,start,end,tz,book_id,lifetime):
    zone=ZoneInfo(tz)
    today=datetime.now(zone).date()
    end=end or today.isoformat()
    if lifetime:
        scope=' WHERE book_id=?' if book_id else ''
        args=(book_id,) if book_id else ()
        with store.db() as db:
            first=db.execute('SELECT min(stamp) FROM (SELECT min(start) AS stamp FROM intervals'+scope+
                ' UNION ALL SELECT min(first_at) FROM exposures'+scope+
                ' UNION ALL SELECT min(created) FROM notes'+scope+
                ' UNION ALL SELECT min(recorded) FROM reading_completions'+scope+')',args*4).fetchone()[0]
        start=min(end,dt(first).astimezone(zone).date().isoformat()) if first else end
    return start or (today-timedelta(days=29)).isoformat(),end

def query_summary(store,start,end,tz,book_id):
    zone=ZoneInfo(tz)
    lo=datetime.combine(date.fromisoformat(start),datetime.min.time(),zone)
    hi=datetime.combine(date.fromisoformat(end)+timedelta(days=1),datetime.min.time(),zone)
    # SQLite rounds fractional seconds to milliseconds. Keep boundary candidates
    # and let summarize clip in Python, including intervals spanning midnight.
    scope='book_id=? AND ' if book_id else ''
    args=(book_id,) if book_id else ()
    bounds=(*args,lo.isoformat(),hi.isoformat())
    with store.db() as d:
        d.execute('BEGIN')
        intervals=d.execute('SELECT book_id,start,end,sequence FROM intervals WHERE '+scope+
            'julianday(end)>=julianday(?) AND julianday(start)<=julianday(?)',bounds)
        exposures=d.execute('SELECT book_id,first_at,words FROM exposures WHERE '+scope+
            'julianday(first_at) BETWEEN julianday(?) AND julianday(?)',bounds)
        data=summarize(map(dict,intervals),exposures,start,end,tz)
        # The chart only needs metadata for books with activity in this range.
        ids=(json.dumps([book_id] if book_id else list(data['per_book'])),)
        selected=' IN (SELECT value FROM json_each(?))'
        rows=d.execute('SELECT id,title,author,tags FROM books WHERE id'+selected,ids).fetchall()
        data['titles']={row[0]:row[1] for row in rows}
        data['subjects']={row[0]:dict(author=row[2],tags=json.loads(row[3] or '[]')) for row in rows}
        data['coverage']=[dict(r) for r in d.execute('SELECT book_id,sum(text_pages) text_pages,sum(pages) pages FROM versions WHERE book_id'+selected+' GROUP BY book_id',ids)]
        data['completed']=d.execute('SELECT count(DISTINCT book_id) FROM reading_completions WHERE '+scope+
            'julianday(recorded)>=julianday(?) AND julianday(recorded)<julianday(?)',bounds).fetchone()[0]
        data['new_notes']=d.execute('SELECT count(*) FROM notes WHERE '+scope+
            'julianday(created)>=julianday(?) AND julianday(created)<julianday(?)',bounds).fetchone()[0]
        longest=run=0
        for value in data['daily'].values():
            run=run+1 if value>0 else 0
            longest=max(longest,run)
        data['longest']=longest
        return data

def summarize(intervals,exposures,start,end,tz='Asia/Shanghai'):
    zone=ZoneInfo(tz);lo=datetime.combine(date.fromisoformat(start),datetime.min.time(),zone).timestamp()
    hi=datetime.combine(date.fromisoformat(end)+timedelta(days=1),datetime.min.time(),zone).timestamp()
    daily={};day=date.fromisoformat(start)
    while day<=date.fromisoformat(end):daily[day.isoformat()]=0.;day+=timedelta(days=1)
    hours=[0.]*24;per={};events=[]
    def book(k):return per.setdefault(k,{'seconds':0.,'days':set(),'words':0})
    for i,r in enumerate(intervals):
        a=max(lo,dt(r['start']).timestamp());b=min(hi,dt(r['end']).timestamp())
        if b>a:events.extend([(a,1,i,r),(b,0,i,r)])
    events.sort(key=lambda e:(e[0],e[1]));active=set();heap=[];last=None
    for stamp,kind,i,r in events:
        while heap and heap[0][1] not in active:heapq.heappop(heap)
        if last is not None and stamp>last and heap:
            owner=heap[0][2]['book_id'];cursor=last
            while cursor<stamp:
                local=datetime.fromtimestamp(cursor,zone)
                boundary=(local.replace(minute=0,second=0,microsecond=0)+timedelta(hours=1)).timestamp()
                stop=min(stamp,max(cursor+1,boundary));seconds=stop-cursor;key=local.date().isoformat()
                daily[key]=daily.get(key,0)+seconds;hours[local.hour]+=seconds
                b=book(owner);b['seconds']+=seconds;b['days'].add(key);cursor=stop
        if kind:active.add(i);heapq.heappush(heap,(-r.get('sequence',i),i,r))
        else:active.discard(i)
        last=stamp
    for e in exposures:
        if lo<=dt(e['first_at']).timestamp()<hi:book(e['book_id'])['words']+=e['words']
    for b in per.values():b['days']=len(b['days'])
    return {'seconds':sum(hours),'days':sum(v>0 for v in daily.values()),'books':sum(b['seconds']>0 for b in per.values()),'words':sum(b['words'] for b in per.values()),'daily':daily,'hours':hours,'per_book':per,'start':start,'end':end,'timezone':tz}
