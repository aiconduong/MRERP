"""ADR-0097: a Team's Facebook accounts newly read by its source join the month's CPQC rule.

User 19/11/2026: changing the token must not leave new accounts out of CPQC. The rate is
never guessed: it is the rate already entered in the CRM rule for that currency (by the
Leader or CEO). When the rule has no single rate for the currency, nothing is added and
the source panel lists the accounts still outside the rule.

Google entries (10-digit customer ids, ADR-0096) are copied unchanged; nothing is removed.
"""
from django.utils import timezone

from .models import Audit, CampaignAccount, CpqcPolicy

NOTE = 'Tự thêm {n} tài khoản Facebook mới của nguồn Team, cùng chế độ và tỷ giá đang có (ADR-0097).'


def current_policy(team, day=None):
    """The committed rule the reports use for `day` (latest commit wins), or None."""
    day = day or timezone.localdate()
    return (CpqcPolicy.objects.filter(team_uuid=team, committed_at__isnull=False, date_from__lte=day, date_to__gte=day)
            .order_by('-committed_at', '-uuid').first())


def outside(connection, policy):
    """Available Facebook accounts of the source that the rule does not count."""
    counted = {a['account_id'] for a in (policy.rules.get('accounts', []) if policy else [])}
    return [a for a in CampaignAccount.objects.filter(connection=connection, available=True).order_by('name')
            if a.account_id.startswith('act_') and a.account_id not in counted]


def rate_for(policy, currency):
    if currency == 'VND':
        return '1'
    rates = {a['rate'] for a in policy.rules.get('accounts', [])
             if a.get('currency') == currency and str(a.get('account_id', '')).startswith('act_')}
    return rates.pop() if len(rates) == 1 else None


def extend_policy(connection, actor):
    """Caller holds the write lock and the connection row. Returns the names added (possibly empty)."""
    if connection.source_id == 'legacy' or not actor:
        return []
    policy = current_policy(connection.team_uuid)
    today = timezone.localdate()
    if policy is None:
        # ADR-0108: next month the report carries the latest earlier rule forward; new accounts join it too.
        policy = (CpqcPolicy.objects.filter(team_uuid=connection.team_uuid, committed_at__isnull=False, date_to__lt=today)
                  .order_by('-date_to', '-committed_at', '-uuid').first())
        if policy is None:
            return []  # no rule: the report's default (VIT campaigns × month rate) already counts every account
    added = []
    for account in outside(connection, policy):
        rate = rate_for(policy, account.currency)
        if rate is not None:
            added.append((account, rate))
    if not added:
        return []
    from .cpqc import sources
    from .report_publication import record_publication
    rules = {**policy.rules, 'accounts': policy.rules['accounts'] + [
        {'account_id': a.account_id, 'currency': a.currency, 'rate': rate} for a, rate in added]}
    evidence = (policy.evidence.strip() + '\n' + NOTE.format(n=len(added)))[-2000:]
    now = timezone.now()
    first, last = policy.date_from, policy.date_to
    if last < today:
        from .team_month import month_bounds
        first, last = month_bounds(today)
    extended = CpqcPolicy.objects.create(
        team_uuid=connection.team_uuid, actor_uuid=actor, date_from=first, date_to=last,
        rules=rules, evidence=evidence, inventory_complete=policy.inventory_complete,
        baseline=sources(str(connection.team_uuid), first, last)[3],
        preview={'auto_from': str(policy.pk), 'added': [a.account_id for a, _ in added]}, committed_at=now)
    record_publication('policy', extended.pk, extended.date_from, extended.date_to)
    Audit.objects.create(actor_uuid=actor, action='cpqc.policy.auto_extend', kind='cpqc', object_uuid=extended.pk,
                         before={'policy_uuid': str(policy.pk)},
                         after={'policy_uuid': str(extended.pk), 'accounts': [a.account_id for a, _ in added]})
    return [a.name for a, _ in added]
