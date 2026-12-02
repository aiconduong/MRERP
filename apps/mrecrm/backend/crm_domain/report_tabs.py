"""ADR-0122 (user 02/12/2026, mockup "tab-nhan-su-them-tay"): report tabs a Leader/CEO adds by hand.

The report already has a tab per ERP Ads person. A Team whose Ads staff are not set up in ERP (Malaysia: no Ads job
title) had no tab at all. A Leader/CEO now adds a tab for an Ads code found on the Team's orders (DAT, ML6…) or for
an ERP person of the Team of any job title. Tabs are shared by the whole Team; only CEO and the Team's Leader add or
remove them. A code tab shows that code's counted orders and cost (its "Nhân sự mới" row), or the person now holding
the code once the Leader maps it.
"""
import re
from collections import defaultdict
from datetime import timedelta
from decimal import Decimal, InvalidOperation

from django.db import IntegrityError, transaction
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Audit, ReportTab

CODE = re.compile(r'\w{2,20}')
KINDS = {'code', 'employee'}


def clean_code(value):
    return ' '.join(str(value or '').upper().split())


def plain(text):
    """Letters and digits only, upper case, no accents (UMPAN REPTILIA -> UMPANREPTILIA)."""
    import unicodedata
    text = unicodedata.normalize('NFKD', str(text or '')).replace('Đ', 'D').replace('đ', 'd')
    return re.sub(r'[^0-9A-Z]', '', ''.join(c for c in text if not unicodedata.combining(c)).upper())


def team_people(ctx, team):
    return {str(e['uuid']): e for e in ctx.get('performance_employees', ctx.get('employees', []))
            if str(e.get('team_uuid')) == str(team)}


def tab_target(team, tab):
    """The report person a tab opens: the ERP person, or the code's holder (else the code's own row)."""
    if tab.kind == 'employee':
        return tab.value
    from .ads_code_fix import canonical_code, code_person
    from .cpqc import team_code_owners
    right = canonical_code(str(team), tab.value)
    owners = dict(team_code_owners(str(team)))
    return owners.get(right) or owners.get(tab.value) or code_person(team, right)


def tabs_of(ctx, teams):
    """Context entries of the manual tabs of these Teams (read once per context request)."""
    out = []
    for tab in ReportTab.objects.filter(team_uuid__in=list(teams)).order_by('created_at', 'pk'):
        team = str(tab.team_uuid)
        person = team_people(ctx, team).get(tab.value) if tab.kind == 'employee' else None
        if tab.kind == 'employee' and not person:
            continue  # the person left the Team: the tab disappears, the row stays
        out.append({'tab_uuid': str(tab.pk), 'kind': tab.kind, 'value': tab.value, 'team_uuid': team,
                    'uuid': tab_target(team, tab), 'manual': True,
                    'tab_label': tab.value if tab.kind == 'code' else (person.get('name') or '').split()[-1] or person.get('code', ''),
                    'name': tab.value if tab.kind == 'code' else person.get('name', ''),
                    'code': tab.value if tab.kind == 'code' else person.get('code', '')})
    return out


def allowed_targets(ctx, team):
    """Report persons a manual tab of the Team may open (product report, Ads row filter)."""
    return {t['uuid'] for t in tabs_of(ctx, [team])}


