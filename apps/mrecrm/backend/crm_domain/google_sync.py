"""ADR-0096: scheduled Google Ads cost reads, at the same Vietnam-time slots as Facebook.

Each slot reads every readable account of every Team with a Google key once: today, or the last three
days at the slots that refresh yesterday (Google settles costs late). Ranges stay inside the current
month and never pass the reader's UTC "today". A failure is recorded and the next slot tries again;
it never removes earlier rows. Run by `manage.py google_sync --loop` in its own service, so the Facebook
worker is never touched.
"""
import logging
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from django.db import IntegrityError, transaction
from django.utils import timezone

from .models import GoogleAdsAccount, GoogleAdsSync
from .selective_sync import LOCAL, REFRESH_YESTERDAY, current_slot

log = logging.getLogger(__name__)
LOOKBACK_DAYS = 3
CLOSED_STATUSES = ('CANCELED', 'CLOSED')


def slot_at(now):
    """Start of the slot in progress (aware datetime), or None before the first slot of the day."""
    slot = current_slot(now)
    return datetime.combine(now.astimezone(LOCAL).date(), slot, LOCAL) if slot else None


def window(account, now, slot):
    """Dates to read for this slot, in the account's own time zone, capped at the reader's UTC today."""
    try:
        zone = ZoneInfo(account.timezone) if account.timezone else LOCAL
    except Exception:
        zone = LOCAL
    end = min(now.astimezone(zone).date(), now.astimezone(ZoneInfo('UTC')).date())
    start = end - timedelta(days=LOOKBACK_DAYS - 1) if slot.astimezone(LOCAL).time() in REFRESH_YESTERDAY else end
    first = end.replace(day=1)
    # Plan approved 20/11/2026: an account (a new MCC's, say) whose month start no `ok` read covered yet is read
    # from day 1 of the month, so its costs before it was added are not missing.
    if not GoogleAdsSync.objects.filter(account=account, state='ok', date_from__lte=first, date_to__gte=first).exists():
        start = first
    return max(start, first), end


def due_accounts(slot):
    return (GoogleAdsAccount.objects.filter(manager=False, available=True)
            .exclude(connection__source_revision='')
            # ADR-0096 (several MCCs): only through a live MCC that still grants read-only access.
            .exclude(mcc__removed_at__isnull=False)
            .exclude(mcc__state__in=['permission', 'not_read_only'])
            # User 21/11/2026: a closed (CANCELED) Google account is never read again; Google refuses it anyway.
            .exclude(status__in=CLOSED_STATUSES)
            .exclude(**({'syncs__kind': 'schedule', 'syncs__slot': slot} if slot else {'pk': None}))
            .select_related('connection').order_by('connection__team_uuid', 'customer_id'))


def claim(account, slot, start, end, now):
    """Reserve this account's slot so two ticks never read it twice (the unique slot constraint)."""
    try:
        with transaction.atomic():
            return GoogleAdsSync.objects.create(account=account, kind='schedule', slot=slot, date_from=start, date_to=end,
                                                state='running', started_at=now, finished_at=now)
    except IntegrityError:
        return None


def tick(now=None):
    """Read what the current slot still owes. Returns the number of accounts read successfully."""
    from .google_ads import ReaderError, read_costs
    now = now or timezone.now()
    slot = slot_at(now)
    if slot is None:
        return 0
    done = 0
    for account in due_accounts(slot):
        start, end = window(account, now, slot)
        placeholder = claim(account, slot, start, end, now)
        if placeholder is None:
            continue
        try:
            read_costs(account, start, end, 'schedule', record=placeholder)
            done += 1
        except ReaderError as error:
            log.warning('google_sync_failed', extra={'account': account.customer_id[-4:], 'code': error.code})
        except Exception:
            GoogleAdsSync.objects.filter(pk=placeholder.pk).update(state='error', error_code='unexpected', finished_at=timezone.now())
            log.exception('google_sync_unexpected')
    return done


def backfill(since, now=None):
    """One pass reading every live account from `since` (inside the current month) to today. Returns (ok, failed)."""
    from .google_ads import ReaderError, read_costs
    now = now or timezone.now()
    ok = failed = 0
    for account in due_accounts(None):
        _, end = window(account, now, now)
        start = max(since, end.replace(day=1))
        if start > end:
            continue
        try:
            read_costs(account, start, end, 'backfill')
            ok += 1
        except ReaderError as error:
            failed += 1
            log.warning('google_backfill_failed', extra={'account': account.customer_id[-4:], 'code': error.code})
    return ok, failed
