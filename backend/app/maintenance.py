"""Shared NAS maintenance settings. Times follow the explicitly displayed UTC+8 clock."""
from datetime import datetime, timedelta, timezone

from typing import Annotated, Literal
from pydantic import BaseModel, Field, StrictBool, model_validator

from .ingest import enqueue_in

ZONE = timezone(timedelta(hours=8))


ClockTime = Annotated[str, Field(pattern=r'^([01][0-9]|2[0-3]):[0-5][0-9]$')]
POLICIES = {'eco': (8, 300, 1.0), 'balanced': (32, 60, .25), 'performance': (0, 15, .05)}


class MaintenancePatch(BaseModel, extra='forbid'):
    daily: ClockTime | None = None
    io_mode: Literal['eco','balanced','performance'] = 'balanced'
    window_start: ClockTime | None = None
    window_end: ClockTime | None = None
    reading_first: StrictBool | None = None

    @model_validator(mode='after')
    def valid_window(self):
        pair={'window_start','window_end'}
        if self.model_fields_set & pair:
            if not pair <= self.model_fields_set or bool(self.window_start)!=bool(self.window_end):
                raise ValueError('请同时设置开始和结束时间')
            if self.window_start and self.window_start==self.window_end:
                raise ValueError('开始和结束时间不能相同')
        return self


def window_open(prefs, clock=None):
    start,end=prefs['window_start'],prefs['window_end']
    if not start or not end:
        return True
    stamp=(clock or datetime.now(ZONE)).astimezone(ZONE).strftime('%H:%M')
    return start<=stamp<end if start<end else stamp>=start or stamp<end


def read_settings(db):
    result=dict(db.execute('SELECT * FROM maintenance WHERE id=1').fetchone())
    result.pop('id')
    result['reading_first']=bool(result['reading_first'])
    return result


def next_run(clock, daily):
    hour, minute = map(int, daily.split(':'))
    target = clock.astimezone(ZONE).replace(hour=hour, minute=minute, second=0, microsecond=0)
    return (target if target > clock else target + timedelta(days=1)).isoformat()


def settings(store, patch=None, clock=None):
    with store.db() as db:
        if patch:
            db.execute('BEGIN IMMEDIATE')
            if 'daily' in patch.model_fields_set:
                daily = patch.daily
                due = next_run(clock or datetime.now(ZONE), daily) if daily else None
                db.execute('UPDATE maintenance SET daily=?,next_scan=? WHERE id=1', (daily, due))
            if 'io_mode' in patch.model_fields_set:
                db.execute('UPDATE maintenance SET io_mode=? WHERE id=1',(patch.io_mode,))
            if 'window_start' in patch.model_fields_set:
                db.execute('UPDATE maintenance SET window_start=?,window_end=? WHERE id=1',(patch.window_start,patch.window_end))
            if patch.reading_first is not None:
                db.execute('UPDATE maintenance SET reading_first=? WHERE id=1', (patch.reading_first,))
        return read_settings(db)


def schedule_due(store, clock=None):
    # Catch up at most once after downtime. Claim the deadline and enqueue atomically.
    clock = clock or datetime.now(ZONE)
    stamp = clock.astimezone(ZONE).isoformat()
    with store.db() as db:
        if not db.execute('SELECT 1 FROM maintenance WHERE next_scan<=?', (stamp,)).fetchone():
            return
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT daily FROM maintenance WHERE next_scan<=?', (stamp,)).fetchone()
        if not row:
            return
        db.execute('UPDATE maintenance SET next_scan=? WHERE id=1', (next_run(clock, row[0]),))
        if db.execute('SELECT 1 FROM directories LIMIT 1').fetchone():
            return enqueue_in(db, 'scan')