def candidates(ctx, team, days=31):
    """What the "+ Thêm tab" picker offers: codes on the Team's orders of the last month, and the Team's ERP people."""
    from .models import WebcakeWebhookInbox
    from .cpqc import team_code_owners
    from .ads_code_fix import canonical_code
    since = timezone.now() - timedelta(days=days)
    stats = defaultdict(lambda: {'orders': 0, 'money': defaultdict(Decimal), 'last': '', 'products': set()})
    rows = (WebcakeWebhookInbox.objects.filter(team_uuid=team, received_at__gte=since).exclude(state='excluded')
            .values_list('attribution__radio_code', 'normalized__amount', 'normalized__currency', 'normalized__product',
                         'payload__inserted_at')[:20000])
    for code, amount, currency, product, at in rows:
        code = clean_code(code)
        if not code or '/' in code:
            continue
        code = canonical_code(team, code)
        s = stats[code]
        s['orders'] += 1
        try:
            s['money'][currency or ''] += Decimal(str(amount)) if amount not in (None, '') else 0
        except (InvalidOperation, ValueError):
            pass
        s['last'] = max(s['last'], str(at or ''))
        if product:
            s['products'].add(plain(product))
    owners = dict(team_code_owners(team))
    people = team_people(ctx, team)
    taken = {(t.kind, t.value) for t in ReportTab.objects.filter(team_uuid=team)}
    codes = []
    for code, s in sorted(stats.items(), key=lambda kv: (-kv[1]['orders'], kv[0])):
        owner = people.get(owners.get(code, ''), {})
        codes.append({'code': code, 'orders': s['orders'], 'last_order_at': s['last'] or None,
                      'money': [{'currency': c, 'amount': str(v)} for c, v in sorted(s['money'].items()) if c],
                      'owner_name': owner.get('name', ''), 'has_tab': ('code', code) in taken,
                      # A code that is the product's own name is a link slip (utm_source), not a person.
                      'product_like': any(plain(code) and (plain(code) == p or (len(plain(code)) >= 6 and plain(code) in p))
                                          for p in s['products'])})
    staff = [{'uuid': uid, 'name': e.get('name', ''), 'code': e.get('code', ''), 'job_title': e.get('job_title', ''),
              'rank': e.get('rank', ''), 'has_tab': ('employee', uid) in taken}
             for uid, e in sorted(people.items(), key=lambda kv: (kv[1].get('code') or '', kv[0]))]
    return {'codes': codes, 'people': staff}


def tab_scope(request, team_value, write=False):
    """Anyone who reads the Team sees its tabs; only CEO or the Team's Leader adds or removes one."""
    from rest_framework.exceptions import PermissionDenied
    from .campaigns import allowed_team
    from .campaign_source import _manager
    team = allowed_team(request.auth, team_value)
    if write and not _manager(request.auth, team):
        raise PermissionDenied('Chỉ CEO hoặc Leader của Team được thêm hoặc bỏ tab.')
    return str(team)


def payload(request, team, write=False):
    return {'tabs': [{k: t[k] for k in ('tab_uuid', 'kind', 'value', 'uuid', 'tab_label', 'name', 'code')}
                     for t in tabs_of(request.auth, [team])],
            'candidates': candidates(request.auth, team) if write else None}


def can_write(request, team):
    from rest_framework.exceptions import PermissionDenied
    try:
        tab_scope(request, team, write=True)
        return True
    except PermissionDenied:
        return False


class ReportTabsView(APIView):
    @extend_schema(parameters=[OpenApiParameter('team', OpenApiTypes.UUID, required=True)], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        team = tab_scope(request, request.query_params.get('team'))
        write = can_write(request, team)
        return Response({**payload(request, team, write), 'can_edit': write}, headers={'Cache-Control': 'private, no-store'})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if set(data) != {'team', 'kind', 'value'} or data.get('kind') not in KINDS:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team = tab_scope(request, data['team'], write=True)
        if data['kind'] == 'code':
            value = clean_code(data['value'])
            if not CODE.fullmatch(value):
                raise ValidationError('Mã Ads gồm 2-20 chữ, số hoặc dấu gạch dưới, ví dụ DAT.')
        else:
            value = str(data['value'])
            if value not in team_people(request.auth, team):
                raise ValidationError('Nhân sự không thuộc Team này.')
        try:
            with transaction.atomic():
                tab = ReportTab.objects.create(team_uuid=team, kind=data['kind'], value=value,
                                               created_by=request.auth['employee_uuid'])
                Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='report_tab_added', kind='report',
                                     object_uuid=tab.pk, before={}, after={'team': team, 'kind': tab.kind, 'value': value})
        except IntegrityError:
            raise ValidationError('Tab này đã có.')
        return Response({**payload(request, team, True), 'can_edit': True, 'added': str(tab.pk)}, status=201)


class ReportTabView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def delete(self, request, uuid):
        tab = ReportTab.objects.filter(pk=uuid).first()
        if not tab:
            raise NotFound('Không tìm thấy tab.')
        team = tab_scope(request, str(tab.team_uuid), write=True)
        with transaction.atomic():
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='report_tab_removed', kind='report',
                                 object_uuid=tab.pk, before={'team': team, 'kind': tab.kind, 'value': tab.value}, after={})
            tab.delete()
        return Response({**payload(request, team, True), 'can_edit': True})


def fingerprint():
    """ADR-0122: changes when a tab is added or removed (cache keys of the reports that show tab rows)."""
    return list(ReportTab.objects.order_by('team_uuid', 'kind', 'value').values_list('team_uuid', 'kind', 'value'))
