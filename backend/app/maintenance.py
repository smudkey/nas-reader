"""Shared NAS maintenance settings. Times follow the explicitly displayed UTC+8 clock."""
from datetime import datetime, timedelta, timezone

from pydantic import BaseModel, Field, StrictBool

from .ingest import enqueue_in

ZONE = timezone(timedelta(hours=8))


class MaintenancePatch(BaseModel, extra='forbid'):
    daily: str | None = Field(default=None, pattern=r'^([01][0-9]|2[0-3]):[0-5][0-9]$')
    reading_first: StrictBool | None = None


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
            if patch.reading_first is not None:
                db.execute('UPDATE maintenance SET reading_first=? WHERE id=1', (patch.reading_first,))
        result = dict(db.execute('SELECT daily,next_scan,reading_first FROM maintenance WHERE id=1').fetchone())
        result['reading_first'] = bool(result['reading_first'])
        return result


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
