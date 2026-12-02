"""Who may act on, see and manage official requests (ADR-0093). Server-side and fail-closed."""
from django.db.models import Q
from django.utils import timezone

from people_domain.access import get_actor_employee
from people_domain.models import Employee, TeamLeadership

from .capabilities import MANAGE_APPROVAL_SETTINGS
from .models import FLOWS, ApprovalPosition, CeoDelegation, OfficialRequest, RequestDecision

P = ApprovalPosition.Position
FINANCE = [P.TREASURER, P.PAYMENT_ACCOUNTANT, P.GENERAL_ACCOUNTANT, P.CHIEF_ACCOUNTANT]
# Step keys each position takes part in; a holder sees a request once it has reached their first such step.
POSITION_KEYS = {
    P.TREASURER: {"treasurer", "cashier"},
    P.PAYMENT_ACCOUNTANT: {"treasurer", "receive", "payment_acc"},
    P.CEO_ASSISTANT: {"ceo", "assistant"},
    P.CHIEF_ACCOUNTANT: {"chief", "lock"},
    P.GENERAL_ACCOUNTANT: {"general_acc"},
    P.PURCHASE_HEAD: {"purchase_head"},
}
FLOW_KINDS = {"legacy": ["payment_request", "payment_approval", "signature", "other"], "purchase": ["purchase"], "payment": ["payment"]}
ACTIVE = {Employee.EmploymentStatus.PROBATION, Employee.EmploymentStatus.OFFICIAL}


def _usable(qs):
    return qs.filter(employment_status__in=ACTIVE, identity_user__is_active=True)


def position_holders(position):
    ids = ApprovalPosition.objects.filter(position=position).values("employee_id")
    return list(_usable(Employee.objects.filter(pk__in=ids)).values_list("pk", flat=True))


def ceo_ids():
    return list(_usable(Employee.objects.filter(rank=Employee.Rank.CEO)).values_list("pk", flat=True))


def leader_ids(team_id):
    if not team_id:
        return []
    ids = TeamLeadership.objects.filter(team_id=team_id, team__is_active=True).values("leader_id")
    return list(_usable(Employee.objects.filter(pk__in=ids)).values_list("pk", flat=True))


def delegation_today():
    return CeoDelegation.objects.filter(day=timezone.localdate(), revoked_at__isnull=True).select_related("delegate").first()


def skips_leader(request):
    """The Leader step is skipped for a CEO/Admin, a Leader of the team, or someone with no team (ADR-0093, ADR-0100)."""
    return (is_ceo_or_admin(request.requester) or not request.requester_team_id
            or request.requester_id in leader_ids(request.requester_team_id))


def buyer_ids(request):
    if not request.category_id or not request.category.buyer_id:
        return []
    return list(_usable(Employee.objects.filter(pk=request.category.buyer_id)).values_list("pk", flat=True))


def stand_in_ids(request, key):
    """User 27/11/2026: the person the creator picked for a step nobody else could decide (RequestStandIn).
    User 01/12/2026: in Đề nghị thanh toán the creator may pick the people of each position (several Trợ lý or Thủ quỹ),
    so a step key may hold more than one person."""
    pending = getattr(request, "_stand_ins", None)
    if pending is None:
        if not request.pk or request._state.adding:
            return []
        from .models import RequestStandIn
        pending = {}
        for k, pk in RequestStandIn.objects.filter(request=request).order_by("created_at", "pk").values_list("key", "employee_id"):
            pending.setdefault(k, []).append(pk)
        request._stand_ins = pending
    chosen = pending.get(key)
    if not chosen:
        return []
    chosen = chosen if isinstance(chosen, (list, tuple)) else [chosen]
    usable = set(_usable(Employee.objects.filter(pk__in=chosen)).values_list("pk", flat=True))
    return [pk for pk in chosen if pk in usable]


def holders_for_key(request, key):
    """Everyone holding the role of a step key, before the per-request exclusions."""
    chosen = stand_in_ids(request, key)
    if chosen:
        return chosen
    if key == "leader":
        return leader_ids(request.requester_team_id)
    if key == "leader_quote":
        # A creator whose Leader step is skipped confirms the quote for their own request: choosing, not approving.
        return [request.requester_id] if skips_leader(request) else leader_ids(request.requester_team_id)
    if key == "treasurer":
        return position_holders(P.TREASURER) + position_holders(P.PAYMENT_ACCOUNTANT)
    if key == "ceo":
        return ceo_ids() + assistants_at_ceo(request)
    if key == "assistant":
        return position_holders(P.CEO_ASSISTANT)
    if key in ("chief", "lock"):
        return position_holders(P.CHIEF_ACCOUNTANT)
    if key == "buyer":
        return buyer_ids(request)
    if key == "purchase_head":
        return position_holders(P.PURCHASE_HEAD)
    if key in ("receive", "payment_acc"):
        return position_holders(P.PAYMENT_ACCOUNTANT)
    if key == "general_acc":
        return position_holders(P.GENERAL_ACCOUNTANT)
    if key == "cashier":
        return position_holders(P.TREASURER)
    return []


def assistants_at_ceo(request):
    """Trợ lý may stand in for the CEO, except in Đề nghị thanh toán where they have a step of their own (ADR-0104)."""
    return [] if request.flow == "payment" else position_holders(P.CEO_ASSISTANT)


def role_holders(request, step):
    return holders_for_key(request, request.key_at(step))


