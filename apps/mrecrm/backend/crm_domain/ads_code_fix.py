"""ADR-0118 (user 28/11/2026): a typo'd Ads code counts as the right code in its Team.

Applied at one place before any recognition: the code read from a campaign name (GG, FB) or from the order form is
replaced by the right code. Then the Team's code table, ERP codes and the "Chưa nhận diện" row all see the right code, so
mapping the right code to a person later takes the typo with it. Matched on the code only, never on a name."""
import uuid

UNASSIGNED = '__unassigned__'  # same key as cpqc.UNASSIGNED (the Team's "Chưa nhận diện" row)


def fixes(team):
    """{wrong: right} of the Team, read once per request. Raw read, like the code table in webcake_order_attribution:
    the pinned webhook-worker image has an older models.py; the table exists in every image's database."""
    from django.db import connection
    from .request_memo import remember
    try:
        team = uuid.UUID(str(team))
    except (TypeError, ValueError):
        return {}

    def read():
        with connection.cursor() as cursor:
            # 32-hex form matches both PostgreSQL uuid and SQLite char(32) storage.
            cursor.execute('SELECT wrong, "right" FROM crm_domain_adscodefix WHERE team_uuid = %s', [team.hex])
            return dict(cursor.fetchall())
    return remember(('ads-code-fixes', str(team)), read)


def canonical_code(team, code):
    return fixes(team).get(code, code) if code else code


def canonical_name(team, name):
    """'THANHTT - VIT - …' -> 'THANHNN - VIT - …' when THANHTT is a fixed typo; any other name is unchanged."""
    from .google_cost import unknown_code
    code = unknown_code(name)
    right = fixes(team).get(code) if code else None
    if not right:
        return name
    return right + ' -' + str(name).split('-', 1)[1]


def fingerprint():
    """Cache keys: a fix added or undone changes every report that reads Ads codes."""
    from .models import AdsCodeFix
    return list(AdsCodeFix.objects.order_by('team_uuid', 'wrong').values_list('team_uuid', 'wrong', 'right'))


# ADR-0122 (user 02/12/2026: "Tab + cộng đơn theo mã"): an order whose form Ads code belongs to nobody of the Team is
# still counted for the Team, under the code. ADR-0128 (user 03/12/2026): until an ERP profile holds the code, the
# orders count in the Team's one "Chưa nhận diện" row; reports read the code table when they are built, so filling
# the code in ERP moves the sales with no reprocessing.
CODE_KEY = 'code:'
CODE_NAME = 'Chưa nhận diện · '


def code_person(team, code):
    """The stand-in person of an unmapped Ads code in a Team (stable: same Team + code = same UUID)."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f'mrecrm-adscode:{uuid.UUID(str(team))}:{str(code).strip().upper()}'))


def person_code(key):
    """'code:DAT' -> 'DAT'; '' for any other attribution key."""
    key = str(key or '')
    return key[len(CODE_KEY):] if key.startswith(CODE_KEY) else ''


def usable_code(code):
    """A form code that can stand for a person: one word of letters/digits (ML6, DAT, ĐAINP, UMPANREPTILIA)."""
    import re
    return bool(code) and bool(re.fullmatch(r'[^\W_][\w]{1,29}', str(code))) and '/' not in str(code)



def code_targets(team):
    """ADR-0122: where each "under the code" binding of the Team counts now, read from the code table when the report
    is built: {stand-in UUID: (UUID it counts for, right code, owned?)}. ADR-0128: a code nobody holds counts for
    UNASSIGNED, the Team's "Chưa nhận diện" row. Mapping a code (or fixing a typo) therefore
    moves its past sales with no reprocessing. Read once per request."""
    from .request_memo import remember
    try:
        team = str(uuid.UUID(str(team)))
    except (TypeError, ValueError):
        return {}

    def read():
        from .models import WebcakeReportBinding
        from .cpqc import team_code_owners
        owners = dict(team_code_owners(team))
        out = {}
        for stand_in, key in (WebcakeReportBinding.objects.filter(team_uuid=team, attribution_key__startswith=CODE_KEY)
                              .values_list('employee_uuid', 'attribution_key').distinct()):
            code = person_code(key)
            right = canonical_code(team, code)
            owner = owners.get(right) or owners.get(code)
            out[str(stand_in)] = (owner or UNASSIGNED, right, bool(owner))
        return out
    return remember(('ads-code-targets', team), read)


def target_of(team, employee_uuid):
    """The UUID an order's binding person counts for now (itself unless it is an "under the code" stand-in)."""
    found = code_targets(team).get(str(employee_uuid))
    return found[0] if found else str(employee_uuid)


def sources_of(team, people):
    """Binding persons (ERP people plus stand-ins of codes they now hold) whose orders count for `people`."""
    people = {str(p) for p in people}
    return people | {stand_in for stand_in, (target, _, _) in code_targets(team).items() if target in people}


def unowned_code_sales(team, period):
    """[(right code, first day)] of codes nobody holds that have accepted orders in the period."""
    from django.db.models import Min
    from .models import WebcakeReportOrder
    targets = code_targets(team)
    if not targets:
        return []
    first = {}
    for stand_in, day in (WebcakeReportOrder.objects.filter(state='accepted', binding__team_uuid=team,
                          binding__attribution_key__startswith=CODE_KEY, date__range=(period[0], period[-1]))
                          .values_list('binding__employee_uuid').annotate(first=Min('date'))):
        _, right, owned = targets.get(str(stand_in), (None, None, True))
        if not owned and right:
            first[right] = min(first.get(right, str(day)), str(day))
    return sorted(first.items())


def release_code(team, code, employee_uuid, name=''):
    """ADR-0122: the Leader mapped CODE to a person. The orders shown under the code (and its fixed typos) take the
    person's name on the orders screen, and orders still waiting with this code are checked again at once. Reports
    need nothing: they read the code table when built."""
    from django.utils import timezone
    from .models import Order, WebcakeWebhookInbox
    code = str(code or '').strip().upper()
    codes = {code} | {wrong for wrong, right in fixes(team).items() if right == code}
    stand_ins = [code_person(team, c) for c in codes]
    moved = Order.objects.filter(team_uuid=team, employee_uuid__in=stand_ins).update(
        employee_uuid=employee_uuid, **({'employee_name': name} if name else {}))
    WebcakeWebhookInbox.objects.filter(team_uuid=team, employee_uuid__in=stand_ins).update(employee_uuid=employee_uuid)
    WebcakeWebhookInbox.objects.filter(team_uuid=team, state='pending', attribution__radio_code__in=list(codes)).update(
        next_attempt_at=timezone.now())
    return moved
