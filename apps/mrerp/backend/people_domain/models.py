import uuid as uuid_lib

from django.conf import settings
from django.db import models
from django.db.models.functions import Lower


class TimeStampedModel(models.Model):
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class Department(TimeStampedModel):
    uuid = models.UUIDField(primary_key=True, default=uuid_lib.uuid4, editable=False)
    code = models.CharField(max_length=24, unique=True)
    name = models.CharField(max_length=120)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class Team(TimeStampedModel):
    uuid = models.UUIDField(primary_key=True, default=uuid_lib.uuid4, editable=False)
    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        related_name="teams",
        null=True,
        blank=True,
    )
    code = models.CharField(max_length=24, unique=True)
    name = models.CharField(max_length=120)
    is_active = models.BooleanField(default=True)
    # ADR-0092: the Team's Ads staff are shown in CRM as two units, Facebook and Google, by job title.
    ads_unit_split = models.BooleanField(default=False)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class Employee(TimeStampedModel):
    class EmploymentStatus(models.TextChoices):
        PROBATION = "probation", "Thử việc"
        OFFICIAL = "official", "Chính thức"
        PAUSED = "paused", "Tạm nghỉ"
        TERMINATED = "terminated", "Nghỉ việc"

    class Rank(models.TextChoices):
        STAFF = "staff", "Staff"
        CAPTAIN = "captain", "Captain"
        LEADER = "leader", "Leader"
        MANAGER = "manager", "Manager"
        CEO = "ceo", "CEO"

    uuid = models.UUIDField(primary_key=True, default=uuid_lib.uuid4, editable=False)
    employee_code = models.CharField(max_length=64)
    identity_user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="employee_profile",
        null=True,
        blank=True,
    )
    display_name = models.CharField(max_length=160, blank=True)
    national_id = models.CharField(max_length=32, unique=True, null=True, blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    joined_on = models.DateField(null=True, blank=True)
    address = models.TextField(blank=True)
    job_title = models.CharField(max_length=120, blank=True)
    # Market code (PH/TH/MY); see markets.py. Empty for CEO and BackOffice.
    market = models.CharField(max_length=8, blank=True, default='')
    # ADR-0121 (user 02/12/2026): the Ads code this person writes on forms and campaign names (BHANH, TULT...). One
    # person per code inside a Team; CRM reads it to recognize orders and costs. Upper case, empty when none.
    ads_code = models.CharField(max_length=20, blank=True, default='')
    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        related_name="employees",
        null=True,
        blank=True,
    )
    team = models.ForeignKey(
        Team,
        on_delete=models.PROTECT,
        related_name="members",
        null=True,
        blank=True,
    )
    rank = models.CharField(max_length=16, choices=Rank.choices, default=Rank.STAFF)
    employment_status = models.CharField(
        max_length=16,
        choices=EmploymentStatus.choices,
        default=EmploymentStatus.PROBATION,
    )
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["employee_code"]
        constraints = [
            models.UniqueConstraint(Lower("employee_code"), name="unique_employee_code_case_insensitive"),
            models.UniqueConstraint(fields=["team", "ads_code"], condition=~models.Q(ads_code=""), name="unique_ads_code_per_team"),
        ]
        permissions = [
            ("view_company_directory", "Can view the company directory"),
            ("view_hr_detail", "Can view HR-only employee details"),
            ("promote_employee", "Can promote probation employees"),
            ("promote_any_employee", "Can promote probation employees across the company"),
            ("manage_organization", "Can manage departments and teams"),
            ("manage_membership", "Can manage team membership and leadership"),
            ("view_people_audit", "Can view People audit events"),
            ("change_own_profile", "Can change allowed fields on own profile"),
            ("change_own_password", "Can change own account password"),
            ("provision_employee_account", "Can provision an account for an employee"),
            ("manage_employee_account", "Can lock and unlock employee accounts"),
            ("reset_employee_password", "Can reset employee account passwords"),
            ("change_employment_status", "Can pause, terminate and reactivate employment"),
            ("import_export_employee", "Can import and export employees"),
            ("view_people_admin_panel", "Can view People access administration"),
            ("manage_people_access", "Can manage People access bundles"),
            ("access_assetcontrol", "Can access the ASSETCONTROL product"),
        ]

    def __str__(self):
        return self.display_name or self.employee_code


class TeamLeadership(TimeStampedModel):
    uuid = models.UUIDField(primary_key=True, default=uuid_lib.uuid4, editable=False)
    team = models.ForeignKey(Team, on_delete=models.CASCADE, related_name="leaderships")
    leader = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="led_team_links")

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["team", "leader"], name="unique_team_leader"),
        ]


class EmploymentTransition(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid_lib.uuid4, editable=False)
    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="employment_transitions")
    from_status = models.CharField(max_length=16, choices=Employee.EmploymentStatus.choices)
    to_status = models.CharField(max_length=16, choices=Employee.EmploymentStatus.choices)
    note = models.TextField()
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    effective_at = models.DateTimeField()

    class Meta:
        ordering = ["-effective_at"]


class TeamMembershipHistory(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid_lib.uuid4, editable=False)
    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="team_membership_history")
    from_team = models.ForeignKey(
        Team,
        on_delete=models.PROTECT,
        related_name="membership_history_from",
        null=True,
        blank=True,
    )
    to_team = models.ForeignKey(
        Team,
        on_delete=models.PROTECT,
        related_name="membership_history_to",
        null=True,
        blank=True,
    )
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    effective_at = models.DateTimeField()

    class Meta:
        ordering = ["-effective_at"]


class EmployeeAccountState(models.Model):
    employee = models.OneToOneField(Employee, on_delete=models.CASCADE, related_name="account_state")
    must_change_password = models.BooleanField(default=False)
    revoked_group_names = models.JSONField(default=list, blank=True)
    previous_active_status = models.CharField(
        max_length=16,
        choices=Employee.EmploymentStatus.choices,
        null=True,
        blank=True,
    )
    updated_at = models.DateTimeField(auto_now=True)


class AuditEvent(models.Model):
    uuid = models.UUIDField(primary_key=True, default=uuid_lib.uuid4, editable=False)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, null=True, blank=True)
    action = models.CharField(max_length=80)
    target_type = models.CharField(max_length=80)
    target_uuid = models.CharField(max_length=64, blank=True)
    changes = models.JSONField(default=dict, blank=True)
    correlation_id = models.UUIDField(default=uuid_lib.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class AccountHandover(models.Model):
    """Reuse a login label without reusing a person's identity or history."""

    uuid = models.UUIDField(primary_key=True, default=uuid_lib.uuid4, editable=False)
    previous_employee = models.OneToOneField(Employee, on_delete=models.PROTECT, related_name="outgoing_handover")
    successor = models.OneToOneField(Employee, on_delete=models.PROTECT, related_name="incoming_handover")
    username = models.CharField(max_length=150)
    ended_on = models.DateField()
    joined_on = models.DateField()
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    note = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(ended_on__lte=models.F("joined_on")), name="handover_dates_ordered"),
            models.CheckConstraint(condition=~models.Q(previous_employee=models.F("successor")), name="handover_distinct_people"),
        ]


class CRMAccessGrant(TimeStampedModel):
    employee = models.OneToOneField(Employee, on_delete=models.PROTECT, related_name="crm_access")
    role = models.CharField(max_length=16, choices=[("", "Không cấp"), ("ceo", "CEO"), ("leader", "Leader"), ("accountant", "Kế toán"), ("ads", "Ads")], blank=True)
    version = models.PositiveIntegerField(default=1)
