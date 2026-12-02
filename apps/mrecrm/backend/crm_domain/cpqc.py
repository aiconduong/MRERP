"""Versioned CPQC conversion over immutable campaign snapshots; never calls Meta."""
import hashlib
import json
import re
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo
from decimal import Decimal, InvalidOperation, localcontext
from django.db import transaction
from django.db.models import Exists, F, OuterRef, Q
from django.utils import timezone
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError, NotFound
from drf_spectacular.utils import extend_schema, OpenApiTypes
from .models import CpqcPolicy, CampaignConnection, CampaignAccount, CampaignCoverage, CampaignDay, Audit, SheetDay, WriteLock
from .campaigns import allowed_team, identifier
from .sheet_metrics import dates, report_sheet, summarize_report


UNASSIGNED = '__unassigned__'


def finalized_day(reset, account, day):
    """A complete fetched report-day is usable intraday in its source timezone."""
    return bool(reset.fetched_at and day <= timezone.now().astimezone(
        ZoneInfo('Asia/Ho_Chi_Minh')).date())


def historical_accounts(team):
    # Availability governs new collection, not access to already published history.
    return CampaignAccount.objects.filter(connection__team_uuid=team).filter(
        Q(available=True) | Q(campaigncoverage__reset__status='complete') | Q(employeecampaigncoverage__reset__status='complete')).distinct()


RESET_FIELDS = ('account_id', 'status', 'currency', 'fetched_at', 'finished_at', 'timezone', 'lead_query',
                'date_from', 'date_to', 'revision', 'source_revision', 'insights_only', 'error_code')


def coverage_rows(accounts, start, end):
    """Read-only coverage with its snapshot as light objects (same attributes the readers use).

    Building ~2 Django model objects per coverage row dominated sources() on the VPS. A snapshot
    shared by several days is one object, as before through select_related."""
    from types import SimpleNamespace
    resets, covers = {}, []
    for row in CampaignCoverage.objects.filter(account__in=accounts, date__range=(start, end)).values_list(
            'pk', 'account_id', 'date', 'reset_id', *('reset__' + f for f in RESET_FIELDS)).iterator(chunk_size=2000):
        pk, account_id, day, reset_id, values = row[0], row[1], row[2], row[3], row[4:]
        reset = resets.get(reset_id)
        if reset is None:
            reset = resets[reset_id] = SimpleNamespace(pk=reset_id, uuid=reset_id, **dict(zip(RESET_FIELDS, values)))
        covers.append(SimpleNamespace(pk=pk, id=pk, account_id=account_id, date=day, reset_id=reset_id, reset=reset))
    return covers


def default_policies(team, start, end, accounts, committed):
    """ADR-0108 (user 26/11: every Team the same, no hand setup): until a Team's first committed rule, its Facebook
    cost follows the same default as Google (google_cost): VIT campaigns only, at the Team's month rate box for each
    account's currency. One light policy per month; its key carries the rates, so a changed box re-publishes.
    An account whose currency has no box yet is left out and the report says so (never a guessed rate)."""
    from types import SimpleNamespace
    from .sales_amount import rate_config
    from .team_month import month_bounds
    first_rule = committed.order_by('date_from').values_list('date_from', flat=True).first()
    result, day = [], start.replace(day=1)
    while day <= end:
        first, last = month_bounds(day)
        if first_rule is None or first < first_rule:
            rates = rate_config(team, str(first)[:7], 'FB')['rates']
            configs = [{'account_id': a.account_id, 'currency': a.currency, 'rate': rates[a.currency]}
                       for a in accounts if a.account_id.startswith('act_') and rates.get(a.currency)]
            key = hashlib.sha256(json.dumps(configs, sort_keys=True).encode()).hexdigest()[:16]
            result.append(SimpleNamespace(pk=f'default:{str(first)[:7]}:{key}', uuid=None, date_from=first, date_to=last,
                                          committed_at=None, inventory_complete=True, default=True,
                                          rules={'mode': 'vit_only', 'campaigns': [], 'accounts': configs}))
        day = last + timedelta(days=1)
    return result


def sources(team, start, end):
    accounts = list(historical_accounts(team).select_related('connection').order_by('account_id'))
    covers = coverage_rows(accounts, start, end)
    committed = CpqcPolicy.objects.filter(team_uuid=team, committed_at__isnull=False)
    policies = list(committed.filter(date_from__lte=end, date_to__gte=start).order_by('committed_at','uuid'))
    # Rules are the same every month: the latest earlier policy carries forward
    # until the CEO commits a new one (no blank CPQC on the 1st of a month).
    previous = committed.filter(date_to__lt=start).order_by('-date_to','-committed_at','-uuid').first()
    if previous:
        policies.insert(0, previous)
    # Lowest priority, first in the list: only days before the Team's first rule use the default.
    policies = default_policies(team, start, end, accounts, committed) + policies
    basis = {'accounts': [(str(a.pk), a.account_id,a.currency,a.timezone,a.connection.revision,a.connection.source_revision) for a in accounts], 'coverage': sorted((str(c.account_id),str(c.date),str(c.reset_id)) for c in covers), 'policies':[str(p.pk) for p in policies], 'sheet': sorted((str(d),str(b)) for d,b in SheetDay.objects.filter(team_uuid=team,date__range=(start,end)).values_list('date','batch_id'))}
    from .employee_cpqc import overlays
    basis['employee_coverage'] = sorted((str(c.account_id), str(c.date), str(c.employee_uuid), str(c.reset_id)) for c in overlays(accounts,start,end,covers))
    signature = hashlib.sha256(json.dumps(basis,sort_keys=True).encode()).hexdigest()
    return accounts,covers,policies,signature


