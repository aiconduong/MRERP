"""Scoped, read-only cost ledger over the same published snapshots as CPQC."""
import hashlib
import json
from decimal import Decimal, localcontext

from .report_snapshot import report_snapshot
from .report_cache import cached_report
from django.db.models import F, Max, Q
from django.utils import timezone
from drf_spectacular.utils import extend_schema, OpenApiParameter, OpenApiTypes
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.response import Response

from .campaigns import CampaignView, allowed_team, identifier
from .cpqc import converted, campaign_product, sources, historical_accounts
from .models import CampaignAccount, CampaignCoverage, CampaignDay, EmployeeCampaignCoverage
from .sheet_metrics import dates


class CostDetailsView(CampaignView):
    @extend_schema(parameters=[OpenApiParameter(n, OpenApiTypes.STR, required=n == 'team') for n in
        ('team', 'from', 'to', 'employee', 'account', 'product', 'search', 'unassigned', 'page', 'row', 'signature')],
        responses=OpenApiTypes.OBJECT,
        description='Published cost ledger; totals cover all filtered rows. row/signature returns scoped campaign provenance; stale signature returns 409.')
    @cached_report(ttl=60)
    def get(self, request):
        with report_snapshot(), localcontext() as decimal_context:
            decimal_context.prec = 50
            return Response(self.read(request))

    def read(self, request):
        q, ctx = request.query_params, request.auth
        team = allowed_team(ctx, q.get('team'))
        refs = [e for e in ctx.get('performance_employees', ctx['employees']) if e['team_uuid'] == team]
        if (ctx['role'] == 'ads' and not ctx.get('team_read_access')):
            refs = [e for e in refs if e['uuid'] == ctx['employee_uuid']]
        from .ads_units import unit_people
        # ADR-0094: FB is the Team's whole Facebook source; GG (no Google cost source yet) is empty.
        unit_members = unit_people(ctx, team, q.get('unit'))
        people = {e['uuid']: e for e in refs}
        employee = identifier(q['employee']) if q.get('employee') else None
        if employee and employee not in people:
            raise PermissionDenied()
        if unit_members is not None:
            people, refs = {}, []
        unassigned = q.get('unassigned', '0')
        if unassigned not in ('0', '1'):
            raise ValidationError('Bộ lọc nhân sự không hợp lệ.')
        if unassigned == '1' and ctx['role'] != 'ceo':
            raise PermissionDenied()
        current = CampaignDay.objects.filter(
            reset__account__connection__team_uuid=team,
            reset__status='complete', reset__campaigncoverage__date=F('date'),
            reset__campaigncoverage__account=F('reset__account_id'))
        if unassigned == '1':
            current = current.filter(employee_uuid__isnull=True)
        else:
            current = current.filter(team_uuid=team, employee_uuid__in=people)
        if unit_members is not None:
            current = current.none()
        account_query = historical_accounts(team)
        if (ctx['role'] == 'ads' and not ctx.get('team_read_access')) or unassigned == '1':
            permitted = Q(pk__in=current.values('reset__account_id'))
            if unassigned != '1':
                permitted |= Q(pk__in=EmployeeCampaignCoverage.objects.filter(employee_uuid=ctx['employee_uuid'], reset__status='complete').values('account_id'))
            account_query = account_query.filter(permitted)
        allowed_accounts = {str(a.pk): a for a in account_query.select_related('connection')}
        account_id = identifier(q['account']) if q.get('account') else None
        if account_id and account_id not in allowed_accounts:
            raise PermissionDenied()
        if bool(q.get('from')) != bool(q.get('to')):
            raise ValidationError('Chọn đủ ngày bắt đầu và kết thúc.')
        if q.get('from'):
            period = dates(q['from'], q['to'])
        else:
            latest = (current.aggregate(day=Max('date'))['day'] if (ctx['role'] == 'ads' and not ctx.get('team_read_access')) or unassigned == '1' else
                      CampaignCoverage.objects.filter(account_id__in=allowed_accounts, reset__status='complete').aggregate(day=Max('date'))['day'])
            if unassigned != '1':
                extra_dates = EmployeeCampaignCoverage.objects.filter(account_id__in=allowed_accounts, reset__status='complete', employee_uuid__in=people)
                overlay_day = extra_dates.aggregate(day=Max('date'))['day']
                latest = max(filter(None, (latest, overlay_day)), default=None)
            end = latest or timezone.localdate()
            period = dates(str(end.replace(day=1)), str(end))
        from .history_access import window, validate
        bounds = window(ctx)
        if not q.get('from') and bounds['min'] and str(period[0]) < bounds['min']:
            period = dates(bounds['current_month']+'-01', bounds['max'])
        validate(ctx, {'from': str(period[0]), 'to': str(period[-1])})
        start, end = period[0], period[-1]
        costs, issues, signature, traces = converted(team, start, end, refs, nonzero_only=True)
        if q.get('row') and q.get('signature') != signature:
            from rest_framework.exceptions import APIException
            error = APIException('Nguồn đã thay đổi. Đóng chi tiết và tải lại bảng.')
            error.status_code = 409
            raise error
        trace_index = {(eid, day, t['account_id'], t['campaign_id'], t['snapshot']): t
                       for (eid, day), entries in traces.items() for t in entries if not t.get('manual')}
        _, covers, _, _ = sources(team, start, end)
        cover_map = {(str(c.account_id), str(c.date)): c for c in covers if c.reset.status == 'complete'}
        # Old full-catalog snapshots contain hundreds of thousands of zero rows.
        # The cost ledger needs only spend; coverage, not synthetic inventory, proves zero.
        from .employee_cpqc import overlays, scoped_rows
        accounts = list(allowed_accounts.values())
        extra = overlays(accounts, start, end, covers)
        from .cpqc import day_sources
        from . import snapshot_cache
        groups, products = {}, set()
        search = q.get('search', '').strip().casefold()
        account_labels = [(str(a.pk), a.name, a.currency, a.timezone) for a in accounts]
        reference_labels = [{k: e.get(k) for k in ('uuid', 'name', 'code')} for e in refs]
        for day in period:
            _, day_covers, _, day_signature, day_extra = day_sources(accounts, covers, [], extra, day)
            # Include conversion policy as well as raw coverage. Unknown/unselected
            # campaigns remain visible with their original currency and null CPQC.
            policy_basis = [(key, value['policy_uuid']) for key, value in costs.items() if key[1] == str(day)]
            ledger_key = 'cost-ledger-day:v2:' + hashlib.sha256(json.dumps([
                team, day_signature, policy_basis, reference_labels, account_labels,
                employee, account_id, unassigned, search, q.get('product')], default=str).encode()).hexdigest()
            cached = snapshot_cache.read(ledger_key)
            if cached is None:
                current = scoped_rows(day_covers, day_extra, day, day, nonzero=True)
                day_groups, day_products, seen = {}, set(), set()
                for raw in sorted(current, key=lambda r: (r.date, allowed_accounts[str(r.reset.account_id)].account_id if str(r.reset.account_id) in allowed_accounts else '', r.campaign_id)):
                    account = allowed_accounts.get(str(raw.reset.account_id))
                    if not account or (account_id and str(account.pk) != account_id):
                        continue
                    if unassigned == '1':
                        if raw.employee_uuid is not None:
                            continue
                    elif str(raw.team_uuid) != team or str(raw.employee_uuid) not in people:
                        continue
                    if employee and str(raw.employee_uuid) != employee:
                        continue
                    unique = (account.account_id, raw.campaign_id, str(raw.date))
                    if unique in seen:
                        continue
                    seen.add(unique)
                    product = campaign_product(raw.name)
                    day_products.add(product)
                    if q.get('product') and product != q['product']:
                        continue
                    if search and search not in raw.name.casefold() and search not in raw.campaign_id:
                        continue
                    eid, day = str(raw.employee_uuid) if raw.employee_uuid else None, str(raw.date)
                    trace = trace_index.get((eid, day, account.account_id, raw.campaign_id, str(raw.reset_id)))
                    rate = trace['rate'] if trace else None
                    key = (day, product, eid, str(account.pk), raw.reset.currency, rate)
                    row_id = hashlib.sha256(json.dumps(key).encode()).hexdigest()
                    if row_id not in day_groups:
                        person = people.get(eid, {})
                        day_groups[row_id] = dict(key=row_id, date=day, product=product, employee_uuid=eid,
                            employee_name=person.get('name', raw.employee_name), employee_code=person.get('code', raw.employee_code),
                            account_uuid=str(account.pk), account_id=account.account_id, account_name=account.name,
                            currency=raw.reset.currency, timezone=raw.reset.timezone, rate=rate,
                            spend=Decimal(0), cpqc=Decimal(0) if trace else None, campaigns=[], policies=set(), snapshots=set())
                    group = day_groups[row_id]
                    group['spend'] += raw.spend
                    if trace:
                        group['cpqc'] += Decimal(trace['amount'])
                        group['policies'].add(costs[(eid, day)]['policy_uuid'])
                    group['snapshots'].add(str(raw.reset_id))
                    group['campaigns'].append(dict(campaign_id=raw.campaign_id, name=raw.name, spend=str(raw.spend),
                        cpqc=trace['amount'] if trace else None, snapshot=str(raw.reset_id), basis=raw.basis,
                        fetched_at=raw.reset.fetched_at.isoformat() if raw.reset.fetched_at else None))
                snapshot_cache.write(ledger_key, (day_groups, day_products))
            else:
                day_groups, day_products = cached
            groups.update(day_groups)
            products.update(day_products)
        try:
            page = int(q.get('page', '1'))
            if page < 1:
                raise ValueError()
        except ValueError:
            raise ValidationError('Trang không hợp lệ.') from None
        if q.get('row'):
            row = groups.get(q['row'])
            if not row:
                raise NotFound()
            return dict(results=row['campaigns'][(page-1)*50:page*50], count=len(row['campaigns']), page=page, source_signature=signature)
        total_spend, total_cpqc, converted_count = {}, Decimal(0), 0
        rows = list(groups.values())
        for row in rows:
            total_spend[row['currency']] = total_spend.get(row['currency'], Decimal(0)) + row['spend']
            if row['cpqc'] is not None:
                total_cpqc += row['cpqc']
                converted_count += 1
            row['spend'] = str(row['spend'])
            row['cpqc'] = str(row['cpqc']) if row['cpqc'] is not None else None
            row['campaign_count'] = len(row.pop('campaigns'))
            row['policies'], row['snapshots'] = sorted(row['policies']), sorted(row['snapshots'])
        scoped_accounts = [a for pk, a in allowed_accounts.items() if not account_id or pk == account_id]
        complete_accounts = sum(all((str(a.pk), str(d)) in cover_map for d in period) for a in scoped_accounts)
        complete = bool(scoped_accounts) and complete_accounts == len(scoped_accounts) and not issues and converted_count == len(rows)
        known_values = [Decimal(c['ad_cost']) for (eid, _), c in costs.items()
                        if (not employee or eid == employee) and c['ad_cost'] is not None]
        # A selected policy may legitimately exclude every visible raw campaign.
        # Preserve Statistics' confirmed zero, without inventing a rate for those rows.
        known_zero = unassigned != '1' and ((not rows and complete) or (
            not any(q.get(f) for f in ('account', 'product', 'search')) and
            bool(known_values) and all(v == 0 for v in known_values)))
        return dict(results=rows[(page-1)*50:page*50], count=len(rows), page=page,
            **{'from':str(start), 'to':str(end)}, source_signature=signature,
            totals=dict(spend={k:str(v) for k,v in total_spend.items()}, cpqc=str(total_cpqc) if converted_count or known_zero else None),
            coverage=dict(accounts=len(scoped_accounts), complete_accounts=complete_accounts, complete=complete),
            accounts=[dict(uuid=str(a.pk), name=a.name, account_id=a.account_id) for a in allowed_accounts.values()],
            products=sorted(products))
