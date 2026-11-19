from django.utils import timezone
from rest_framework import serializers

from people_domain.access import get_actor_employee

from . import access
from .models import ApprovalPosition, OfficialRequest, RequestDecision, ResourceType
from .worktime import LIMIT_MINUTES, REMIND_EVERY_MINUTES, add_working_minutes, working_minutes

R = OfficialRequest
DECISION_CHOICES = [("approve", "Đồng ý"), ("reject", "Từ chối")]


def person(employee):
    if employee is None:
        return None
    return {"uuid": str(employee.pk), "code": employee.employee_code, "name": employee.display_name or employee.employee_code}


class PersonSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    code = serializers.CharField()
    name = serializers.CharField()


class ResourceTypeSerializer(serializers.ModelSerializer):
    class Meta:
        model = ResourceType
        fields = ["uuid", "code", "name", "is_active", "sort"]
        read_only_fields = ["uuid", "sort"]


class RequestFileSerializer(serializers.Serializer):
    uuid = serializers.UUIDField()
    name = serializers.CharField()
    size = serializers.IntegerField()
    content_type = serializers.CharField()
    round = serializers.IntegerField()
    download_url = serializers.CharField()
    preview_url = serializers.CharField(allow_null=True)


class DecisionSerializer(serializers.Serializer):
    round = serializers.IntegerField()
    step = serializers.IntegerField()
    step_label = serializers.CharField()
    action = serializers.ChoiceField(choices=RequestDecision.Action.choices)
    via = serializers.ChoiceField(choices=RequestDecision.Via.choices)
    delegation_day = serializers.DateField(allow_null=True)
    actor = PersonSerializer(allow_null=True)
    note = serializers.CharField(allow_blank=True)
    created_at = serializers.DateTimeField()


class OfficialRequestSerializer(serializers.Serializer):
    """Read model. Flags are computed for the caller; the server re-checks them on every action."""
    uuid = serializers.UUIDField()
    code = serializers.CharField()
    title = serializers.CharField()
    kind = serializers.ChoiceField(choices=R.Kind.choices)
    kind_label = serializers.CharField()
    group = serializers.ChoiceField(choices=R.Group.choices, allow_null=True)
    group_label = serializers.CharField(allow_null=True)
    resource_type = ResourceTypeSerializer(allow_null=True)
    quantity = serializers.IntegerField(allow_null=True)
    amount = serializers.IntegerField(allow_null=True)
    due_date = serializers.DateField(allow_null=True)
    level = serializers.ChoiceField(choices=R.Level.choices, allow_null=True)
    content = serializers.CharField(allow_blank=True)
    requester = PersonSerializer()
    team_name = serializers.CharField(allow_null=True)
    status = serializers.ChoiceField(choices=R.Status.choices)
    status_label = serializers.CharField()
    current_step = serializers.IntegerField()
    step_label = serializers.CharField()
    round = serializers.IntegerField()
    rejected_step = serializers.IntegerField(allow_null=True)
    sent_at = serializers.DateTimeField()
    closed_at = serializers.DateTimeField(allow_null=True)
    version = serializers.IntegerField()
    file_count = serializers.IntegerField()


class OfficialRequestDetailSerializer(OfficialRequestSerializer):
    files = RequestFileSerializer(many=True)
    decisions = DecisionSerializer(many=True)
    actors = PersonSerializer(many=True)
    can_decide = serializers.BooleanField()
    can_resubmit = serializers.BooleanField()
    can_cancel = serializers.BooleanField()
    my_decision = DecisionSerializer(allow_null=True)
    blocked_by_other_step = serializers.BooleanField()
    sla_used_minutes = serializers.IntegerField()
    sla_limit_minutes = serializers.IntegerField()
    next_reminder_at = serializers.DateTimeField(allow_null=True)


def _decision(item):
    return {"round": item.round, "step": item.step, "step_label": R.STEP_LABELS[item.step], "action": item.action, "via": item.via,
            "delegation_day": item.delegation_day, "actor": person(item.actor), "note": item.note, "created_at": item.created_at}


def _file(item):
    return {"uuid": str(item.pk), "name": item.original_name, "size": item.size, "content_type": item.content_type, "round": item.round,
            "download_url": f"/api/v1/approvals/files/{item.pk}/download/",
            "preview_url": f"/api/v1/approvals/files/{item.pk}/preview/" if item.is_image else None}


def summary(item, file_count=None):
    return {
        "uuid": str(item.pk), "code": item.code, "title": item.title, "kind": item.kind, "kind_label": item.get_kind_display(),
        "group": item.group, "group_label": item.get_group_display() if item.group else None,
        "resource_type": ResourceTypeSerializer(item.resource_type).data if item.resource_type_id else None,
        "quantity": item.quantity, "amount": item.amount, "due_date": item.due_date, "level": item.level, "content": item.content,
        "requester": person(item.requester), "team_name": item.requester_team.name if item.requester_team_id else None,
        "status": item.status, "status_label": item.get_status_display(), "current_step": item.current_step,
        "step_label": R.STEP_LABELS[item.current_step], "round": item.round, "rejected_step": item.rejected_step,
        "sent_at": item.sent_at, "closed_at": item.closed_at, "version": item.version,
        "file_count": file_count if file_count is not None else item.files.count(),
    }


def sla_used(item, now=None):
    now = now or timezone.now()
    end = item.closed_at or (item.rejected_at if item.status == R.Status.REJECTED else now)
    return max(0, working_minutes(item.sent_at, end) - item.paused_minutes)