def rules_input(data, accounts):
    if not isinstance(data,dict) or set(data) != {'accounts','mode','campaigns'} or not isinstance(data['mode'],str) or data['mode'] not in {'all_recognized','selected','vit_only'}:
        raise ValidationError('Chọn rõ quy tắc campaign, không tự suy từ VIT/TEST.')
    known = {a.account_id:a for a in accounts}
    entries = data['accounts']
    if not isinstance(entries,list) or not 1 <= len(entries) <= 1000:
        raise ValidationError('Chọn tài khoản và tỷ giá có bằng chứng.')
    seen=set(); normalized=[]
    for entry in entries:
        if not isinstance(entry,dict) or set(entry) != {'account_id','currency','rate'}:
            raise ValidationError('Mỗi tài khoản cần account_id, currency, rate.')
        aid=entry['account_id']
        if not isinstance(aid,str) or aid in seen or aid not in known or entry['currency'] != known[aid].currency:
            raise ValidationError('Tài khoản trùng, ngoài Team hoặc sai tiền tệ.')
        try:
            rate=Decimal(str(entry['rate']))
            if not rate.is_finite() or not 0 < rate < Decimal('1e9') or rate.as_tuple().exponent < -6 or (entry['currency']=='VND' and rate != 1):raise ValueError()
        except (ValueError,InvalidOperation):raise ValidationError('Tỷ giá phải là số dương, VND dùng 1.') from None
        seen.add(aid);normalized.append({'account_id':aid,'currency':entry['currency'],'rate':format(rate,'f')})
    ids=data['campaigns']
    if not isinstance(ids,list) or len(ids)>10000 or any(not isinstance(v,str) or not re.fullmatch(r'act_\d{1,40}/\d{1,80}',v) or v.split('/')[0] not in seen for v in ids):
        raise ValidationError('Campaign dùng khóa account_id/campaign_id thuộc nguồn đã chọn.')
    if data['mode']=='selected' and not ids:raise ValidationError('Danh sách campaign hợp lệ chưa có.')
    if data['mode'] in {'all_recognized','vit_only'} and ids:raise ValidationError('Chế độ này không nhận danh sách lọc.')
    return {'accounts':normalized,'mode':data['mode'],'campaigns':sorted(set(ids))}


def is_vit(name):
    """Same rule as the accounting Apps Script: the second '-' segment of the campaign name is exactly VIT."""
    parts = str(name or '').split('-')
    return len(parts) >= 2 and parts[1].strip().upper() == 'VIT'


def report_accounts(ctx, team, value=None):
    accounts = historical_accounts(team).order_by('name', 'account_id')
    if (ctx['role'] == 'ads' and not ctx.get('team_read_access')):
        own = CampaignDay.objects.filter(team_uuid=team, employee_uuid=ctx['employee_uuid'],
            reset__status='complete', reset__campaigncoverage__date=F('date'),
            reset__campaigncoverage__account=F('reset__account_id'))
        from .models import EmployeeCampaignCoverage
        extra = EmployeeCampaignCoverage.objects.filter(employee_uuid=ctx['employee_uuid'],account__connection__team_uuid=team,reset__status='complete')
        accounts = accounts.filter(Q(pk__in=own.values('reset__account_id')) | Q(pk__in=extra.values('account_id')))
    accounts = list(accounts)
    selected = identifier(value) if value else None
    if selected and selected not in {str(a.pk) for a in accounts}:
        raise PermissionDenied('Tài khoản quảng cáo ngoài phạm vi được xem.')
    return accounts, selected


def policy_for(policies, day):
    """Committed policy covering the day; otherwise the latest earlier one carries forward."""
    exact = next((p for p in reversed(policies) if p.date_from <= day <= p.date_to), None)
    if exact:
        return exact
    earlier = [p for p in policies if p.date_to < day and p.committed_at]
    return max(earlier, key=lambda p: (p.date_to, p.committed_at, str(p.pk)), default=None)


def day_sources(accounts, covers, policies, extra, day):
    """Fingerprint only this day's immutable inputs; never today's other publications."""
    covers = [c for c in covers if c.date == day]
    extra = [c for c in extra if c.date == day]
    chosen = policy_for(policies, day)
    policies = [p for p in policies if p is chosen or p.date_from <= day <= p.date_to]
    basis = [str(day), [(str(a.pk), a.account_id, a.currency, a.timezone,
                        a.connection.revision, a.connection.source_revision) for a in accounts],
             sorted((str(c.account_id), str(c.reset_id)) for c in covers),
             sorted((str(c.account_id), str(c.employee_uuid), str(c.reset_id)) for c in extra),
             [str(p.pk) for p in policies]]
    return accounts, covers, policies, hashlib.sha256(json.dumps(basis).encode()).hexdigest(), extra


def _cache_conversion(key, answer):
    if not key:
        return
    try:
        from django.core.cache import cache
        import pickle, zlib
        packed = pickle.dumps(answer, protocol=pickle.HIGHEST_PROTOCOL)
        if len(packed) <= 16 * 1024 * 1024:
            packed = zlib.compress(packed, level=1)
            if len(packed) <= 512 * 1024:
                cache.set(key, packed, timeout=600 if key.startswith('cpqc-day:') else 60)
    except Exception:
        pass


def unknown_code(name):
    from .google_cost import unknown_code as code
    return code(name)


def team_code_owners(team):
    """The Team's Ads code table (Kết nối Google → Mã Ads) as sorted (code, employee) pairs, read once per request."""
    from .models import AdsCodeAlias
    from .request_memo import remember
    import uuid
    try:
        team = str(uuid.UUID(str(team)))
    except ValueError:
        return []  # not a Team UUID: no code table
    def read():
        table = {code: str(employee) for code, employee in AdsCodeAlias.objects.filter(team_uuid=team).values_list('code', 'employee_uuid')}
        # ADR-0118: a fixed typo belongs to whoever owns the right code (and to nobody while the right code has none).
        from .ads_code_fix import fixes
        table.update({wrong: table[right] for wrong, right in fixes(team).items() if right in table and wrong not in table})
        return sorted(table.items())
    return remember(('team-code-owners', team), read)


def code_fixes_key(team):
    """ADR-0118: a fixed typo changes the conversion even when the right code has no person yet."""
    from .ads_code_fix import fixes
    return sorted(fixes(team).items())


def converted(team, start, end, refs, override=None, include_traces=True, nonzero_only=False, account_uuid=None, include_unassigned=False):
    # ADR-0112: typed costs are added after the conversion cache, so an add/edit/delete shows at once.
    from .manual_ad_cost import apply
    return apply(team, start, end, refs, _converted(team, start, end, refs, override, include_traces, nonzero_only,
                 account_uuid, include_unassigned), include_traces, account_uuid)


