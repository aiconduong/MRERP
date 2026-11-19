"""ADR-0096: CPQC of the GG unit from the Team's Google Ads reads (never calls Google).

Same output shape as cpqc.converted() so the existing report, product table and summaries work
unchanged. Rules mirror Facebook:
- owner = the employee whose code starts the campaign name (cpqc's `recognizable`, historical codes
  included); no unique owner -> "Chưa phân bổ";
- `vit_only` keeps only `CODE - VIT - …` campaigns; a `selected` policy lists Facebook campaigns only,
  so Google spend is left out and the report says so;
- amount = cost_micros / 1e6 × the account's confirmed rate in the Team's CPQC policy (account_id =
  the 10-digit customer id); no rate or another currency -> the day is incomplete, never guessed;
- a day counts as observed only when an `ok` read covered it; otherwise its cost is missing, not 0.
"""
import hashlib
import json
from decimal import Decimal, localcontext

from django.db.models import Q

from .cpqc import UNASSIGNED, is_vit, policy_for
from .models import CpqcPolicy, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsSync
from .sheet_metrics import dates

MICROS = Decimal(1_000_000)


def team_accounts(team):
    """Readable client accounts of the Team's MCC, plus any that still have read history."""
    return list(GoogleAdsAccount.objects.filter(connection__team_uuid=team, manager=False)
                .filter(Q(available=True) | Q(syncs__state='ok')).distinct().order_by('name', 'customer_id'))


def team_policies(team, start, end):
    committed = CpqcPolicy.objects.filter(team_uuid=team, committed_at__isnull=False)
    policies = list(committed.filter(date_from__lte=end, date_to__gte=start).order_by('committed_at', 'uuid'))
    previous = committed.filter(date_to__lt=start).order_by('-date_to', '-committed_at', '-uuid').first()
    return ([previous] if previous else []) + policies


def owners(ctx, team):
    """Name -> employee resolver with the same code rule (and historical codes) as Facebook campaigns."""
    from .campaign_identity import source_references
    from .campaigns import recognizable
    refs = [e for e in ctx.get('performance_employees', ctx.get('employees', [])) if str(e.get('team_uuid')) == str(team) and e.get('code')]
    refs = source_references(refs)
    cache = {}

    def owner(name):
        if name not in cache:
            found = recognizable(name or '', refs)
            cache[name] = found if found and str(found.get('team_uuid')) == str(team) else None
        return cache[name]
    return owner


def signature(team, start, end, accounts):
    syncs = list(GoogleAdsSync.objects.filter(account__in=accounts, state='ok', date_from__lte=end, date_to__gte=start)
                 .order_by('pk').values_list('pk', 'finished_at'))
    basis = [str(team), str(start), str(end), [(str(a.pk), a.customer_id, a.currency) for a in accounts], syncs]
    return hashlib.sha256(json.dumps(basis, default=str).encode()).hexdigest()