def detail(item, user):
    actor = get_actor_employee(user)
    data = summary(item)
    decisions = list(item.decisions.select_related("actor"))
    open_ = item.status == R.Status.IN_REVIEW
    actor_ids = access.step_actor_ids(item) if open_ else []
    mine = access.decided_by(item, actor.pk) if open_ else None
    blocked = bool(open_ and actor.pk not in actor_ids and actor.pk != item.requester_id and actor.pk in access.role_holders(item, item.current_step)
                   and any(d.actor_id == actor.pk and d.action == RequestDecision.Action.APPROVE and d.step != item.current_step for d in decisions))
    next_at = None
    if open_:
        done = working_minutes(item.step_started_at, timezone.now())
        next_at = add_working_minutes(item.step_started_at, (done // REMIND_EVERY_MINUTES + 1) * REMIND_EVERY_MINUTES)
    from people_domain.models import Employee
    data.update({
        "files": [_file(f) for f in item.files.all()],
        "decisions": [_decision(d) for d in decisions],
        "actors": [person(e) for e in Employee.objects.filter(pk__in=actor_ids).order_by("employee_code")],
        "can_decide": bool(open_ and access.can_decide(user, item)),
        "can_resubmit": item.status == R.Status.REJECTED and item.requester_id == actor.pk,
        "can_cancel": item.status in {R.Status.IN_REVIEW, R.Status.REJECTED} and item.requester_id == actor.pk,
        "my_decision": _decision(mine) if mine else None,
        "blocked_by_other_step": blocked,
        "sla_used_minutes": sla_used(item), "sla_limit_minutes": LIMIT_MINUTES, "next_reminder_at": next_at,
    })
    return data


class RequestCreateSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(choices=R.Kind.choices)
    group = serializers.ChoiceField(choices=R.Group.choices, required=False, allow_null=True, allow_blank=True)
    resource_type = serializers.CharField(required=False, allow_blank=True, max_length=40)
    quantity = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=100000)
    amount = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=10_000_000_000_000)
    due_date = serializers.DateField(required=False, allow_null=True)
    level = serializers.ChoiceField(choices=R.Level.choices, required=False, allow_null=True, allow_blank=True)
    content = serializers.CharField(required=False, allow_blank=True, max_length=4000)
    files = serializers.ListField(child=serializers.FileField(), required=False, write_only=True)


class DecideSerializer(serializers.Serializer):
    decision = serializers.CharField(max_length=10, help_text="approve hoặc reject")  # validated in services.decide
    note = serializers.CharField(required=False, allow_blank=True, max_length=2000)
    expected_version = serializers.IntegerField(required=False)


class ResubmitSerializer(serializers.Serializer):
    note = serializers.CharField(max_length=2000)
    expected_version = serializers.IntegerField(required=False)
    files = serializers.ListField(child=serializers.FileField(), required=False, write_only=True)


class VersionSerializer(serializers.Serializer):
    expected_version = serializers.IntegerField(required=False)


class RouteStepSerializer(serializers.Serializer):
    step = serializers.IntegerField()
    label = serializers.CharField()
    people = PersonSerializer(many=True)
    skipped = serializers.BooleanField()


class FormOptionsSerializer(serializers.Serializer):
    resource_types = ResourceTypeSerializer(many=True)
    route = RouteStepSerializer(many=True)
    missing = serializers.ListField(child=serializers.CharField())
    team_name = serializers.CharField(allow_null=True)
    stock_connected = serializers.BooleanField()
    can_view_archive = serializers.BooleanField()
    can_manage_settings = serializers.BooleanField()
    can_delegate = serializers.BooleanField()
    todo_count = serializers.IntegerField()
    sees_others = serializers.BooleanField()


class PositionsSerializer(serializers.Serializer):
    treasurers = serializers.ListField(child=serializers.UUIDField(), required=False, max_length=2)
    payment_accountant = serializers.UUIDField(allow_null=True)
    chief_accountant = serializers.UUIDField(allow_null=True)
    assistants = serializers.ListField(child=serializers.UUIDField(), required=False)


class PositionsViewSerializer(serializers.Serializer):
    treasurers = PersonSerializer(many=True)
    payment_accountant = PersonSerializer(allow_null=True)
    chief_accountant = PersonSerializer(allow_null=True)
    assistants = PersonSerializer(many=True)
    ceo = PersonSerializer(many=True)
    candidates = PersonSerializer(many=True)
    accountant_candidates = PersonSerializer(many=True)
    delegation = serializers.DictField(allow_null=True)


class DelegationSerializer(serializers.Serializer):
    delegate_uuid = serializers.UUIDField()


class ArchiveSerializer(serializers.Serializer):
    summary = serializers.DictField()
    calendar = serializers.ListField(child=serializers.DictField())
    results = OfficialRequestSerializer(many=True)
    truncated = serializers.BooleanField()


def positions_view(user):
    from people_domain.models import Employee

    holders = {p: [] for p in ApprovalPosition.Position.values}
    for item in ApprovalPosition.objects.select_related("employee"):
        holders[item.position].append(person(item.employee))
    delegation = access.delegation_today()
    candidates = access._usable(Employee.objects.all()).order_by("employee_code")
    from people_domain.job_titles import ACCOUNTANT
    return {
        "treasurers": holders["treasurer"], "payment_accountant": (holders["payment_accountant"] or [None])[0],
        "chief_accountant": (holders["chief_accountant"] or [None])[0], "assistants": holders["ceo_assistant"],
        "ceo": [person(e) for e in Employee.objects.filter(pk__in=access.ceo_ids())],
        "candidates": [person(e) for e in candidates],
        "accountant_candidates": [person(e) for e in candidates.filter(job_title=ACCOUNTANT)],
        "delegation": {"day": delegation.day, "delegate": person(delegation.delegate)} if delegation else None,
    }
