"""ADR-0080 phase 2: ad accounts of a Team source follow the token's grants on Meta.

Only a Team's own source (`team-…`) is mirrored. The shared `legacy` source keeps
the CEO's explicit per-Team assignment, because one token there sees the
accounts of every Team. Rows are never deleted: an account that lost its grant
becomes unavailable and keeps its published history.
"""
import re
from zoneinfo import ZoneInfo

from django.db import transaction

from .models import Audit, CampaignAccount, CampaignCollection, CampaignConnection, CampaignCoverage, WriteLock

OPEN = ['collecting', 'ready', 'blocked', 'paused', 'waiting']


def clean(rows):
    """Return {account_id: {name, currency, timezone}} for well-formed rows only."""
    out = {}
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        account_id, name = row.get('id'), row.get('name')
        currency, zone = row.get('currency'), row.get('timezone_name')
        if (not isinstance(account_id, str) or not re.fullmatch(r'act_\d{1,40}', account_id)
                or not isinstance(name, str) or not 0 < len(name) <= 255
                or not isinstance(currency, str) or not re.fullmatch(r'[A-Z]{3}', currency)
                or not isinstance(zone, str) or len(zone) > 80):
            continue
        try:
            ZoneInfo(zone)
        except Exception:
            continue
        out[account_id] = {'name': name, 'currency': currency, 'timezone': zone}
        if len(out) > 1000:
            break
    return out


def _lock(connection_id):
    WriteLock.objects.get_or_create(pk=1)
    WriteLock.objects.select_for_update().get(pk=1)
    return CampaignConnection.objects.select_for_update().get(pk=connection_id)


def mirror(connection, rows, actor, *, mark_missing=True):
    """Caller holds the write lock. Returns counts; never touches `legacy`."""
    if connection.source_id == 'legacy':
        return {'added': 0, 'removed': 0, 'kept': 0}
    listed = clean(rows)
    existing = {a.account_id: a for a in CampaignAccount.objects.select_for_update().filter(connection=connection)}
    added = kept = removed = 0
    for account_id, data in listed.items():
        current = existing.get(account_id)
        if current is None:
            CampaignAccount.objects.create(connection=connection, account_id=account_id, available=True, **data)
            added += 1
            continue
        changed = (current.currency, current.timezone) != (data['currency'], data['timezone'])
        if changed and CampaignCoverage.objects.filter(account=current).exists():
            # Published days were converted with the old currency/timezone: keep them, stop new reads.
            if current.available:
                current.available = False
                current.save(update_fields=['available'])
            kept += 1
            continue
        CampaignAccount.objects.filter(pk=current.pk).update(available=True, **data)
    open_collection = CampaignCollection.objects.filter(connection=connection, status__in=OPEN).exists()
    # Only a complete, fully parsed listing may retire accounts: an older reader
    # without `timezone_name` or a partial listing must never empty the Team.
    complete = bool(listed) and isinstance(rows, list) and len(listed) == len(rows)
    if mark_missing and complete and not open_collection:
        missing = [a.pk for k, a in existing.items() if k not in listed and a.available]
        removed = CampaignAccount.objects.filter(pk__in=missing).update(available=False)
    result = {'added': added, 'removed': removed, 'kept': kept}
    if added or removed or kept:
        Audit.objects.create(actor_uuid=actor, action='campaign.source_accounts', kind='campaign',
                             object_uuid=connection.pk, before={}, after=result)
    # ADR-0097: accounts the token now reads join this month's CPQC rule at its own rate.
    from .cpqc_auto import extend_policy
    extend_policy(connection, actor)
    # ADR-0108: a Team with its own source gets a read schedule without hand setup (no rule needed).
    from .team_cost_setup import ensure
    ensure(connection, actor)
    return result


def add_listed_accounts(connection_id, revision, rows):
    """Add newly granted accounts seen by a verified cost run (never removes)."""
    with transaction.atomic():
        connection = _lock(connection_id)
        if connection.source_id == 'legacy' or connection.source_revision != revision:
            return 0
        known = set(CampaignAccount.objects.filter(connection=connection).values_list('account_id', flat=True))
        fresh = {k: v for k, v in clean(rows).items() if k not in known}
        for account_id, data in fresh.items():
            CampaignAccount.objects.create(connection=connection, account_id=account_id, available=True, **data)
        if fresh:
            from .models import CampaignSchedule
            actor = CampaignSchedule.objects.filter(connection=connection).values_list('actor_uuid', flat=True).first()
            if actor:
                Audit.objects.create(actor_uuid=actor, action='campaign.source_accounts', kind='campaign',
                                     object_uuid=connection.pk, before={}, after={'added': len(fresh), 'removed': 0, 'kept': 0})
                from .cpqc_auto import extend_policy
                extend_policy(connection, actor)  # ADR-0097
        return len(fresh)
