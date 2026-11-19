"""ADR-0093: official requests (Yêu cầu chính thức) and their approval chain.

Leader → Thủ quỹ → CEO → Kế toán trưởng. Every rule is enforced in services/access, never by the screen.
"""
import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q

from people_domain.models import Employee, Team, TimeStampedModel


class ApprovalPosition(TimeStampedModel):
    """A named approval position held by one Employee (an ERP login). Not the CRM 'Kế toán' role."""

    class Position(models.TextChoices):
        TREASURER = "treasurer", "Thủ quỹ"
        PAYMENT_ACCOUNTANT = "payment_accountant", "Kế toán thanh toán"
        CHIEF_ACCOUNTANT = "chief_accountant", "Kế toán trưởng"
        CEO_ASSISTANT = "ceo_assistant", "Trợ lý"

    # User-confirmed 19/11/2026: up to two treasurers; one payment accountant; one chief accountant; any number of assistants.
    SINGLE = (Position.PAYMENT_ACCOUNTANT, Position.CHIEF_ACCOUNTANT)
    MAX_TREASURERS = 2
    # Both accounting positions require the ERP job title "Kế toán".
    ACCOUNTING = (Position.PAYMENT_ACCOUNTANT, Position.CHIEF_ACCOUNTANT)

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    position = models.CharField(max_length=24, choices=Position.choices)
    employee = models.ForeignKey(Employee, on_delete=models.CASCADE, related_name="approval_positions")

    class Meta:
        ordering = ["position", "created_at"]
        constraints = [
            models.UniqueConstraint(fields=["position", "employee"], name="approval_position_unique_holder"),
            models.UniqueConstraint(fields=["position"], condition=Q(position__in=["payment_accountant", "chief_accountant"]), name="approval_position_single_holder"),
        ]


class ResourceType(TimeStampedModel):
    """ERP-side catalogue of resource kinds (Gmail, Via…). Phase 2 maps codes to ASSETCONTROL (OD-32)."""

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    code = models.SlugField(max_length=40, unique=True)
    name = models.CharField(max_length=80)
    is_active = models.BooleanField(default=True)
    sort = models.PositiveSmallIntegerField(default=100)

    class Meta:
        ordering = ["sort", "name"]


class CeoDelegation(TimeStampedModel):
    """The CEO lets one person approve the CEO step for one calendar day only."""

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    day = models.DateField()
    delegate = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="ceo_delegations")
    created_by = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="+")
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-day", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["day"], condition=Q(revoked_at__isnull=True), name="approval_one_active_delegation_per_day"),
        ]


