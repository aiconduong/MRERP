"""ADR-0111: the history worker reads the POS orders of each Team's shops, each shop with the key that reads it.

- A Team may paste several POS account keys (user 01/12/2026); a shop two keys see is read with one key only.
- When a key is saved, its orders of the last 30 days are read back by themselves (user 01/12: "tự động đọc bù
  luôn trong 1 tháng đổ lại"), one day per step so a long month never holds thousands of orders in memory.
- Then every 10 minutes: from the shop's last read minus 30 minutes up to now, by POS update time, every page.
- Each order goes through the LadiPage receiving path (ADR-0109); a re-read is the same order.
- One shop or key failing (key lost the shop, POS down) never stops another shop, key or Team.
- POS_SYNC_DISABLED=1 stops every read without a new image.
"""
import os
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo

from django.db import models, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from .models import Audit, PosConnection, PosKey, PosShop
from .webcake_sync import SyncError

EVERY = timedelta(minutes=10)
OVERLAP = timedelta(minutes=30)
BACK = timedelta(days=30)  # read back on a new key
STEP = timedelta(days=1)  # one day of orders per step while catching up
MIN_STEP = timedelta(minutes=30)  # a busy shop (more than 20.000 updates in a window) is read in smaller windows
_STEPS = {}  # shop -> [window that last worked, reads since]: the worker is one long process; x2 after 6 good reads
PAGES_SIZE = 300  # LadiPage pages kept per Team, one row each
LOCAL = ZoneInfo('Asia/Ho_Chi_Minh')


def day_start(now=None):
    now = now or timezone.now()
    return datetime.combine(now.astimezone(LOCAL).date(), time.min, tzinfo=LOCAL)


def counts_from(key, now=None):
    """Orders created from this moment on count: 30 days before the day the key was saved."""
    return key.counts_from or (day_start(now) - BACK)


def read_shop(connection, shop, pos_key, key, now, step=STEP):
    """Read one window of one shop. Returns (orders read, orders written, read up to).

    Every LadiPage page seen in the shop gets one row (its newest order: Ads code, amount) for the LadiPage table, old
    pages included (user 28/11). Orders created before counts_from are never revenue: POS sends an order again
    whenever its delivery status changes (real EDU orders of July came back on 28/11).
    """
    from . import pos_client, pos_orders
    config = pos_orders.team_config(str(connection.team_uuid))
    first = counts_from(pos_key, now)
    start_of_team = pos_orders.team_start(config) if config else None
    if start_of_team and start_of_team > first:
        first = start_of_team  # before it the Team's revenue is the accounting Sheet's: never read back past it
    # An order created from `first` on was updated from `first` on: updates before it are never read (Trend's POS
    # updated ~10.000 old orders in half an hour on 16/11, before Trend Ads started on CRM).
    cursor = max(shop.cursor_until or first, first)
    # The 30-minute overlap only matters at the live edge (POS may stamp an update a little late); while catching up
    # it would read every busy half hour twice (Trend: ~10.000 updates in 30 minutes on 16/11).
    overlap = OVERLAP if cursor >= now - EVERY - OVERLAP else timedelta(minutes=1)
    start = cursor - overlap
    until = min(now, cursor + step)
    # At the smallest window a burst of POS updates (thousands of orders changed at once) is read whole, page by page:
    # never stuck on one half hour (Trend, 16/11 02:30).
    rows = pos_client.iter_orders(key, shop.shop_id, start.timestamp(), until.timestamp(),
                                  max_pages=None if step <= MIN_STEP else pos_client.MAX_PAGES)
    read = written = 0
    names = set(connection.note_fields or [])
    skipped = {}
    pages = [p for p in (connection.preview or []) if not (p.get('order') == 'skipped' and p.get('shop_id') == shop.shop_id)]
    rank = lambda p: (not p.get('old'), p.get('time') or '')  # a new order first, then the newest
    for order in rows:
        read += 1
        names.update(pos_orders.note_fields(pos_orders.note_text(order)).keys())
        moment = pos_orders.created_at(order)
        row = pos_orders.preview_row(order, shop.shop_id, connection.field_map, str(connection.team_uuid))
        if row['reason']:
            skipped[row['reason']] = skipped.get(row['reason'], 0) + 1
            continue  # Webcake orders, orders without a page link: not LadiPage revenue
        row['old'] = moment is None or moment < first
        row['key'] = pos_key.key_hint
        same = next((p for p in pages if p.get('shop_id') == row['shop_id'] and p.get('page') == row['page'] and p.get('order') != 'skipped'), None)
        if not same or rank(row) > rank(same):
            pages = [p for p in pages if p is not same]
            pages.insert(0, row)
        if row['old']:
            continue
        if config is None:
            raise SyncError('team_key_missing')
        payload, reason = pos_orders.to_payload(order, shop.shop_id, connection.field_map, str(connection.team_uuid))
        if reason:
            continue
        try:
            pos_orders.ingest(config, payload, shop.shop_id)
            written += 1
        except ValidationError:
            continue  # held or refused by the receiving rules; the receiving path already audits it
    connection.note_fields = sorted(names)[:200]
    shown = sorted((p for p in pages if p.get('order') != 'skipped'), key=rank, reverse=True)[:PAGES_SIZE]
    summaries = [p for p in pages if p.get('order') == 'skipped']
    if skipped:
        summaries.append({'shop_id': shop.shop_id, 'order': 'skipped', 'time': now.isoformat(), 'reason': 'skipped', 'skipped': skipped})
    connection.preview = shown + summaries
    return read, written, until