def _converted(team, start, end, refs, override=None, include_traces=True, nonzero_only=False, account_uuid=None, include_unassigned=False, *, _captured=None, _rows=None, _skip_lookup=False):
    if _captured is not None:
        accounts,covers,policies,signature = _captured[:4]
    else:
        # Same consistent snapshot within one report request: read the sources once.
        from .request_memo import remember
        accounts,covers,policies,signature = remember(('cpqc-sources', str(team), str(start), str(end)),
                                                      lambda: sources(team,start,end))
        accounts,covers,policies = list(accounts),list(covers),list(policies)
    if account_uuid:
        accounts = [a for a in accounts if str(a.pk) == account_uuid]
        covers = [c for c in covers if str(c.account_id) == account_uuid]
    # Immutable publication signature includes employee overlays. Cache only the
    # conversion, not authorization or mutable order/revenue data.
    from django.conf import settings
    from django.core.cache import cache
    cache_key = None
    if override is None and getattr(settings, 'CRM_REPORT_CACHE_ENABLED', False):
        basis = [signature, str(start), str(end), [(str(e['uuid']), e.get('code') or '') for e in refs], include_traces, nonzero_only,
                 account_uuid, include_unassigned, team_code_owners(team), code_fixes_key(team)]
        prefix = 'cpqc-day:v6:' if _captured is not None else 'cpqc-conversion:v8:'
        cache_key = prefix + hashlib.sha256(json.dumps(basis, sort_keys=True, default=str).encode()).hexdigest()
        try:
            cached = None if _skip_lookup else cache.get(cache_key)
            if cached is not None:
                import pickle, zlib
                return pickle.loads(zlib.decompress(cached))
        except Exception:
            pass
    from .employee_cpqc import overlays, scoped_rows
    extra = _captured[4] if _captured is not None else overlays(accounts,start,end,covers)
    period = dates(str(start), str(end))
    if cache_key and len(period) > 1:
        import pickle, zlib
        result, issues, traces = {}, set(), {}
        captured = {day: day_sources(accounts, covers, policies, extra, day) for day in period}
        # Same per-day keys as a single-day call (cpqc-day:v6), fetched in one round trip.
        keys = {day: 'cpqc-day:v6:' + hashlib.sha256(json.dumps(
            [captured[day][3], str(day), str(day), [(str(e['uuid']), e.get('code') or '') for e in refs], include_traces, nonzero_only,
             account_uuid, include_unassigned, team_code_owners(team), code_fixes_key(team)], sort_keys=True, default=str).encode()).hexdigest() for day in period}
        try:
            found = cache.get_many(list(keys.values()))
        except Exception:
            found = {}
        answers = {}
        for day in period:
            try:
                if keys[day] in found:
                    answers[day] = pickle.loads(zlib.decompress(found[keys[day]]))
            except Exception:
                pass
        # Days not in the cache read their snapshot rows in one query instead of one per day.
        missing = [day for day in period if day not in answers]
        by_day = {day: [] for day in missing}
        if missing:
            # The Team and the employee tab of one request read the same snapshot rows.
            from .request_memo import remember
            nonzero = not include_traces or nonzero_only
            snapshot_rows = remember(('cpqc-rows', str(team), str(min(missing)), str(max(missing)), account_uuid, nonzero, signature),
                                     lambda: scoped_rows(covers, extra, min(missing), max(missing), nonzero=nonzero))
            for row in snapshot_rows:
                if row.date in by_day:
                    by_day[row.date].append(row)
        for day in period:
            values, warnings, _, details = answers.get(day) or _converted(team, day, day, refs,
                include_traces=include_traces, nonzero_only=nonzero_only,
                account_uuid=account_uuid, include_unassigned=include_unassigned,
                _captured=captured[day], _rows=by_day[day], _skip_lookup=True)
            result.update(values); issues.update(warnings); traces.update(details)
        answer = result, sorted(issues), signature, traces
        _cache_conversion(cache_key, answer)
        return answer
    if override:policies.append(override)
    cover={(c.account_id,str(c.date)):c for c in covers}
    # Immutable snapshot rows are read only after coverage IDs have been captured.
    raw={}
    rows = _rows if _rows is not None else scoped_rows(covers,extra,start,end,nonzero=not include_traces or nonzero_only)
    for row in rows:
        if (not include_traces or nonzero_only) and not row.spend:continue
        raw.setdefault((row.reset.account_id,str(row.date)),[]).append(row)
    account_map={a.account_id:a for a in accounts}
    owners_of_codes = dict(team_code_owners(team))
    # User 26/11/2026: a row read before HR created the profile never had a person; when its name starts with the ERP
    # code HR gave later (MRE…), it belongs to that person now, like Google. A row held for review (its owner changed,
    # basis review_required) is never re-assigned by name. The Ads code table wins on a clash.
    erp_owners = {}
    for e in refs:
        erp_code = ' '.join(str(e.get('code') or '').upper().split())
        if erp_code:
            erp_owners.setdefault(erp_code, set()).add(str(e['uuid']))
    erp_owners = {c: next(iter(u)) for c, u in erp_owners.items() if len(u) == 1}
    result={};issues=set();traces={}
    # finalized_day(), evaluated once per conversion instead of once per campaign row.
    today = timezone.now().astimezone(ZoneInfo('Asia/Ho_Chi_Minh')).date()
    for day in dates(str(start),str(end)):
        policy=policy_for(policies,day)
        if not policy:
            issues.add('Chưa xác nhận quy tắc CPQC cho một số ngày.');continue
        if getattr(policy,'default',False):
            # ADR-0108: name the currencies still waiting for a rate box instead of a silent gap.
            for currency in sorted({a.currency for a in accounts if a.account_id.startswith('act_')} - {c['currency'] for c in policy.rules['accounts']}):
                issues.add(f'Có tài khoản Facebook tính tiền bằng {currency} chưa có tỷ giá; chi phí của tài khoản đó chưa được tính. CEO/Kế toán nhập tỷ giá {currency} ở ô tỷ giá tháng.')
        configs = [c for c in policy.rules['accounts'] if not account_uuid or c['account_id'] in account_map]
        sums={str(e['uuid']):Decimal(0) for e in refs};valid_sources=0;complete=policy.inventory_complete
        if include_unassigned:
            sums[UNASSIGNED] = Decimal(0)
        day_trace={key:[] for key in sums}; snap=[];seen=set(); window_complete=True; new_codes={}
        for config in configs:
            account=account_map.get(config['account_id']);c=cover.get((account.pk,str(day))) if account else None
            if not c or c.reset.status!='complete' or c.reset.currency!=config['currency']:
                window_complete=False
                complete=False
                if not account or not any(v.account_id==account.pk and v.date==day and v.reset.currency==config['currency'] for v in extra):continue
            else:
                valid_sources+=1;snap.append(str(c.reset_id))
                window_complete = window_complete and bool(c.reset.fetched_at and day <= today)
            for r in raw.get((account.pk,str(day)),[]):
                window_complete = window_complete and bool(r.reset.fetched_at and day <= today)
                if r.reset.currency != config['currency']:complete=False;continue
                snap.append(str(r.reset_id))
                if policy.rules['mode']=='selected' and account.account_id+'/'+r.campaign_id not in policy.rules['campaigns']:continue
                # vit_only: like the accounting Sheet, TEST and mis-named campaigns are not CPQC.
                if policy.rules['mode']=='vit_only' and not is_vit(r.name):continue
                eid = str(r.employee_uuid)
                code = ''
                if r.employee_uuid is None:
                    # User 26/11/2026: a Facebook campaign the fetch could not name follows the Team's Ads code
                    # table (same table as Google), so a new person needs no manual step besides mapping the code.
                    from .ads_code_fix import canonical_code
                    code = canonical_code(team, unknown_code(r.name))  # ADR-0118
                    owner = owners_of_codes.get(code) or (erp_owners.get(code) if r.basis != 'review_required' else None)
                    if owner and owner in sums:
                        eid = owner
                    else:
                        if r.spend:
                            complete=False
                        if not include_unassigned:continue
                        eid = UNASSIGNED
                elif str(r.team_uuid)!=team or eid not in sums:continue
                key=(account.account_id,r.campaign_id,str(day))
                if key in seen:continue
                seen.add(key)
                with localcontext() as ctx:
                    ctx.prec=50;amount=r.spend*Decimal(config['rate']);sums[eid]+=amount
                    if eid == UNASSIGNED and amount:
                        new_codes[code] = new_codes.get(code, Decimal(0)) + amount
                # Aggregate only: never expose unknown campaign names through a report.
                if include_traces and eid != UNASSIGNED:
                    with localcontext() as ctx:
                        ctx.prec = 50
                        cpa = format(r.spend / r.website_leads, 'f') if r.website_leads else None
                    day_trace[eid].append({'account_id':account.account_id,'campaign_id':r.campaign_id,'name':r.name,'spend':str(r.spend),'currency':r.reset.currency,'rate':config['rate'],'amount':format(amount,'f'),'snapshot':str(r.reset_id),'fetched_at':r.reset.fetched_at.isoformat() if r.reset.fetched_at else None,'basis':r.basis,'website_leads':format(r.website_leads,'f') if r.website_leads is not None else None,'leads_available':r.website_leads is not None,'cpa':cpa,'lead_query':r.reset.lead_query})
        if set(account_map) != {c['account_id'] for c in configs}:complete=False
        source_complete = bool(configs) and valid_sources == len(configs) and set(account_map) == {c['account_id'] for c in configs}
        if not source_complete:issues.add('CPQC tạm tính từ nguồn đã lấy thành công; còn thiếu tài khoản hoặc ngày. Không phải tổng đầy đủ; chưa dùng để chốt %CPQC hoặc xếp hạng.')
        elif not complete:issues.add('Đã có dữ liệu các tài khoản cấu hình; danh mục nguồn hoặc nhận diện nhân sự chưa được xác nhận đầy đủ.')
        for eid,amount in sums.items():
            observed = valid_sources or any(str(v.employee_uuid)==eid and v.date==day for v in extra)
            result[(eid,str(day))]={'ad_cost':format(amount,'f') if observed and (amount != 0 or (source_complete and complete)) else None,'cost_complete':complete and source_complete,'cost_sources_complete':source_complete,'policy_uuid':None if getattr(policy,'default',False) else str(policy.pk),'snapshots':sorted(set(snap))}
            result[(eid,str(day))]['cost_window_complete'] = source_complete and window_complete
            traces[(eid,str(day))]=day_trace[eid]
        # Unassigned cost per Ads code ('' = a name without one), for the "Nhân sự mới" rows. Code prefix and
        # amount only, never the campaign names; the keys are not people so every per-person reader skips them.
        for code, amount in new_codes.items():
            traces[(f'{UNASSIGNED}:{code}', str(day))] = [{'amount': format(amount, 'f')}]
    answer = result, sorted(issues), signature, traces
    _cache_conversion(cache_key, answer)
    return answer