class OfficialRequest(TimeStampedModel):
    class Kind(models.TextChoices):
        PAYMENT_REQUEST = "payment_request", "Đề nghị chi tiền"
        PAYMENT_APPROVAL = "payment_approval", "Phê duyệt thanh toán"
        SIGNATURE = "signature", "Trình ký"
        OTHER = "other", "Khác"

    class Group(models.TextChoices):
        NEED = "need", "Nhu yếu phẩm"
        DEVICE = "device", "Thiết bị"
        RESOURCE = "resource", "Tài nguyên"

    class Level(models.TextChoices):
        HIGH = "high", "Quan trọng"
        MEDIUM = "medium", "Gần gấp"
        LOW = "low", "Bình thường"

    class Status(models.TextChoices):
        IN_REVIEW = "in_review", "Đang duyệt"
        REJECTED = "rejected", "Bị từ chối · chờ bổ sung"
        APPROVED = "approved", "Đã duyệt"
        CANCELLED = "cancelled", "Đã huỷ"

    STEP_LABELS = ("Leader xác nhận", "Thủ quỹ kiểm tra", "CEO đồng ý", "Kế toán trưởng duyệt cuối")
    LAST_STEP = 3

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    number = models.PositiveIntegerField(unique=True)
    kind = models.CharField(max_length=24, choices=Kind.choices)
    group = models.CharField(max_length=16, choices=Group.choices, null=True, blank=True)
    resource_type = models.ForeignKey(ResourceType, on_delete=models.PROTECT, null=True, blank=True, related_name="requests")
    quantity = models.PositiveIntegerField(null=True, blank=True)
    amount = models.PositiveBigIntegerField(null=True, blank=True)
    due_date = models.DateField(null=True, blank=True)
    level = models.CharField(max_length=8, choices=Level.choices, null=True, blank=True)
    content = models.TextField(max_length=4000, blank=True)
    requester = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="official_requests")
    requester_team = models.ForeignKey(Team, on_delete=models.PROTECT, null=True, blank=True, related_name="official_requests")
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.IN_REVIEW)
    current_step = models.PositiveSmallIntegerField(default=0)
    furthest_step = models.PositiveSmallIntegerField(default=0)
    round = models.PositiveSmallIntegerField(default=1)
    rejected_step = models.PositiveSmallIntegerField(null=True, blank=True)
    sent_at = models.DateTimeField()
    step_started_at = models.DateTimeField()
    rejected_at = models.DateTimeField(null=True, blank=True)
    paused_minutes = models.PositiveIntegerField(default=0)
    closed_at = models.DateTimeField(null=True, blank=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-sent_at", "-number"]
        permissions = [("manage_approval_settings", "Can manage approval positions and resource types")]
        indexes = [models.Index(fields=["status", "current_step"]), models.Index(fields=["sent_at"])]
        constraints = [
            models.CheckConstraint(condition=Q(current_step__lte=3) & Q(furthest_step__lte=3), name="official_request_step_range"),
            # Money kinds carry a group and an amount; the others carry neither.
            models.CheckConstraint(
                condition=(Q(kind__in=["payment_request", "payment_approval"], group__isnull=False, amount__gt=0)
                           | Q(kind__in=["signature", "other"], group__isnull=True, amount__isnull=True)),
                name="official_request_money_fields"),
            # Paid-already requests have no due date or level; the others must have both.
            models.CheckConstraint(
                condition=(Q(kind="payment_approval", due_date__isnull=True, level__isnull=True)
                           | (~Q(kind="payment_approval") & Q(due_date__isnull=False, level__isnull=False))),
                name="official_request_due_level"),
            models.CheckConstraint(
                condition=(Q(group="resource", resource_type__isnull=False, quantity__gt=0)
                           | (~Q(group="resource") | Q(group__isnull=True)) & Q(resource_type__isnull=True, quantity__isnull=True)),
                name="official_request_resource_fields"),
        ]

    @property
    def code(self):
        return f"YC-{self.number:04d}"

    @property
    def title(self):
        if self.group == self.Group.RESOURCE and self.resource_type_id:
            return f"{self.resource_type.name} × {self.quantity}"
        first = (self.content or "").strip().splitlines()[0] if (self.content or "").strip() else ""
        if self.group:
            return f"{self.get_group_display()}{' · ' + first if first else ''}"[:160]
        return first[:160] or self.get_kind_display()


class RequestFile(TimeStampedModel):
    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(OfficialRequest, on_delete=models.CASCADE, related_name="files")
    round = models.PositiveSmallIntegerField(default=1)
    original_name = models.CharField(max_length=240)
    storage_key = models.CharField(max_length=300, unique=True)
    content_type = models.CharField(max_length=160)
    size = models.PositiveBigIntegerField()
    uploaded_by = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ["round", "created_at"]

    @property
    def is_image(self):
        return self.content_type in {"image/jpeg", "image/png", "image/webp", "image/gif"}


class RequestDecision(models.Model):
    class Action(models.TextChoices):
        APPROVE = "approve", "Đồng ý"
        REJECT = "reject", "Từ chối"
        SKIP = "skip", "Bỏ qua"
        RESUBMIT = "resubmit", "Bổ sung và trình lại"
        CANCEL = "cancel", "Huỷ yêu cầu"

    class Via(models.TextChoices):
        DIRECT = "direct", "Trực tiếp"
        ASSISTANT = "assistant", "Kế toán thanh toán duyệt thay Thủ quỹ"
        CEO_ASSISTANT = "ceo_assistant", "Trợ lý duyệt thay CEO"
        DELEGATION = "delegation", "Theo uỷ quyền của CEO"

    uuid = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    request = models.ForeignKey(OfficialRequest, on_delete=models.CASCADE, related_name="decisions")
    round = models.PositiveSmallIntegerField()
    step = models.PositiveSmallIntegerField()
    action = models.CharField(max_length=12, choices=Action.choices)
    via = models.CharField(max_length=16, choices=Via.choices, default=Via.DIRECT)
    delegation_day = models.DateField(null=True, blank=True)
    actor = models.ForeignKey(Employee, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    actor_user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True, related_name="+")
    note = models.TextField(max_length=2000, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at"]
        constraints = [
            # One decision per person, per step, per round (ADR-0093 19/11).
            models.UniqueConstraint(fields=["request", "round", "step", "actor"], condition=Q(action__in=["approve", "reject"]),
                                    name="approval_one_decision_per_person_round_step"),
        ]


# Module-level choice sets for drf-spectacular ENUM_NAME_OVERRIDES.
OFFICIAL_REQUEST_KIND_CHOICES = OfficialRequest.Kind.choices
OFFICIAL_REQUEST_STATUS_CHOICES = OfficialRequest.Status.choices
