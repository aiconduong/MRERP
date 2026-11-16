"""Per-report-request memo for pure read-only lookups; never shared across requests.

Opened by the outermost ``report_snapshot`` and dropped when it exits, so one memo
lives exactly as long as one consistent DB snapshot. Outside a snapshot nothing is
remembered and every call reads the database as before.
"""
from contextlib import contextmanager
from contextvars import ContextVar

_memo = ContextVar('crm_report_request_memo', default=None)


@contextmanager
def request_memo():
    if _memo.get() is not None:
        yield
        return
    token = _memo.set({})
    try:
        yield
    finally:
        _memo.reset(token)


def remember(key, compute):
    """Return compute() once per request for this key (call sites copy mutable parts)."""
    memo = _memo.get()
    if memo is None:
        return compute()
    if key not in memo:
        memo[key] = compute()
    return memo[key]


def active():
    return _memo.get() is not None