def report_cpqc(params,ctx,override=None):
    from .report_snapshot import report_snapshot
    with report_snapshot():
        return _report_cpqc(params,ctx,override)


def _report_cpqc(params,ctx,override=None):
    team=allowed_team(ctx,params.get('team'))
    from .ads_units import selected_unit, unit_people
    # ADR-0096: the GG unit reads the Team's Google Ads costs; the whole Team and FB stay Facebook only.
    unit = selected_unit(ctx, team, params.get('unit'))
    google = unit == 'GG'
    if google:
        from . import google_cost
        accounts = google_cost.team_accounts(team)
        selected_account = identifier(params['account']) if params.get('account') else None
        if selected_account and selected_account not in {str(a.pk) for a in accounts}:
            raise PermissionDenied('Tài khoản quảng cáo ngoài phạm vi được xem.')
    else:
        accounts, selected_account = report_accounts(ctx, team, params.get('account'))
    period=dates(params.get('from'),params.get('to'));start,end=period[0],period[-1]
    # Sheet CHI PHÍ details are never used by the CPQC report (it builds its own product costs).
    sheet=report_sheet(params,ctx,False)
    # ADR-0094: FB = the Team's whole Facebook source (None: no narrowing); ADR-0096: GG = the Team's whole Google source.
    unit_members=None if google else unit_people(ctx,team,params.get('unit'))
    # A changed roster must not remove already published costs from a Team.
    # Retain the recorded identity; never reassign money to today's employee.
    if (ctx.get('team_read_access') or ctx['role'] in {'ceo','leader','rewards_reader'}) and not params.get('employee') and unit_members is None and not google:
        present = {p['employee_uuid'] for p in sheet['groups']['employee_uuid']}
        # Same rows as joining the coverage table, but as EXISTS limited to the period:
        # the join made Postgres re-scan each day's snapshots per coverage row (~3-4 s).
        covered = CampaignCoverage.objects.filter(reset_id=OuterRef('reset_id'), account_id=OuterRef('reset__account_id'),
            date=OuterRef('date'), date__range=(start,end))
        historical = CampaignDay.objects.filter(team_uuid=team, employee_uuid__isnull=False,
            date__range=(start,end), reset__status='complete',
            reset__account__connection__team_uuid=team).filter(Exists(covered)).exclude(spend=0).values(
                'employee_uuid','employee_name','employee_code').distinct()
        for row in historical:
            eid = str(row['employee_uuid'])
            if eid in present:continue
            present.add(eid)
            person = {'key':f'{team}/{eid}','employee_uuid':eid,'team_uuid':team,
                      'name':row['employee_name'] or 'Nhân sự trong lịch sử','employee_code':row['employee_code']}
            sheet['groups']['employee_uuid'].append(person)
            sheet['groups']['employee_date'].extend({**person,'date':str(day),'value':None,'count':None,'ad_cost':None} for day in period)
    refs=[e for e in ctx.get('performance_employees',ctx['employees']) if e['team_uuid']==team]
    if unit_members is not None:
        for key in ('employee_uuid','employee_date'):
            sheet['groups'][key]=[r for r in sheet['groups'][key] if str(r.get('employee_uuid')) in unit_members]
        refs=[e for e in refs if str(e['uuid']) in unit_members]
    former={str(e['uuid']):e for e in ctx.get('former_employees',[]) if e.get('team_uuid')==team}
    if google:
        refs=refs+[e for e in former.values() if e['uuid'] not in {r['uuid'] for r in refs}]
    known={e['uuid'] for e in refs}
    refs += [{'uuid':p['employee_uuid']} for p in sheet['groups']['employee_uuid'] if p['employee_uuid'] not in known]
    product_view = params.get('view') == 'product_day'
    # Product costs need spending traces, not the zero-spend campaign inventory.
    # Coverage still determines confirmed zero versus missing data independently.
    show_unassigned = (ctx.get('team_read_access') or ctx['role'] in {'ceo', 'leader', 'rewards_reader'}) and not params.get('employee') and unit_members is None
    by_code = {}  # user 26/11/2026: each unmapped Ads code becomes its own "Nhân sự mới" row (GG and FB)
    if google:
        costs,issues,signature,traces=google_cost.converted(ctx,team,start,end,refs,include_traces=product_view,nonzero_only=product_view,account_uuid=selected_account,include_unassigned=show_unassigned,by_code=by_code)
    else:
        costs,issues,signature,traces=converted(team,start,end,refs,override,include_traces=product_view,nonzero_only=product_view,account_uuid=selected_account,include_unassigned=show_unassigned)
        for (key, day), rows in (traces.items() if isinstance(traces, dict) else ()):
            if str(key).startswith(UNASSIGNED + ':') and rows:
                by_code[(key.split(':', 1)[1], day)] = Decimal(rows[0]['amount'])
    # Owners found by campaign code (GG), or for FB by the Team's Ads code table (26/11/2026), but missing from the
    # Sheet roster still get their row. FB adds only code-table owners and only in the whole-Team view, so a person
    # hidden on purpose (own-row viewers, employee filter) stays hidden.
    present = {p['employee_uuid'] for p in sheet['groups']['employee_uuid']}
    named = {str(e['uuid']): e for e in list(ctx.get('performance_employees', ctx['employees'])) + list(former.values())}
    spenders = {eid for (eid, _), data in costs.items() if eid != UNASSIGNED and Decimal(data.get('ad_cost') or '0') != 0}
    if not google:
        # 26/11/2026: also the Team's ERP people named by their MRE code (a late join day hides them from the roster).
        spenders &= ({owner for _, owner in team_code_owners(team)} | {str(e['uuid']) for e in refs if e.get('code')}) if show_unassigned else set()
    for eid in sorted(spenders - present):
        person = {'key':f'{team}/{eid}','employee_uuid':eid,'team_uuid':team,
                  'name':named.get(eid, {}).get('name') or 'Nhân sự trong lịch sử','employee_code':named.get(eid, {}).get('code', '')}
        sheet['groups']['employee_uuid'].append(person)
        sheet['groups']['employee_date'].extend({**person,'date':str(day),'value':None,'count':None,'ad_cost':None} for day in period)
    if unit:
        # User 19/11/2026 (third reminder): GG people go to the GG table, FB people to the FB table; a split
        # Team's two tables never list each other's staff. Someone with cost in this unit always stays.
        # User 01/12/2026 (ADR-0094): so does someone with an order of this platform (their sales of the other
        # platform are counted in the other table, see webcake_reporting.apply_report_sales).
        from .ads_units import title_people, unit_sellers
        google_staff = title_people(ctx, team, 'GG')
        spenders = {eid for (eid, _), data in costs.items() if eid != UNASSIGNED and Decimal(data.get('ad_cost') or '0') != 0}
        spenders |= unit_sellers(ctx, team, unit, period)
        keep = (lambda eid: eid in google_staff or eid in spenders) if google else (lambda eid: eid not in google_staff or eid in spenders)
        for key in ('employee_uuid', 'employee_date'):
            sheet['groups'][key] = [r for r in sheet['groups'][key] if keep(str(r.get('employee_uuid')))]
    daily=[]
    for row in sheet['groups']['employee_date']:
        data=costs.get((row['employee_uuid'],row['date']),{'ad_cost':None,'cost_complete':False})
        from .report_ratios import daily_ratio_available
        cell = {**row, **data, 'ratio_scope': 'configured_sources',
                'ratio_scope_mismatch': bool(selected_account)}
        cell['ratio_applicable'] = daily_ratio_available(cell)
        daily.append(cell)
    people=[{k:p[k] for k in ('key','team_uuid','employee_uuid','name','employee_code')} for p in sheet['groups']['employee_uuid']]
    for p in people:  # plan approved 20/11/2026: a former person keeps their row, labelled
        gone = former.get(str(p.get('employee_uuid')))
        if gone:
            day = gone.get('left_on')
            p['name'] = f"{gone.get('name') or p['name']} · đã nghỉ{' ' + day[8:10] + '/' + day[5:7] if day else ''}"
            p['former'] = True
    unassigned = [costs.get((UNASSIGNED,str(day)),{}) for day in period]
    if show_unassigned and any(Decimal(r.get('ad_cost') or '0') != 0 for r in unassigned):
        rest = {str(day): r.get('ad_cost') for day, r in zip(period, unassigned)}
        if by_code:
            # User 26/11/2026: a campaign code nobody is mapped to yet is a new person: one row per code,
            # with the day it started, so the Leader can pick the ERP person. The rows add up to the old total.
            # A code that is already someone's ERP or Ads code is not a new person: its campaigns lost their owner
            # for another reason and stay in "Chưa phân bổ" (never re-assigned by name).
            known = {' '.join(str(e.get('code') or '').upper().split()) for e in
                     list(ctx.get('performance_employees', ctx['employees'])) + list(ctx.get('former_employees', []))}
            known |= {code for code, _ in team_code_owners(team)}
            codes = sorted({c for c, _ in by_code if c and c not in known}, key=lambda c: (min(d for k, d in by_code if k == c), c))
            from .ads_code_fix import fixes
            for code in codes:
                days = {d: v for (k, d), v in by_code.items() if k == code}
                from .ads_code_fix import code_person
                # ADR-0122: the row carries the code's stand-in person, so orders counted under the code land here.
                person = {'key':f'{team}/{UNASSIGNED}:{code}', 'team_uuid':team, 'employee_uuid':code_person(team, code),
                          'name':f'Nhân sự mới · {code}', 'employee_code':'', 'new_code':code, 'new_since':min(days),
                          # ADR-0118: typos fixed to this code (shown with an undo on the row).
                          'fixed_from':sorted(w for w, r in fixes(team).items() if r == code)}
                people.append(person)
                for day in period:
                    amount = days.get(str(day))
                    daily.append({**person, 'date':str(day), 'count':None, 'value':None,
                                  'ad_cost':format(amount,'f') if amount is not None else None,
                                  'cost_complete':False, 'ratio_applicable':False})
                    if amount is not None and rest.get(str(day)) is not None:
                        rest[str(day)] = format(Decimal(rest[str(day)]) - amount, 'f')
        if any(Decimal(v or '0') != 0 for v in rest.values()):
            person = {'key':f'{team}/{UNASSIGNED}', 'team_uuid':team, 'employee_uuid':None,
                      'name':'Chưa phân bổ', 'employee_code':''}
            people.append(person)
            for day, data in zip(period, unassigned):
                daily.append({**person, **data, 'date':str(day), 'count':None, 'value':None,
                              'ad_cost':rest[str(day)] if Decimal(rest[str(day)] or '0') != 0 else None,
                              'cost_complete':False, 'ratio_applicable':False})
    if (ctx.get('team_read_access') or ctx['role'] in {'ceo', 'leader', 'rewards_reader'}) and not params.get('employee'):
        # ADR-0122 (user 02/12/2026): orders counted under a code nobody holds get the code's "Nhân sự mới" row even
        # with no cost yet (and in a GG/FB unit table, where the cost rows are not split by code).
        from .ads_code_fix import unowned_code_sales, fixes as code_fixes
        have = {p.get('new_code') for p in people if p.get('new_code')}
        for code, stand_in, since in unowned_code_sales(team, period):
            if code in have:
                continue
            person = {'key':f'{team}/{UNASSIGNED}:{code}', 'team_uuid':team, 'employee_uuid':stand_in,
                      'name':f'Nhân sự mới · {code}', 'employee_code':'', 'new_code':code, 'new_since':since,
                      'fixed_from':sorted(w for w, r in code_fixes(team).items() if r == code)}
            people.append(person)
            for day in period:
                daily.append({**person, 'date':str(day), 'count':None, 'value':None, 'ad_cost':None,
                              'cost_complete':False, 'ratio_applicable':False})
    result=summarize_report(daily,people,period,{team:True},'facebook_sheet')
    result['issues']=issues;result['source_signature']=signature
    account_ids = {str(a.pk): (a.customer_id if google else a.account_id) for a in accounts}
    result['accounts']=[{'uuid':str(a.pk),'account_id':account_ids[str(a.pk)],'name':a.name} for a in accounts]
    result['selected_account']=selected_account
    if show_unassigned:
        result['unassigned_ad_cost'] = format(sum((Decimal(r.get('ad_cost') or '0') for r in unassigned),Decimal(0)),'f')
    result['definitions']=('CPQC Google (khối GG) = chi phí campaign Google hợp lệ × tỷ giá đã xác nhận cho từng tài khoản; gán nhân sự theo mã đầu tên campaign. Chưa cộng vào tổng Team và xếp hạng.'
                           if google else 'CPQC Facebook = chi phí campaign hợp lệ × tỷ giá đã xác nhận; số đơn/doanh số từ Sheet. Không cộng CPQC Sheet. Phạm vi Facebook, chưa gồm nguồn quảng cáo khác.')
    result['cost_source'] = 'google' if google else 'facebook'
    if product_view:
        visible_ids = {p['employee_uuid'] for p in people if p['employee_uuid']}
        if google and show_unassigned:
            visible_ids.add(UNASSIGNED)  # ADR-0096: unrecognised Google campaigns stay visible as "Chưa phân bổ"
        # Product labels are campaign-derived: Ads may inspect only their own labels.
        if (ctx['role'] == 'ads' and not ctx.get('team_read_access')):
            if params.get('employee') and params['employee'] != ctx['employee_uuid']:
                raise PermissionDenied('Chỉ xem sản phẩm của chính mình.')
            visible_ids &= {ctx['employee_uuid']}
        result['product_costs'] = product_costs(period, costs, traces, visible_ids, team, {account_ids[str(a.pk)]: a.name for a in accounts})
        if show_unassigned:
            result['product_costs']['unassigned_ad_cost'] = result['unassigned_ad_cost']
        names = {p['employee_uuid']: p for p in people}
        names[UNASSIGNED] = {'employee_code': '', 'name': 'Chưa phân bổ'}
        unknown = set()
        for row in result['product_costs']['details']:
            if row['employee_uuid'] == UNASSIGNED and 'unrecognized_code' in row:
                # A campaign of someone not (yet) in ERP, or a name that breaks the CODE - … rule.
                code = row['unrecognized_code']
                unknown |= {code} if code else set()
                row['employee_code'], row['employee_name'] = '', f'Chưa nhận diện · {code}' if code else 'Chưa nhận diện · tên sai quy tắc'
                continue
            person = names[row['employee_uuid']]
            row['employee_code'] = person['employee_code']
            row['employee_name'] = person['name']
        if google:
            result['product_costs']['unrecognized_codes'] = sorted(unknown)
    from .webcake_reporting import apply_report_sales
    result = apply_report_sales(result, params, ctx, period, team)
    from .sheet_history import apply as apply_history
    return apply_history(result, sheet, params, team, period)