def converted(ctx, team, start, end, refs, include_traces=True, nonzero_only=False, account_uuid=None, include_unassigned=False):
    accounts = team_accounts(team)
    if account_uuid:
        accounts = [a for a in accounts if str(a.pk) == account_uuid]
    by_customer = {a.customer_id: a for a in accounts}
    policies = team_policies(team, start, end)
    covered = {}
    for account_id, first, last in GoogleAdsSync.objects.filter(account__in=accounts, state='ok', date_from__lte=end,
                                                                 date_to__gte=start).values_list('account_id', 'date_from', 'date_to'):
        for day in dates(str(max(first, start)), str(min(last, end))):
            covered.setdefault(day, set()).add(account_id)
    rows = {}
    for row in GoogleAdsCampaignDay.objects.filter(account__in=accounts, date__range=(start, end)).select_related('account'):
        if nonzero_only and not row.cost_micros:
            continue
        rows.setdefault(row.date, []).append(row)
    owner = owners(ctx, team)
    result, issues, traces = {}, set(), {}
    for day in dates(str(start), str(end)):
        policy = policy_for(policies, day)
        sums = {str(e['uuid']): Decimal(0) for e in refs}
        if include_unassigned:
            sums[UNASSIGNED] = Decimal(0)
        day_trace = {key: [] for key in sums}
        if not policy:
            issues.add('Chưa xác nhận quy tắc CPQC cho một số ngày.')
            continue
        configs = {c['account_id']: c for c in policy.rules['accounts'] if c['account_id'] in by_customer}
        missing_rate = [a for a in accounts if a.customer_id not in configs or configs[a.customer_id]['currency'] != a.currency]
        unobserved = [a for a in accounts if a.pk not in covered.get(day, set())]
        if missing_rate:
            issues.add('Chưa có tỷ giá cho tài khoản Google trong Cài đặt CPQC; chi phí các tài khoản đó chưa tính.')
        if unobserved:
            issues.add('Chưa có lượt đọc Google thành công cho một số ngày; số liệu khối GG còn thiếu.')
        if policy.rules['mode'] == 'selected':
            issues.add('Quy tắc CPQC đang chọn campaign Facebook; chi phí Google chưa được tính.')
        complete = bool(accounts) and not missing_rate and not unobserved and policy.rules['mode'] != 'selected'
        observed = False
        for row in rows.get(day, []):
            account = row.account
            config = configs.get(account.customer_id)
            if account.pk not in covered.get(day, set()) or not config or config['currency'] != row.currency:
                continue
            observed = True
            if policy.rules['mode'] == 'selected':
                continue
            if policy.rules['mode'] == 'vit_only' and not is_vit(row.name):
                continue
            person = owner(row.name)
            eid = str(person['uuid']) if person else UNASSIGNED
            if person is None and row.cost_micros:
                complete = False
            if eid not in sums:
                continue
            with localcontext() as precision:
                precision.prec = 50
                spend = Decimal(row.cost_micros) / MICROS
                amount = spend * Decimal(config['rate'])
                sums[eid] += amount
            if include_traces and eid != UNASSIGNED:
                day_trace[eid].append({'account_id': account.customer_id, 'campaign_id': row.campaign_id, 'name': row.name,
                                       'spend': format(spend, 'f'), 'currency': row.currency, 'rate': config['rate'],
                                       'amount': format(amount, 'f'), 'snapshot': '', 'platform': 'google',
                                       'fetched_at': row.fetched_at.isoformat(), 'basis': 'code_prefix',
                                       'website_leads': None, 'leads_available': False, 'cpa': None, 'lead_query': None})
        observed = observed or any(a.pk in covered.get(day, set()) and a.customer_id in configs for a in accounts)
        for eid, amount in sums.items():
            result[(eid, str(day))] = {'ad_cost': format(amount, 'f') if observed and (amount != 0 or complete) else None,
                                       'cost_complete': complete, 'cost_sources_complete': complete, 'cost_window_complete': complete,
                                       'policy_uuid': str(policy.pk), 'snapshots': []}
            traces[(eid, str(day))] = day_trace[eid]
    if not accounts:
        issues.add('Team chưa có tài khoản Google Ads đọc được.')
    return result, sorted(issues), signature(team, start, end, accounts), traces


def product_reference(name, catalog):
    """Google names use ' - ' between parts and products may contain '-': read the product part first."""
    from .product_mapping import lookup, resolve_campaign
    parts = [p.strip() for p in str(name or '').split(' - ')]
    if len(parts) >= 3 and parts[1].upper() in {'VIT', 'TEST'} and parts[2]:
        found = lookup(parts[2], catalog)
        if found['reason'] == 'matched':
            return {**found, 'source': 'google_segment'}
        if not catalog:
            return {**found, 'name': ' '.join(parts[2].split()).upper()}
    return resolve_campaign(name, catalog)
