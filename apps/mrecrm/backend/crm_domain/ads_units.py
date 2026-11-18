"""ADR-0092: Ads units inside a Team (Facebook / Google), from the ERP context.

ERP marks a Team as split (`teams[].units == ['FB', 'GG']`) and sends `unit_scope`
({team_uuid: unit}) for an Ads Facebook/Google employee of a split Team. A unit is the
Team's employees with that job title; it never widens what the Team scope allows.
"""
from django.db.models import Q
from rest_framework.exceptions import PermissionDenied, ValidationError

UNIT_TITLES = {'FB': {'Ads Facebook'}, 'GG': {'Ads Google'}}
NOT_STAFF = {'leader', 'manager', 'ceo'}


def team_units(ctx, team):
    entry = next((t for t in ctx.get('teams', []) if str(t.get('uuid')) == str(team)), None)
    units = (entry or {}).get('units') or []
    return [u for u in units if u in UNIT_TITLES]


def selected_unit(ctx, team, unit=None):
    """The unit to show for `team`: the requested one, or the viewer's own when limited; '' = whole Team."""
    team = str(team or '')
    forced = (ctx.get('unit_scope') or {}).get(team, '')
    unit = str(unit or '').upper() or forced
    if not unit:
        return ''
    if unit not in team_units(ctx, team):
        raise ValidationError('Khối Ads không hợp lệ cho Team này.')
    if forced and unit != forced:
        raise PermissionDenied('Bạn chỉ xem được khối Ads của mình.')
    return unit


def unit_people(ctx, team, unit=None):
    """Employee UUIDs of the selected unit, or None for the whole Team."""
    unit = selected_unit(ctx, team, unit)
    if not unit:
        return None
    titles = UNIT_TITLES[unit]
    return {str(e['uuid']) for e in ctx.get('performance_employees', ctx.get('employees', []))
            if str(e.get('team_uuid')) == str(team) and e.get('job_title') in titles and e.get('rank') not in NOT_STAFF}


def unit_filter(qs, ctx, params, field='employee_uuid'):
    """Orders and review lists: narrow to the selected unit. A viewer limited to one unit is limited
    in their split Team even when no Team is selected; other Teams are untouched."""
    team = params.get('team')
    if team:
        members = unit_people(ctx, team, params.get('unit'))
        return qs if members is None else qs.filter(**{field + '__in': members})
    if params.get('unit'):
        raise ValidationError('Chọn Team trước khi chọn khối Ads.')
    for scoped_team, unit in (ctx.get('unit_scope') or {}).items():
        members = unit_people(ctx, scoped_team, unit)
        qs = qs.exclude(Q(team_uuid=scoped_team) & ~Q(**{field + '__in': members}))
    return qs


class TeamUnitMiddleware:
    """`team=<uuid>:FB` from a unit selector becomes `team=<uuid>&unit=FB` before any view reads it.

    Screens keep sending a single `team` value; every endpoint then validates the unit itself."""
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        raw = request.GET.get('team', '')
        if ':' in raw:
            team, _, unit = raw.partition(':')
            query = request.GET.copy()
            query['team'] = team
            if unit and not query.get('unit'):
                query['unit'] = unit
            request.GET = query
        return self.get_response(request)