def campaign_product(name):
    """Conservative grouping, not a canonical Product mapping or spelling correction."""
    match = re.fullmatch(r'[^\s-]+\s*-\s*(?:VIT|TEST)\s*-\s*(.+)', name.strip(), re.I)
    if not match:
        return 'Chưa xác định sản phẩm'
    body = match[1]
    boundary = re.search(r'\s*-\s*\[AD[^\]]+\]', body, re.I)
    if boundary:
        body = body[:boundary.start()]
    elif '-' in body or '[' in body or ']' in body:
        return 'Chưa xác định sản phẩm'
    return ' '.join(body.split()).upper() or 'Chưa xác định sản phẩm'


def product_costs(period, costs, traces, visible_ids, team=None, account_names=None):
    from .product_mapping import load_catalog, resolve_campaign
    catalog = load_catalog(team) if team else []
    amounts = {}
    details = {}
    references = {}
    resolved_names = {}
    manual = {}
    for (eid, day), rows in traces.items():
        if eid not in visible_ids:
            continue
        for row in rows:
            if row.get('manual'):
                # ADR-0112: a typed row names its product; one detail row per typed row (editable on its own).
                product = row['product']
                key = (product, day)
                with localcontext() as ctx:
                    ctx.prec = 50
                    amounts[key] = amounts.get(key, Decimal(0)) + Decimal(row['amount'])
                manual[(day, product, eid, row['manual_uuid'])] = row
                continue
            google = row.get('platform') == 'google'
            if (google, row['name']) not in resolved_names:
                if google:
                    from .google_cost import product_reference
                    resolved_names[(google, row['name'])] = product_reference(row['name'], catalog)
                else:
                    resolved_names[(google, row['name'])] = resolve_campaign(row['name'], catalog)
            reference = resolved_names[(google, row['name'])]
            product = reference['name'] if catalog or google else campaign_product(row['name'])
            references[product] = reference['product_uuid']
            key = (product, day)
            with localcontext() as ctx:
                ctx.prec = 50
                amounts[key] = amounts.get(key, Decimal(0)) + Decimal(row['amount'])
                # Preserve different source currencies/rates rather than invent a blended rate.
                if Decimal(row['amount']) != 0:
                    # ADR-0096: unrecognised Google rows keep the code their campaign name starts with.
                    detail_key = (day, product, eid, row['currency'], row['rate'], row['account_id']) + ((row['unknown_code'],) if 'unknown_code' in row else ())
                    amount, spend = details.get(detail_key, (Decimal(0), Decimal(0)))
                    details[detail_key] = (amount + Decimal(row['amount']), spend + Decimal(row['spend']))
    days = []
    for day in map(str, period):
        cells = [costs.get((eid, day), {}) for eid in visible_ids]
        known = [Decimal(c['ad_cost']) for c in cells if c.get('ad_cost') is not None]
        with localcontext() as ctx:
            ctx.prec = 50
            total = format(sum(known, Decimal(0)), 'f') if known else None
        days.append({'date': day, 'ad_cost': total,
                     'complete': bool(cells) and all(c.get('cost_complete', False) for c in cells)})
    rows = []
    for name in sorted({key[0] for key in amounts}):
        daily = []
        for day in days:
            value = amounts.get((name, day['date']))
            if value is None and day['complete']:
                value = Decimal(0)
            # A zero observed in incomplete sources does not prove a zero total.
            if value == 0 and not day['complete']:
                value = None
            daily.append({'date': day['date'], 'ad_cost': format(value, 'f') if value is not None else None})
        with localcontext() as ctx:
            ctx.prec = 50
            known = [Decimal(d['ad_cost']) for d in daily if d['ad_cost'] is not None]
            total = format(sum(known, Decimal(0)), 'f') if known else None
        rows.append({'name': name, 'product_uuid': references.get(name), 'ad_cost': total, 'days': daily})
    with localcontext() as ctx:
        ctx.prec = 50
        known = [Decimal(d['ad_cost']) for d in days if d['ad_cost'] is not None]
        total = format(sum(known, Decimal(0)), 'f') if known else None
    detail_rows = [{'date': key[0], 'product': key[1], 'product_uuid': references.get(key[1]), 'employee_uuid': key[2],
                    'currency': key[3], 'rate': key[4], 'ad_cost': format(amount, 'f'), 'note': 'AGENCY',
                    'ads_spend': format(spend, 'f'), 'account_name': (account_names or {}).get(key[5], ''),
                    **({'unrecognized_code': key[6]} if len(key) > 6 else {}),
                    'source_row': hashlib.sha256(json.dumps(list(key)).encode()).hexdigest()[:24]}
                   for key, (amount, spend) in sorted(details.items())]
    detail_rows += [{'date': day, 'product': product, 'product_uuid': references.get(product), 'employee_uuid': eid,
                     'currency': r['currency'], 'rate': r['rate'], 'ad_cost': r['amount'], 'note': r['note'],
                     'ads_spend': r['spend'], 'account_name': r['account_label'], 'manual': True, 'manual_uuid': uuid,
                     'created_by': r['created_by'], 'version': r['version'], 'source_row': 'manual:' + uuid}
                    for (day, product, eid, uuid), r in sorted(manual.items())]
    detail_rows.sort(key=lambda r: (r['date'], r['product'], str(r['employee_uuid'])))
    return {'rows': rows, 'days': days, 'ad_cost': total, 'details': detail_rows,
            'complete': bool(days) and all(d['complete'] for d in days)}


