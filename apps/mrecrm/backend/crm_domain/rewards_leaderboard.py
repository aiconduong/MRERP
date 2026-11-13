"""Company Ads projection, with no order, customer or campaign source fields."""
import calendar
from datetime import date
from decimal import Decimal, localcontext
from fractions import Fraction
from .report_snapshot import report_snapshot
from django.utils import timezone
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import extend_schema, OpenApiParameter, OpenApiTypes
from .identity import RewardsSessionBridge
from .sheet_metrics import report_sheet, observed_totals
from .cpqc import report_cpqc


class RankingQuery(serializers.Serializer):
    month = serializers.RegexField(r'^\d{4}-\d{2}$', required=False)
    report_source = serializers.ChoiceField(choices=['sheet', 'facebook_sheet'], default='sheet')
    sort = serializers.ChoiceField(choices=['revenue', 'profit', 'ratio'], default='revenue')


def ranking(params, ctx):
    query = RankingQuery(data=params)
    query.is_valid(raise_exception=True)
    values = query.validated_data
    try:
        start = date.fromisoformat(values.get('month', timezone.localdate().strftime('%Y-%m')) + '-01')
    except ValueError:
        raise serializers.ValidationError('Tháng không hợp lệ.') from None
    end = start.replace(day=calendar.monthrange(start.year, start.month)[1])
    source, mode = values['report_source'], values['sort']
    period = {'from': str(start), 'to': str(end)}
    daily = []
    references = {e['uuid']: e for e in ctx['employees']}
    teams = {t['uuid']: t['name'] for t in ctx['teams']}
    # One committed MVCC snapshot across Teams; never wait on source publication.
    with report_snapshot():
        if source == 'sheet':
            reports = [report_sheet(period, ctx)]
        else:
            reports = [report_cpqc({**period, 'team': t}, ctx) for t in teams]
        for report in reports:
            daily.extend(report['groups']['employee_date'])
    grouped = {}
    for row in daily:
        uid = row.get('employee_uuid')
        if uid in references:
            grouped.setdefault(uid, []).append(row)
    from .ads_participation import ads_employee_ids
    allowed = ads_employee_ids(ctx)
    result = []
    with localcontext() as precision:
        precision.prec = 50
        for uid, rows in grouped.items():
            if uid not in allowed:
                continue
            # Do not turn the entire HR roster into Ads participants.
            if not any(r.get('value') is not None or r.get('ad_cost') is not None for r in rows):
                continue
            total, coverage = observed_totals(rows)
            sales = Decimal(total['value']) if total['value'] is not None else None
            cost = Decimal(total['ad_cost']) if total['ad_cost'] is not None else None
            valid = sales is not None and cost is not None and total['ratio_applicable']
            profit = sales - cost if valid else None
            ratio_valid = valid and sales > 0
            ratio = cost / sales * 100 if ratio_valid else None
            score = (Fraction(cost) / Fraction(sales) if ratio_valid else None) if mode == 'ratio' else (Fraction(profit) if valid else None)
            if mode == 'revenue':
                score = Fraction(sales) if sales is not None else None
            contributions = []
            for team in sorted({r['team_uuid'] for r in rows}):
                part_total, _ = observed_totals([r for r in rows if r['team_uuid'] == team])
                if part_total['value'] is None and part_total['ad_cost'] is None:
                    continue
                contributions.append({'team_uuid': team, 'team_name': teams[team],
                                      'sales': part_total['value'], 'ad_cost': part_total['ad_cost']})
            person = references[uid]
            complete = all(v['known'] == v['expected'] for v in coverage.values()) and all(r.get('cost_complete', True) for r in rows)
            result.append({'employee_uuid': uid, 'employee_code': person['code'], 'display_name': person['name'],
                           'teams': contributions, 'sales': total['value'], 'ad_cost': total['ad_cost'],
                           'profit': format(profit, 'f') if valid else None,
                           'ratio': format(ratio.quantize(Decimal('.01')), 'f') if ratio_valid else None,
                           'complete': complete, 'rank': None, '_score': score})
    result.sort(key=lambda r: (r['_score'] is None, (r['_score'] if mode == 'ratio' else -r['_score']) if r['_score'] is not None else 0, r['employee_code'], r['employee_uuid']))
    previous, rank = None, 0
    for row in result:
        score = row.pop('_score')
        if score is not None:
            if rank == 0 or score != previous:
                rank += 1
            row['rank'] = rank
            previous = score
    return {'month': start.strftime('%Y-%m'), 'source': source, 'sort': mode, 'results': result}


class RewardsLeaderboardView(APIView):
    authentication_classes = [RewardsSessionBridge]
    http_method_names = ['get', 'head', 'options']

    @extend_schema(parameters=[OpenApiParameter('month', str), OpenApiParameter('report_source', str, enum=['sheet', 'facebook_sheet']), OpenApiParameter('sort', str, enum=['revenue', 'profit', 'ratio'])], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        return Response(ranking(request.query_params, request.auth))
