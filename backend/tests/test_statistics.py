def test_overlap_midnight_hour_and_word_dedup():
    from app.statistics import summarize
    intervals=[{'book_id':'a','start':'2026-12-07T15:59:50+00:00','end':'2026-12-07T16:00:20+00:00','sequence':1}, {'book_id':'b','start':'2026-12-07T16:00:00+00:00','end':'2026-12-07T16:00:30+00:00','sequence':2}]
    s=summarize(intervals,[],'2026-12-07','2026-12-08','Asia/Shanghai')
    assert s['seconds']==40
    assert s['days']==2
    assert s['hours'][23]==10
    assert s['hours'][0]==30
    assert s['per_book']['a']['seconds']==10
    assert s['per_book']['b']['seconds']==30
    assert sum(s['daily'].values())==sum(s['hours'])==s['seconds']