class PolicyView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self,request):
        if request.auth['role']!='ceo':raise PermissionDenied()
        team=allowed_team(request.auth,request.query_params.get('team'))
        accounts=CampaignAccount.objects.filter(connection__team_uuid=team,available=True).order_by('name')
        history=CpqcPolicy.objects.filter(team_uuid=team,committed_at__isnull=False).order_by('-committed_at')[:30]
        return Response({'accounts':[{'account_id':a.account_id,'name':a.name,'currency':a.currency,'timezone':a.timezone} for a in accounts], 'history':[{'uuid':str(p.pk),'from':str(p.date_from),'to':str(p.date_to),'rules':p.rules,'evidence':p.evidence,'committed_at':p.committed_at} for p in history]})

    @extend_schema(request=OpenApiTypes.OBJECT,responses=OpenApiTypes.OBJECT)
    def post(self,request):
        if request.auth['role']!='ceo':raise PermissionDenied()
        data=request.data
        if not isinstance(data,dict) or set(data)-{'team','from','to','rules','evidence','inventory_complete'}:raise ValidationError('Trường cấu hình không hợp lệ.')
        team=allowed_team(request.auth,data.get('team'));period=dates(data.get('from'),data.get('to'))
        evidence=data.get('evidence','')
        if not isinstance(evidence,str) or not 10<=len(evidence.strip())<=2000:raise ValidationError('Ghi căn cứ tỷ giá, quy tắc lọc và phạm vi tài khoản (10–2000 ký tự).')
        if not isinstance(data.get('inventory_complete'),bool):raise ValidationError('Xác nhận rõ phạm vi nguồn.')
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            list(CampaignConnection.objects.select_for_update().filter(team_uuid=team))
            accounts,covers,_,signature=sources(team,period[0],period[-1])
            rules=rules_input(data.get('rules',{}),accounts)
            if rules['mode']=='selected':
                known=set(CampaignDay.objects.filter(reset_id__in=[c.reset_id for c in covers],date__range=(period[0],period[-1])).values_list('reset__account__account_id','campaign_id'))
                if any(tuple(key.split('/')) not in known for key in rules['campaigns']):
                    raise ValidationError('Campaign chưa có trong snapshot của kỳ; lấy đủ nguồn và kiểm tra mã trước.')
            draft=CpqcPolicy(team_uuid=team,actor_uuid=request.auth['employee_uuid'],date_from=period[0],date_to=period[-1],rules=rules,evidence=evidence.strip(),inventory_complete=data['inventory_complete'],baseline=signature)
            before=report_cpqc(data,request.auth);after=report_cpqc(data,request.auth,draft)
            sheet=report_sheet(data,request.auth)
            draft.preview={'before':before['metrics'],'after':after['metrics'],'sheet':sheet['metrics'],'issues':after['issues'],'people':after['groups']['employee_uuid']}
            original={p['key']:p.get('ad_cost') for p in sheet['groups']['employee_uuid']}
            for person in draft.preview['people']:
                person['sheet_ad_cost']=original.get(person['key'])
                with localcontext() as ctx:
                    ctx.prec=50
                    person['difference']=str(Decimal(person['ad_cost'])-Decimal(person['sheet_ad_cost'])) if person['ad_cost'] is not None and person['sheet_ad_cost'] is not None else None
            draft.save()
        return Response({'uuid':str(draft.pk),**draft.preview},status=201)


