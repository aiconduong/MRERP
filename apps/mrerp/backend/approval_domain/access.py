"""Who may act on, see and manage official requests (ADR-0093). Server-side and fail-closed."""
from django.db.models import Q
from django.utils import timezone

from people_domain.access import get_actor_employee
from people_domain.models import Employee, TeamLeadership

from .capabilities import MANAGE_APPROVAL_SETTINGS
from .models import ApprovalPosition, CeoDelegation, OfficialRequest, RequestDecision

P = ApprovalPosition.Position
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


def role_holders(request, step):
    """Everyone holding the role of a step, before the per-request exclusions."""
    if step == 0:
        return leader_ids(request.requester_team_id)
    if step == 1:
        return position_holders(P.TREASURER) + position_holders(P.PAYMENT_ACCOUNTANT)
    if step == 2:
        return ceo_ids() + position_holders(P.CEO_ASSISTANT)
    return position_holders(P.CHIEF_ACCOUNTANT)


def is_ceo_or_admin(employee):
    return employee.rank == Employee.Rank.CEO or bool(employee.identity_user_id and employee.identity_user.is_superuser)


def step_actor_ids(request, step=None):
    """Who may decide the given step of this request right now."""
    step = request.current_step if step is None else step
    delegation = delegation_today()
    if step == 0:
        ids = leader_ids(request.requester_team_id)
    elif step == 1:
        treasurers, payment = position_holders(P.TREASURER), position_holders(P.PAYMENT_ACCOUNTANT)
        # A treasurer holding today's CEO delegation leaves the treasurer step to the other treasurer or the payment accountant.
        if delegation:
            treasurers = [pk for pk in treasurers if pk != delegation.delegate_id]
        ids = treasurers + payment
    elif step == 2:
        # The CEO, any Trợ lý (always), and today's delegate.
        ids = ceo_ids() + position_holders(P.CEO_ASSISTANT)
        if delegation and delegation.delegate_id not in ids:
            delegate = _usable(Employee.objects.filter(pk=delegation.delegate_id)).first()
            if delegate:
                ids = ids + [delegate.pk]
    else:
        ids = position_holders(P.CHIEF_ACCOUNTANT)
    approved_elsewhere = set(RequestDecision.objects.filter(
        request=request, action=RequestDecision.Action.APPROVE).exclude(step=step).values_list("actor_id", flat=True)) if request.pk else set()
    seen, out = set(), []
    for pk in ids:
        if pk != request.requester_id and pk not in approved_elsewhere and pk not in seen:
            seen.add(pk)
            out.append(pk)
    return out


def via_for(request, actor_id, step):
    if step == 1 and actor_id in position_holders(P.PAYMENT_ACCOUNTANT) and actor_id not in position_holders(P.TREASURER):
        return RequestDecision.Via.ASSISTANT, None
    if step == 2 and actor_id not in ceo_ids() and actor_id in position_holders(P.CEO_ASSISTANT):
        return RequestDecision.Via.CEO_ASSISTANT, None
    if step == 2 and actor_id not in ceo_ids():
        delegation = delegation_today()
        if delegation and delegation.delegate_id == actor_id:
            return RequestDecision.Via.DELEGATION, delegation.day
    return RequestDecision.Via.DIRECT, None


def decided_by(request, actor_id):
    return RequestDecision.objects.filter(request=request, round=request.round, step=request.current_step, actor_id=actor_id,
                                          action__in=[RequestDecision.Action.APPROVE, RequestDecision.Action.REJECT]).first()


def can_decide(user, request):
    actor = get_actor_employee(user)
    if request.status != OfficialRequest.Status.IN_REVIEW or request.requester_id == actor.pk:
        return False
    if decided_by(request, actor.pk):
        return False
    return actor.pk in step_actor_ids(request)


def is_finance(user, actor=None):
    """Lưu trữ: Thủ quỹ, Kế toán thanh toán, Kế toán trưởng, CEO and Admin (superuser)."""
    actor = actor or get_actor_employee(user)
    if user.is_superuser or actor.rank == Employee.Rank.CEO:
        return True
    return ApprovalPosition.objects.filter(employee=actor, position__in=[P.TREASURER, P.PAYMENT_ACCOUNTANT, P.CHIEF_ACCOUNTANT]).exists()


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
    if positions & {P.TREASURER, P.PAYMENT_ACCOUNTANT}:
        scope |= Q(furthest_step__gte=1)
    if P.CEO_ASSISTANT in positions:
        scope |= Q(furthest_step__gte=2)
    if P.CHIEF_ACCOUNTANT in positions:
        scope |= Q(furthest_step__gte=3)
    return qs.filter(scope).distinct()


def archive_queryset(user):
    """Company-wide, but only for the finance group (403 otherwise)."""
    from rest_framework.exceptions import PermissionDenied

    actor = get_actor_employee(user)
    if not is_finance(user, actor):
        raise PermissionDenied("Chỉ Thủ quỹ, Kế toán thanh toán, Kế toán trưởng, CEO và Admin được xem Lưu trữ.")
    return OfficialRequest.objects.select_related("requester", "requester_team", "resource_type")
