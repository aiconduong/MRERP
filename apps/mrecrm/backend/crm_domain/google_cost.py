"""ADR-0096: CPQC of the GG unit from the Team's Google Ads reads (never calls Google).

Same output shape as cpqc.converted() so the existing report, product table and summaries work
unchanged. Rules mirror Facebook:
- owner = the employee whose code starts the campaign name (cpqc's `recognizable`, historical codes
  included); no unique owner -> "Chưa phân bổ";
- `vit_only` keeps only `CODE - VIT - …` campaigns; a `selected` policy lists Facebook campaigns only,
  so Google spend is left out and the report says so;
- amount = cost_micros / 1e6 × the GG unit's box of that month for the account's currency: USD/VND for USD
  accounts, 1 for VND, PhP/VND for PHP (the corner of the MKT summary, user 20/11/2026). It never comes from
  the FB unit or from another Team;
- the campaign mode comes from the Team's own CPQC rule; without one, VIT only (the accounting default);
- a day counts as observed only when an `ok` read covered it; otherwise its cost is missing, not 0.
"""
import hashlib
import json
from decimal import Decimal, localcontext

from django.db.models import Q

from .cpqc import UNASSIGNED, is_vit, policy_for
from .models import CpqcPolicy, GoogleAdsAccount, GoogleAdsCampaignDay, GoogleAdsConnection, GoogleAdsSync
from .sheet_metrics import dates
from .google_sync import CLOSED_STATUSES

MICROS = Decimal(1_000_000)
OTHER_TEAM = object()  # owner(): the campaign's code belongs to another Team's person


def team_accounts(team):
    """Readable client accounts of the Team's MCC, plus any that still have read history."""
    return list(GoogleAdsAccount.objects.filter(connection__team_uuid=team, manager=False)
                .filter(Q(available=True) | Q(syncs__state='ok')).distinct().order_by('name', 'customer_id'))


def team_policies(team, start, end):
    committed = CpqcPolicy.objects.filter(team_uuid=team, committed_at__isnull=False)
    policies = list(committed.filter(date_from__lte=end, date_to__gte=start).order_by('committed_at', 'uuid'))
    previous = committed.filter(date_to__lt=start).order_by('-date_to', '-committed_at', '-uuid').first()
    return ([previous] if previous else []) + policies


def unknown_code(name):
    """The code a campaign name starts with ('DONGNT - VIT - …' -> 'DONGNT'); '' when the name breaks the rule."""
    import re
    parts = [p.strip() for p in str(name or '').split('-')]
    code = parts[0].upper() if parts else ''
    # Prod 01/12/2026: Vietnamese capitals (ĐAIGG) are codes too; \w is Unicode letters, digits and '_'.
    return code if len(parts) >= 2 and re.fullmatch(r'\w{2,20}', code) else ''


def owners(ctx, team):
    """Name -> employee resolver with the same code rule (and historical codes) as Facebook campaigns."""
    from .campaign_identity import source_references
    from .campaigns import recognizable
    from .models import AdsCodeAlias
    # Plan approved 20/11/2026: people who left keep the costs of the days they ran (codes are never reissued).
    people = list(ctx.get('performance_employees', ctx.get('employees', []))) + list(ctx.get('former_employees', []))
    refs = [e for e in people if str(e.get('team_uuid')) == str(team) and e.get('code')]
    by_uuid = {str(e['uuid']): e for e in refs}
    # User 20/11/2026: Ads codes on campaign names (TULT, DONGNT…) are mapped to the Team's people in CRM.
    aliases = list(AdsCodeAlias.objects.values_list('code', 'team_uuid', 'employee_uuid'))
    refs = source_references(refs) + [{**by_uuid[str(e)], 'code': code} for code, t, e in aliases
                                      if str(t) == str(team) and str(e) in by_uuid]
    # ERP codes (MRE…) of another Team's person: those campaigns are not this Team's (left out entirely).
    # User 26/11/2026: another Team's Ads code table no longer counts here (each Team has its own; GIANG in
    # Malaysia never hides Trend's GIANG campaigns).
    elsewhere = {' '.join(str(e['code']).upper().split()) for e in people
                 if e.get('code') and str(e.get('team_uuid')) != str(team)}
    cache = {}
    from .ads_code_fix import canonical_name

    def owner(name):
        name = canonical_name(team, name)  # ADR-0118: a fixed typo reads as the right code
        if name not in cache:
            found = recognizable(name or '', refs)
            if found and str(found.get('team_uuid')) == str(team):
                cache[name] = found
            else:
                cache[name] = OTHER_TEAM if unknown_code(name) in elsewhere else None
        return cache[name]
    return owner