class PolicyCommitView(APIView):
    @extend_schema(request=OpenApiTypes.OBJECT,responses=OpenApiTypes.OBJECT)
    def post(self,request,uuid):
        if request.auth['role']!='ceo':raise PermissionDenied()
        with transaction.atomic():
            WriteLock.objects.get_or_create(pk=1)
            WriteLock.objects.select_for_update().get(pk=1)
            p=CpqcPolicy.objects.filter(pk=uuid).first()
            if not p:raise NotFound()
            team=allowed_team(request.auth,str(p.team_uuid))
            if str(p.actor_uuid)!=request.auth['employee_uuid']:raise PermissionDenied()
            list(CampaignConnection.objects.select_for_update().filter(team_uuid=team))
            p=CpqcPolicy.objects.select_for_update().get(pk=uuid)
            if p.committed_at:return Response({'uuid':str(p.pk),'committed_at':p.committed_at})
            if not isinstance(request.data,dict) or set(request.data)!={'confirmed'} or request.data.get('confirmed') is not True:raise ValidationError('Cần xác nhận căn cứ tính và chênh lệch.')
            if sources(team,p.date_from,p.date_to)[3]!=p.baseline:return Response({'detail':'Nguồn hoặc quy tắc đã thay đổi. Xem trước lại.'},status=409)
            p.committed_at=timezone.now();p.save(update_fields=['committed_at'])
            from .report_publication import record_publication
            record_publication('policy', p.pk, p.date_from, p.date_to)
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'],action='cpqc.policy.publish',kind='cpqc',object_uuid=p.pk,before={},after={'policy_uuid':str(p.pk)})
        return Response({'uuid':str(p.pk),'committed_at':p.committed_at})


