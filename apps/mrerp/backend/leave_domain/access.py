from django.db.models import Q

from people_domain.access import get_actor_employee

from .capabilities import REVIEW_TEAM_LEAVE, REVIEW_LEADER_LEAVE
from .routing import leader_ids
from .models import LeaveRequest


def visible_leave_queryset(user):
    actor = get_actor_employee(user)
    queryset = LeaveRequest.objects.select_related("requester", "requester_team", "reviewer", "assigned_approver")
    scope = Q(requester=actor)
    if user.has_perm(REVIEW_TEAM_LEAVE):
        from django.db.models import F
        scope |= (Q(requester_team__leaderships__leader=actor, requester_team__is_active=True, requester__team_id=F("requester_team_id")) & ~Q(requester_id__in=leader_ids()) & (Q(assigned_approver=actor) | Q(assigned_approver__isnull=True)))
    if user.has_perm(REVIEW_LEADER_LEAVE):
        scope |= Q(requester_id__in=leader_ids()) & (Q(assigned_approver=actor) | Q(assigned_approver__isnull=True))
    return queryset.filter(scope).distinct()


def can_review_request(user, leave_request: LeaveRequest) -> bool:
    actor = get_actor_employee(user)
    if leave_request.requester_id == actor.pk or (leave_request.assigned_approver_id and leave_request.assigned_approver_id != actor.pk):
        return False
    if leave_request.requester.employment_status not in {'official', 'probation'} or not leave_request.requester.identity_user_id or not leave_request.requester.identity_user.is_active:
        return False
    if leader_ids().filter(pk=leave_request.requester_id).exists():
        return user.has_perm(REVIEW_LEADER_LEAVE)
    return bool(
        user.has_perm(REVIEW_TEAM_LEAVE)
        and leave_request.requester_id != actor.pk
        and leave_request.requester_team_id
        and leave_request.requester_team.is_active
        and leave_request.requester.team_id == leave_request.requester_team_id
        and leave_request.requester_team.leaderships.filter(leader=actor).exists()
    )


def can_edit_request(user, leave_request: LeaveRequest) -> bool:
    actor = get_actor_employee(user)
    return bool(leave_request.requester_id == actor.pk and leave_request.status == LeaveRequest.Status.PENDING)
