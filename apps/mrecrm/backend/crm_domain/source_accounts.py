"""ADR-0080 phase 2: ad accounts of a Team source follow the token's grants on Meta.

Only a Team's own source (`team-…`) is mirrored. The shared `legacy` source keeps
the CEO's explicit per-Team assignment, because one token there sees the
accounts of every Team. Rows are never deleted: an account that lost its grant
becomes unavailable and keeps its published history.
"""
import re
from zoneinfo import ZoneInfo

from django.db import transaction

from .models import Audit, CampaignAccount, CampaignCollection, CampaignConnection, CampaignCoverage, CampaignToken, WriteLock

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


def remember_listing(connection, slot, ids):
    """ADR-0124: keep the account ids of a token's last complete listing (Token 1 on the connection)."""
    ids = sorted(ids)
    slot.listed = ids
    if slot.token is None:
        CampaignConnection.objects.filter(pk=connection.pk).update(listed=ids)
        connection.listed = ids
    else:
        CampaignToken.objects.filter(pk=slot.token.pk).update(listed=ids)
        slot.token.listed = ids


def release(connection, slot, others):
    """ADR-0124: the accounts `slot` reads go to the first of `others` whose last listing has them; the rest stop
    counting (rows and history stay). Caller holds the write lock. Returns (moved, retired)."""
    moved = retired = 0
    for account in CampaignAccount.objects.select_for_update().filter(connection=connection, token_id=slot.id):
        other = next((s for s in others if s.listed and account.account_id in s.listed), None)
        if other is not None:
            account.token_id = other.id
            moved += 1
        else:
            retired += account.available
            account.token_id, account.available = None, False
        account.save(update_fields=['token', 'available'])
    return moved, retired


def mirror(connection, rows, actor, *, mark_missing=True, slot=None):
    """Caller holds the write lock. Returns counts; never touches `legacy`.

    ADR-0124: `slot` is the token that produced the listing (default Token 1). An account another token of the
    Team already reads stays with that token (the token added first keeps it, as POS shops do). An account the
    listing misses moves to another token whose last listing has it, and stops counting only if none has."""
    if connection.source_id == 'legacy':
        return {'added': 0, 'removed': 0, 'kept': 0}
    from .facebook_tokens import first_slot, slots
    slot = slot or first_slot(connection)
    listed = clean(rows)
    # Only a complete, fully parsed listing may retire accounts: an older reader
    # without `timezone_name` or a partial listing must never empty the Team.
    complete = bool(listed) and isinstance(rows, list) and len(listed) == len(rows)
    if complete:
        remember_listing(connection, slot, listed)
    team = {s.id: s for s in slots(connection)}
    team[slot.id] = slot
    existing = {a.account_id: a for a in CampaignAccount.objects.select_for_update().filter(connection=connection)}
    added = kept = removed = moved = 0
    for account_id, data in listed.items():
        current = existing.get(account_id)
        if current is None:
            CampaignAccount.objects.create(connection=connection, account_id=account_id, available=True, token=slot.token, **data)
            added += 1
            continue
        if current.token_id != slot.id:
            owner = team.get(current.token_id)
            if owner is not None and (account_id in (owner.listed or ()) or (owner.listed is None and current.available)):
                continue  # another token of the Team reads it already
            moved += 1
        changed = (current.currency, current.timezone) != (data['currency'], data['timezone'])
        if changed and CampaignCoverage.objects.filter(account=current).exists():
            # Published days were converted with the old currency/timezone: keep them, stop new reads.
            CampaignAccount.objects.filter(pk=current.pk).update(available=False, token=slot.token)
            kept += 1
            continue
        CampaignAccount.objects.filter(pk=current.pk).update(available=True, token=slot.token, **data)
    open_collection = CampaignCollection.objects.filter(connection=connection, status__in=OPEN).exists()
    if mark_missing and complete and not open_collection:
        others = [s for s in team.values() if s.id != slot.id]
        for account in existing.values():
            if account.token_id != slot.id or account.account_id in listed or not account.available:
                continue
            other = next((s for s in others if s.listed and account.account_id in s.listed), None)
            if other is not None:
                CampaignAccount.objects.filter(pk=account.pk).update(token_id=other.id)
                moved += 1
            else:
                removed += CampaignAccount.objects.filter(pk=account.pk).update(available=False)
    result = {'added': added, 'removed': removed, 'kept': kept}
    if moved:
        result['moved'] = moved
    if added or removed or kept or moved:
        after = result if slot.token is None else {**result, 'token': str(slot.token.pk)}
        Audit.objects.create(actor_uuid=actor, action='campaign.source_accounts', kind='campaign',
                             object_uuid=connection.pk, before={}, after=after)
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
        if connection.source_id == 'legacy':
            return 0
        from .facebook_tokens import slots
        # ADR-0124: the token whose verified run saw the accounts reads them.
        slot = next((s for s in slots(connection) if s.revision and s.revision == revision), None)
        if slot is None:
            return 0
        known = set(CampaignAccount.objects.filter(connection=connection).values_list('account_id', flat=True))
        fresh = {k: v for k, v in clean(rows).items() if k not in known}
        for account_id, data in fresh.items():
            CampaignAccount.objects.create(connection=connection, account_id=account_id, available=True, token=slot.token, **data)
        if fresh:
            from .models import CampaignSchedule
            actor = CampaignSchedule.objects.filter(connection=connection).values_list('actor_uuid', flat=True).first()
            if actor:
                Audit.objects.create(actor_uuid=actor, action='campaign.source_accounts', kind='campaign',
                                     object_uuid=connection.pk, before={}, after={'added': len(fresh), 'removed': 0, 'kept': 0})
                from .cpqc_auto import extend_policy
                extend_policy(connection, actor)  # ADR-0097
        return len(fresh)