class TraceView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT, description='Campaign traces sorted by CPQC descending; positive spend only. Rows include nullable decimal-string website_leads and cpa, boolean leads_available and lead_query attribution metadata. Old snapshots retain null leads. currencies lists source currencies across all pages.')
    def get(self,request):
        ctx=request.auth
        if ctx['role']=='accountant' and not ctx.get('team_read_access'):raise PermissionDenied()
        team=allowed_team(ctx,request.query_params.get('team'));eid=identifier(request.query_params.get('employee'))
        refs=[e for e in ctx.get('performance_employees',ctx['employees']) if e['team_uuid']==team]
        from .ads_units import selected_unit
        # ADR-0096: a GG unit cell is Google spend; its detail lists the stored Google campaigns.
        google=selected_unit(ctx,team,request.query_params.get('unit'))=='GG'
        if google:  # people who left keep the Google costs of the days they ran, as in the GG table
            refs=refs+[e for e in ctx.get('former_employees',[]) if e.get('team_uuid')==team and e['uuid'] not in {r['uuid'] for r in refs}]
        if eid not in {e['uuid'] for e in refs} or ((ctx['role']=='ads' and not ctx.get('team_read_access')) and eid!=ctx['employee_uuid']):raise PermissionDenied()
        day=request.query_params.get('date');period=dates(day,day)
        if google:
            from .google_trace import trace
            try: page=int(request.query_params.get('page','1')); assert page>0
            except (ValueError,AssertionError):raise ValidationError('Trang không hợp lệ.') from None
            account=identifier(request.query_params['account']) if request.query_params.get('account') else None
            return Response(trace(ctx,team,eid,period[0],refs,account,page))
        readable_accounts, selected_account = report_accounts(ctx, team, request.query_params.get('account'))
        from .sheet_history import POLICY as HISTORY_POLICY
        from .models import SheetDay
        if SheetDay.objects.filter(team_uuid=team,date=day,batch__result__history_policy=HISTORY_POLICY).exists():
            historical=report_cpqc({'team':team,'employee':eid,'from':day,'to':day,
                                   **({'account':selected_account} if selected_account else {})},ctx)
            cell=next((r for r in historical['groups']['employee_date'] if r['employee_uuid']==eid),{})
            return Response({'can_refresh':False,'refresh_unavailable_reason':'Ngày này dùng nguồn lịch sử đã chốt.','source_status':None,'date':day,'employee_uuid':eid,
                'calculation':{'ad_cost':cell.get('ad_cost'),'cost_complete':cell.get('cost_complete',False),'policy_uuid':cell.get('version')},
                'source':'sheet_history','rows':[],'count':0,'page':1,'currencies':[],
                'issues':['Số lịch sử đã đối chiếu từ Sheet; không phải tổng campaign Facebook của ngày này.']})
        from .report_snapshot import report_snapshot
        from .cpqc_trace_status import source_status, refresh_permission
        with report_snapshot():
            result,issues,_,traces=converted(team,period[0],period[0],refs,nonzero_only=True,account_uuid=selected_account)
            provenance=source_status(team,eid,period[0],readable_accounts,selected_account)
        try: page=int(request.query_params.get('page','1')); assert page>0
        except (ValueError,AssertionError):raise ValidationError('Trang không hợp lệ.') from None
        rows=[row for row in traces.get((eid,day),[]) if Decimal(row['spend']) > 0]
        rows.sort(key=lambda row: (-Decimal(row['amount']), row['account_id'], row['campaign_id']))
        can_refresh,reason = refresh_permission(ctx,team,period[0])
        return Response({'can_refresh':can_refresh,'refresh_unavailable_reason':reason,'source_status':provenance,'date':day,'employee_uuid':eid,'calculation':result.get((eid,day)),'rows':rows[(page-1)*50:page*50],'count':len(rows),'page':page,'issues':issues,'currencies':sorted({r['currency'] for r in rows})})