def signature(team, start, end, accounts):
    syncs = list(GoogleAdsSync.objects.filter(account__in=accounts, state='ok', date_from__lte=end, date_to__gte=start)
                 .order_by('pk').values_list('pk', 'finished_at'))
    basis = [str(team), str(start), str(end), [(str(a.pk), a.customer_id, a.currency) for a in accounts], syncs]
    return hashlib.sha256(json.dumps(basis, default=str).encode()).hexdigest()


def converted(ctx, team, start, end, refs, include_traces=True, nonzero_only=False, account_uuid=None, include_unassigned=False,
              by_code=None):
    """by_code (optional dict) receives the unassigned cost per (Ads code, day); '' = a name without a code."""
    accounts = team_accounts(team)
    if account_uuid:
        accounts = [a for a in accounts if str(a.pk) == account_uuid]
    policies = team_policies(team, start, end)
    from .sales_amount import rate_config
    month_rates = {}
    for m in {str(d)[:7] for d in dates(str(start), str(end))}:
        config = rate_config(team, m, 'GG')
        month_rates[m] = dict(config['rates'])  # ADR-0108: every currency's box (MYR, THB…), not only USD/PHP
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
    from .ads_code_fix import canonical_name
    result, issues, traces = {}, set(), {}
    for day in dates(str(start), str(end)):
        policy = policy_for(policies, day)
        mode = policy.rules['mode'] if policy else 'vit_only'
        configs = {a.customer_id: {'currency': a.currency, 'rate': month_rates[str(day)[:7]][a.currency]}
                   for a in accounts if a.currency in month_rates[str(day)[:7]]}
        sums = {str(e['uuid']): Decimal(0) for e in refs}
        if include_unassigned:
            sums[UNASSIGNED] = Decimal(0)
        day_trace = {key: [] for key in sums}
        missing_rate = [a for a in accounts if a.customer_id not in configs]
        # User 21/11/2026: a closed (CANCELED) account can no longer be read, so it never makes a day incomplete;
        # what was read before it closed still counts below.
        unobserved = [a for a in accounts if a.pk not in covered.get(day, set()) and a.status not in CLOSED_STATUSES]
        if missing_rate:
            issues.add('Có tài khoản Google tính tiền bằng loại tiền chưa có tỷ giá; chi phí của tài khoản đó chưa được tính.')
        if unobserved:
            issues.add('Chưa có lượt đọc Google thành công cho một số ngày; số liệu khối GG còn thiếu.')
        if mode == 'selected':
            issues.add('Quy tắc CPQC đang chọn campaign Facebook; chi phí Google chưa được tính.')
        complete = bool(accounts) and not missing_rate and not unobserved and mode != 'selected'
        observed = False
        for row in rows.get(day, []):
            account = row.account
            config = configs.get(account.customer_id)
            if account.pk not in covered.get(day, set()) or not config or config['currency'] != row.currency:
                continue
            observed = True
            if mode == 'selected':
                continue
            if mode == 'vit_only' and not is_vit(row.name):
                continue
            person = owner(row.name)
            if person is OTHER_TEAM:
                continue
            if person and person.get('left_on') and str(day) > person['left_on'] and row.cost_micros:
                issues.add(f"Camp của người đã nghỉ ({person.get('name') or person.get('code')}) vẫn tiêu tiền sau ngày nghỉ.")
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
                if by_code is not None and eid == UNASSIGNED and amount:
                    key = (unknown_code(canonical_name(team, row.name)), str(day))  # ADR-0118
                    by_code[key] = by_code.get(key, Decimal(0)) + amount
            if include_traces:  # unassigned rows too: the GG table shows them as "Chưa phân bổ"
                day_trace[eid].append({'account_id': account.customer_id, 'campaign_id': row.campaign_id, 'name': row.name,
                                       'spend': format(spend, 'f'), 'currency': row.currency, 'rate': config['rate'],
                                       'amount': format(amount, 'f'), 'snapshot': '', 'platform': 'google',
                                       'fetched_at': row.fetched_at.isoformat(), 'basis': 'code_prefix',
                                       'website_leads': None, 'leads_available': False, 'cpa': None, 'lead_query': None,
                                       **({'unknown_code': unknown_code(canonical_name(team, row.name))} if eid == UNASSIGNED else {})})
        observed = observed or any(a.pk in covered.get(day, set()) and a.customer_id in configs for a in accounts)
        for eid, amount in sums.items():
            result[(eid, str(day))] = {'ad_cost': format(amount, 'f') if observed and (amount != 0 or complete) else None,
                                       'cost_complete': complete, 'cost_sources_complete': complete, 'cost_window_complete': complete,
                                       'policy_uuid': str(policy.pk) if policy else None, 'snapshots': []}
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
