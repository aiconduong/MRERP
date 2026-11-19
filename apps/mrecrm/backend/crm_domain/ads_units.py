"""ADR-0092/ADR-0094: Ads units inside a Team (Facebook / Google), from the ERP context.

ERP marks a Team as split (`teams[].units == ['FB', 'GG']`) and sends `unit_scope`
({team_uuid: unit}) for an Ads Facebook/Google employee of a split Team: who sees which unit
comes from the HR job title. What a unit contains follows Team -> platform -> person (ADR-0094):
- costs: the Team's own source of that platform (Facebook token -> FB). Google costs are not in the
  campaign screens, but the CPQC report reads the GG unit from the Team's Google Ads reads (ADR-0096);
- orders: the platform stored on the order (fbclid / gclid of the Ladipage link); an order of
  unknown platform follows its Ads person's title (Ads Google -> GG, anyone else -> FB).
A unit never widens what the Team scope allows.
"""
from django.db.models import Q
from rest_framework.exceptions import PermissionDenied, ValidationError

UNIT_TITLES = {'FB': {'Ads Facebook'}, 'GG': {'Ads Google'}}
NOT_STAFF = {'leader', 'manager', 'ceo'}
# Units whose cost source the campaign screens read (Facebook tables). The CPQC report reads the GG unit
# from Google Ads (ADR-0096, cpqc._report_cpqc); campaign lists stay Facebook only.
COST_SOURCES = {'FB'}
# Where each order-like model keeps its platform ('facebook' / 'google' / '').
PLATFORM_FIELD = {'Order': 'webcake_report__source__platform', 'WebcakeWebhookInbox': 'platform'}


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
    """Cost reports: which people's costs a unit shows. None = no narrowing (whole Team, or FB: the
    Team's whole Facebook source, unassigned rows included); an empty set = a platform whose costs
    CRM does not read yet (GG)."""
    unit = selected_unit(ctx, team, unit)
    if not unit or unit in COST_SOURCES:
        return None
    return set()


def title_people(ctx, team, unit):
    """Employee UUIDs of a Team holding the unit's Ads job title (the fallback for orders)."""
    titles = UNIT_TITLES[unit]
    return {str(e['uuid']) for e in ctx.get('performance_employees', ctx.get('employees', []))
            if str(e.get('team_uuid')) == str(team) and e.get('job_title') in titles and e.get('rank') not in NOT_STAFF}


def order_unit(ctx, team, unit, model, field='employee_uuid'):
    """Q of the orders of `team` that belong to `unit`: platform first, then the person's title."""
    path = PLATFORM_FIELD.get(model.__name__)
    by_title = Q(**{field + '__in': title_people(ctx, team, 'GG')})
    google = (Q(**{path: 'google'}) | (~Q(**{path + '__in': ['google', 'facebook']}) & by_title)) if path else by_title
    return Q(team_uuid=team) & (google if unit == 'GG' else ~google)


def unit_filter(qs, ctx, params, field='employee_uuid'):
    """Orders and review lists: narrow to the selected unit. A viewer limited to one unit is limited
    in their split Team even when no Team is selected; other Teams are untouched."""
    team = params.get('team')
    if team:
        unit = selected_unit(ctx, team, params.get('unit'))
        return qs.filter(order_unit(ctx, team, unit, qs.model, field)) if unit else qs
    if params.get('unit'):
        raise ValidationError('Chọn Team trước khi chọn khối Ads.')
    for scoped_team, unit in (ctx.get('unit_scope') or {}).items():
        if unit in team_units(ctx, scoped_team):
            qs = qs.exclude(Q(team_uuid=scoped_team) & ~order_unit(ctx, scoped_team, unit, qs.model, field))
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