def discover(now):
    """crm-backend has no egress: the worker lists the shops of a newly saved key and fills shop currencies."""
    from . import pos_client
    pos_key = PosKey.objects.exclude(key_revision='').exclude(key_revision=models.F('shops_revision')).first()
    if pos_key:
        key = pos_client.read_key(pos_key.uuid)
        update = {'shops_revision': pos_key.key_revision, 'last_error': ''}
        try:
            if not key:
                raise SyncError('no_key')
            found = pos_client.shops(key)
            with transaction.atomic():
                PosConnection.objects.get_or_create(team_uuid=pos_key.team_uuid)
                for row in found:
                    shop = PosShop.objects.select_for_update().filter(pk=row['shop_id']).first()
                    # A shop CRM sees for the first time is used at once; the Leader can turn it off (that choice is
                    # kept when a key is saved again). A shop another key of the Team already reads keeps that key,
                    # so it is never read twice. Shopee/Webcake orders in it are left out anyway.
                    if shop is None:
                        PosShop.objects.create(shop_id=row['shop_id'], name=row['name'], team_uuid=pos_key.team_uuid,
                                               enabled=True, key=pos_key)
                    elif shop.team_uuid in (None, pos_key.team_uuid):
                        change = {'name': row['name']}
                        if shop.key_id is None or not PosKey.objects.filter(pk=shop.key_id).exists():
                            change['key'] = pos_key
                        PosShop.objects.filter(pk=shop.pk).update(**change)
            update['shops_seen'] = [r['shop_id'] for r in found]
        except SyncError as exc:
            update['last_error'] = str(exc)[:80]  # the Leader saves the key again to retry
        PosKey.objects.filter(pk=pos_key.pk).update(**update)
        return True
    shop = (PosShop.objects.filter(enabled=True, team_uuid__isnull=False, key__isnull=False, currency='')
            .exclude(last_error='currency_unknown').select_related('key').first())
    if shop:
        key = pos_client.read_key(shop.key_id)
        try:
            currency = pos_client.shop_currency(key, shop.shop_id) if key else ''
        except SyncError:
            currency = ''
        PosShop.objects.filter(pk=shop.pk).update(currency=currency, last_error='' if currency else 'currency_unknown')
        return True
    return False


def auto_pos(now=None):
    """One step per call (the worker loops every second). Returns True when something was done."""
    if os.environ.get('POS_SYNC_DISABLED') == '1':
        return False
    from . import pos_client
    now = now or timezone.now()
    if discover(now):
        return True
    # Due: never read, read 10 minutes ago or more, or still catching up the 30 days (one day per step).
    due = (PosShop.objects.filter(enabled=True, team_uuid__isnull=False, key__isnull=False)
           # A shop that just failed (POS down, rate limit) waits the normal 10 minutes even while catching up:
           # it was retried every 2 seconds on 01/12.
           .filter(Q(last_started_at__isnull=True) | Q(last_started_at__lte=now - EVERY) | Q(cursor_until__lt=now - EVERY, last_error=''))
           .select_related('key').order_by(models.F('last_started_at').asc(nulls_first=True)).first())
    if not due:
        return False
    PosShop.objects.filter(pk=due.pk).update(last_started_at=now)
    connection, _ = PosConnection.objects.get_or_create(team_uuid=due.team_uuid)
    key = pos_client.read_key(due.key_id)
    if not key:
        PosShop.objects.filter(pk=due.pk).update(last_error='no_key')
        return True
    actor = connection.updated_by or due.team_uuid
    Audit.objects.create(actor_uuid=actor, action='pos_sync.started', kind='pos', object_uuid=connection.team_uuid,
                         after={'shop_id': due.shop_id, 'key': due.key.key_hint})
    try:
        step, good = _STEPS.get(due.shop_id, (STEP, 0))
        while True:
            try:
                read, written, until = read_shop(connection, due, due.key, key, now, step)
                good += 1
                if good >= 6 and step < STEP:
                    step, good = min(STEP, step * 2), 0  # the shop may be quieter now
                _STEPS[due.shop_id] = (step, good)
                break
            except SyncError as exc:
                # Trend's POS updated more than 20.000 orders in one day (01/12): read that day in smaller windows.
                if str(exc) != 'page_limit' or step <= MIN_STEP:
                    raise
                step, good = max(MIN_STEP, step / 4), 0
                _STEPS[due.shop_id] = (step, good)
    except SyncError as exc:
        PosShop.objects.filter(pk=due.pk).update(last_error=str(exc)[:80])
        Audit.objects.create(actor_uuid=actor, action='pos_sync.finished', kind='pos', object_uuid=connection.team_uuid,
                             after={'shop_id': due.shop_id, 'error': str(exc)[:80]})
        return True
    with transaction.atomic():
        PosConnection.objects.filter(pk=connection.pk).update(note_fields=connection.note_fields, preview=connection.preview)
        PosShop.objects.filter(pk=due.pk).update(last_ok_at=now, last_error='', orders_seen=due.orders_seen + read, cursor_until=until)
    Audit.objects.create(actor_uuid=actor, action='pos_sync.finished', kind='pos', object_uuid=connection.team_uuid,
                         after={'shop_id': due.shop_id, 'read': read, 'written': written, 'until': until.isoformat()})
    return True