def is_ceo_or_admin(employee):
    return employee.rank == Employee.Rank.CEO or bool(employee.identity_user_id and employee.identity_user.is_superuser)


def step_actor_ids(request, step=None):
    """Who may decide the given step of this request right now."""
    step = request.current_step if step is None else step
    key = request.key_at(step)
    chosen = stand_in_ids(request, key)
    if chosen:
        return [pk for pk in chosen if pk != request.requester_id]
    delegation = delegation_today()
    if key == "treasurer":
        treasurers, payment = position_holders(P.TREASURER), position_holders(P.PAYMENT_ACCOUNTANT)
        # A treasurer holding today's CEO delegation leaves the treasurer step to the other treasurer or the payment accountant.
        if delegation:
            treasurers = [pk for pk in treasurers if pk != delegation.delegate_id]
        ids = treasurers + payment
    elif key == "ceo":
        # The CEO, any Trợ lý (outside Đề nghị thanh toán), and today's delegate.
        ids = ceo_ids() + assistants_at_ceo(request)
        if delegation and delegation.delegate_id not in ids:
            delegate = _usable(Employee.objects.filter(pk=delegation.delegate_id)).first()
            if delegate:
                ids = ids + [delegate.pk]
    else:
        ids = holders_for_key(request, key)
    if key == "leader_quote" and skips_leader(request):
        return [pk for pk in ids if pk == request.requester_id]
    # User-confirmed 19/11/2026: someone holding two positions (e.g. Kế toán thanh toán and Trợ lý) may decide
    # both steps; the route names who decided each one. Only the creator is excluded.
    seen, out = set(), []
    for pk in ids:
        if pk != request.requester_id and pk not in seen:
            seen.add(pk)
            out.append(pk)
    return out


def via_for(request, actor_id, step):
    key = request.key_at(step)
    if key == "treasurer" and actor_id in position_holders(P.PAYMENT_ACCOUNTANT) and actor_id not in position_holders(P.TREASURER):
        return RequestDecision.Via.ASSISTANT, None
    if key == "ceo" and actor_id not in ceo_ids() and actor_id in assistants_at_ceo(request):
        return RequestDecision.Via.CEO_ASSISTANT, None
    if key == "ceo" and actor_id not in ceo_ids():
        delegation = delegation_today()
        if delegation and delegation.delegate_id == actor_id:
            return RequestDecision.Via.DELEGATION, delegation.day
    return RequestDecision.Via.DIRECT, None


def decided_by(request, actor_id):
    return RequestDecision.objects.filter(request=request, round=request.round, step=request.current_step, actor_id=actor_id,
                                          action__in=[RequestDecision.Action.APPROVE, RequestDecision.Action.REJECT, RequestDecision.Action.REFUSE]).first()


def can_decide(user, request):
    actor = get_actor_employee(user)
    if request.status != OfficialRequest.Status.IN_REVIEW:
        return False
    if request.requester_id == actor.pk and not (request.current_key == "leader_quote" and skips_leader(request)):
        return False
    if decided_by(request, actor.pk):
        return False
    return actor.pk in step_actor_ids(request)


def is_finance(user, actor=None):
    """Lưu trữ: Thủ quỹ, Kế toán thanh toán, Kế toán tổng hợp, Kế toán trưởng, CEO and Admin (superuser)."""
    actor = actor or get_actor_employee(user)
    if user.is_superuser or actor.rank == Employee.Rank.CEO:
        return True
    return ApprovalPosition.objects.filter(employee=actor, position__in=FINANCE).exists()


def can_manage_settings(user):
    get_actor_employee(user)
    return user.has_perm(MANAGE_APPROVAL_SETTINGS)


def can_delegate(user):
    actor = get_actor_employee(user)
    return actor.pk in ceo_ids()


def visible_queryset(user):
    actor = get_actor_employee(user)
    qs = OfficialRequest.objects.select_related("requester", "requester_team", "resource_type")
    if user.is_superuser or actor.rank == Employee.Rank.CEO:
        return qs
    led = TeamLeadership.objects.filter(leader=actor, team__is_active=True).values("team_id")
    scope = Q(requester=actor) | Q(requester_team_id__in=led) | Q(decisions__actor=actor)
    positions = set(ApprovalPosition.objects.filter(employee=actor).values_list("position", flat=True))
    keys = set()
    for position in positions:
        keys |= POSITION_KEYS.get(position, set())
    for flow, steps in FLOWS.items():
        first = next((i for i, (key, _) in enumerate(steps) if key in keys), None)
        if first is not None:
            scope |= Q(kind__in=FLOW_KINDS[flow], furthest_step__gte=first)
    # The buyer of an item group sees its chủ trương from the quoting step on.
    scope |= Q(kind="purchase", category__buyer=actor, furthest_step__gte=1)
    # The person a creator picked for a step (RequestStandIn) sees that request.
    scope |= Q(stand_ins__employee=actor)
    return qs.filter(scope).distinct()


def archive_queryset(user):
    """Company-wide, but only for the finance group (403 otherwise)."""
    from rest_framework.exceptions import PermissionDenied

    actor = get_actor_employee(user)
    if not is_finance(user, actor):
        raise PermissionDenied("Chỉ Thủ quỹ, Kế toán thanh toán, Kế toán tổng hợp, Kế toán trưởng, CEO và Admin được xem Lưu trữ.")
    return OfficialRequest.objects.select_related("requester", "requester_team", "resource_type")
