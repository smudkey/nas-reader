"""Cooperative pacing for the single background worker, never for reader requests."""
from contextlib import contextmanager
from contextvars import ContextVar
import time

try:
    import resource
except ImportError:  # Windows desktop
    resource = None

_current = ContextVar('background_budget', default=None)


def block_bytes():
    if not resource or not hasattr(resource, 'RUSAGE_THREAD'):
        return 0
    usage = resource.getrusage(resource.RUSAGE_THREAD)
    return 512 * (usage.ru_inblock + usage.ru_oublock)


class Budget:
    # Block counters include SQLite writes; account for file verification even
    # when it was cached. Charge the larger, not the sum, to avoid double billing.
    def __init__(self, mib, stop, clock=time.monotonic, meter=block_bytes):
        self.rate = mib * 1024 * 1024
        self.stop, self.clock, self.meter = stop, clock, meter
        self.reset()

    def reset(self):
        self.started, self.base, self.logical = self.clock(), self.meter(), 0

    def charge(self, size=0):
        if not self.rate or self.stop.is_set():
            return
        self.logical += size
        delay = max(self.logical, self.meter() - self.base) / self.rate - (self.clock() - self.started)
        if delay > .01:
            self.stop.wait(delay)
        if not size:
            self.reset()


@contextmanager
def paced(budget, boundary):
    token = _current.set((budget, boundary))
    try:
        yield
    finally:
        _current.reset(token)


def verified_bytes(size):
    active = _current.get()
    if active:
        active[0].charge(size)


def between_files(cancelled):
    # Never sleep with a database transaction open.
    active = _current.get()
    if active:
        budget, boundary = active
        budget.charge()
        boundary(budget, cancelled)
