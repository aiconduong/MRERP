"""ADR-0122 (user 02/12/2026, mockup "tab-nhan-su-them-tay"): report tabs a Leader/CEO adds by hand.

The report already has a tab per ERP Ads person. A Team whose Ads staff are not set up in ERP (Malaysia: no Ads job
title) had no tab at all. A Leader/CEO now adds a tab for an Ads code found on the Team's orders (DAT, ML6…) or for
an ERP person of the Team of any job title. Tabs are shared by the whole Team; only CEO and the Team's Leader add or
remove them.

ADR-0128 (user 03/12/2026): a person is recognised only by the Ads code on their ERP profile, so tabs are ERP people
only. Code tabs already saved stay in the table but are no longer shown or added.
"""
from django.db import IntegrityError, transaction
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Audit, ReportTab

KINDS = {'employee'}


def team_people(ctx, team):
    return {str(e['uuid']): e for e in ctx.get('performance_employees', ctx.get('employees', []))
            if str(e.get('team_uuid')) == str(team)}


def tabs_of(ctx, teams):
    """Context entries of the manual tabs of these Teams (read once per context request)."""
    out = []
    for tab in ReportTab.objects.filter(team_uuid__in=list(teams), kind='employee').order_by('created_at', 'pk'):
        team = str(tab.team_uuid)
        person = team_people(ctx, team).get(tab.value)
        if not person:
            continue  # the person left the Team: the tab disappears, the row stays
        out.append({'tab_uuid': str(tab.pk), 'kind': tab.kind, 'value': tab.value, 'team_uuid': team,
                    'uuid': tab.value, 'manual': True,
                    'tab_label': (person.get('name') or '').split()[-1] or person.get('code', ''),
                    'name': person.get('name', ''), 'code': person.get('code', '')})
    return out


def allowed_targets(ctx, team):
    """Report persons a manual tab of the Team may open (product report, Ads row filter)."""
    return {t['uuid'] for t in tabs_of(ctx, [team])}


def candidates(ctx, team):
    """What the "+ Thêm tab" picker offers: the Team's ERP people (ADR-0128: no more Ads codes)."""
    people = team_people(ctx, team)
    taken = {t.value for t in ReportTab.objects.filter(team_uuid=team, kind='employee')}
    staff = [{'uuid': uid, 'name': e.get('name', ''), 'code': e.get('code', ''), 'job_title': e.get('job_title', ''),
              'rank': e.get('rank', ''), 'has_tab': uid in taken}
             for uid, e in sorted(people.items(), key=lambda kv: (kv[1].get('code') or '', kv[0]))]
    return {'codes': [], 'people': staff}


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
    return list(ReportTab.objects.filter(kind='employee').order_by('team_uuid', 'kind', 'value').values_list('team_uuid', 'kind', 'value'))
