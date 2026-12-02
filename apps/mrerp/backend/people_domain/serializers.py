from rest_framework import serializers

from .account_services import can_reset_password
from .handover_services import can_handover, display_username, is_retired
from .models import AuditEvent, Department, Employee, EmploymentTransition, Team, TeamLeadership, TeamMembershipHistory


class DepartmentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Department
        fields = ["uuid", "code", "name", "is_active", "created_at", "updated_at"]
        read_only_fields = ["uuid", "created_at", "updated_at"]


class TeamSerializer(serializers.ModelSerializer):
    leader_count = serializers.IntegerField(source="leaderships.count", read_only=True)

    class Meta:
        model = Team
        fields = ["uuid", "code", "name", "is_active", "leader_count", "created_at", "updated_at"]
        read_only_fields = ["uuid", "is_active", "created_at", "updated_at", "leader_count"]


class EmployeeBasicSerializer(serializers.ModelSerializer):
    team_name = serializers.CharField(source="team.name", read_only=True)
    job_title_options = serializers.SerializerMethodField()
    market_options = serializers.SerializerMethodField()
    can_edit = serializers.SerializerMethodField()

    def get_job_title_options(self, employee) -> list[str]:
        from .job_titles import job_title_options
        return job_title_options(employee)

    def get_can_edit(self, employee) -> bool:
        from .access import can_edit_employee
        request = self.context.get('request')
        return bool(request and request.user.is_authenticated and can_edit_employee(request.user, employee))

    def get_market_options(self, employee) -> list[str]:
        from .markets import market_options
        return market_options(employee)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        from .attendance_access import can_view_attendance_code
        request = self.context.get('request')
        if can_view_attendance_code(getattr(request, 'user', None)):
            from leave_domain.models import AttendanceEmployeeMapping
            data['attendance_code'] = AttendanceEmployeeMapping.objects.filter(employee=instance).values_list('source_code', flat=True).first() or ''
        else:
            data.pop('attendance_code', None)
        return data

    class Meta:
        model = Employee
        fields = ["uuid", "employee_code", "display_name", "job_title", "job_title_options", "market", "market_options", "ads_code", "can_edit", "team", "team_name"]


class EmployeeLeaderSerializer(EmployeeBasicSerializer):
    identity_sync_state = serializers.SerializerMethodField()

    def get_identity_sync_state(self, employee) -> str | None:
        if not self._can_see_account_state(employee) or not employee.identity_user_id:
            return None
        link = getattr(employee.identity_user, 'identitylink', None)
        return link.sync_state if link else None
    employment_status_label = serializers.CharField(source="get_employment_status_display", read_only=True)
    can_promote = serializers.SerializerMethodField()
    has_account = serializers.SerializerMethodField()
    account_active = serializers.SerializerMethodField()
    can_reset_password = serializers.SerializerMethodField()
    can_manage_account = serializers.SerializerMethodField()
    can_change_employment = serializers.SerializerMethodField()
    can_provision_account = serializers.SerializerMethodField()

    def get_can_promote(self, employee) -> bool:
        request = self.context.get("request")
        if not request or not request.user.is_authenticated or not request.user.has_perm("people_domain.promote_employee"):
            return False
        actor_employee = getattr(request.user, "employee_profile", None)
        return bool(
            actor_employee
            and (
                request.user.has_perm("people_domain.promote_any_employee")
                or (
                    employee.team_id
                    and TeamLeadership.objects.filter(team_id=employee.team_id, leader=actor_employee).exists()
                )
            )
            and employee.employment_status == Employee.EmploymentStatus.PROBATION
        )

    def get_can_reset_password(self, employee) -> bool:
        request = self.context.get("request")
        return bool(request and request.user.is_authenticated and can_reset_password(request.user, employee))

    def get_can_manage_account(self, employee) -> bool:
        request = self.context.get("request")
        return bool(request and request.user.has_perm("people_domain.manage_employee_account") and request.user.employee_profile.pk != employee.pk and not is_retired(employee))

    def get_can_change_employment(self, employee) -> bool:
        request = self.context.get("request")
        return bool(request and request.user.has_perm("people_domain.change_employment_status") and request.user.employee_profile.pk != employee.pk and not is_retired(employee))

    def get_can_provision_account(self, employee) -> bool:
        request = self.context.get("request")
        return bool(request and request.user.has_perm("people_domain.provision_employee_account") and not employee.identity_user_id)

    def _can_see_account_state(self, employee) -> bool:
        request = self.context.get("request")
        return bool(
            request
            and request.user.is_authenticated
            and (
                request.user.has_perm("people_domain.view_hr_detail")
                or request.user.employee_profile.pk == employee.pk
                or can_reset_password(request.user, employee)
            )
        )

    def get_has_account(self, employee) -> bool | None:
        return bool(employee.identity_user_id) if self._can_see_account_state(employee) else None

    def get_account_active(self, employee) -> bool | None:
        return bool(employee.identity_user_id and employee.identity_user.is_active) if self._can_see_account_state(employee) else None

    class Meta(EmployeeBasicSerializer.Meta):
        fields = EmployeeBasicSerializer.Meta.fields + ["identity_sync_state", "employment_status", "employment_status_label", "rank", "can_promote", "has_account", "account_active", "can_reset_password", "can_manage_account", "can_change_employment", "can_provision_account"]


class EmployeeHRSerializer(EmployeeLeaderSerializer):
    can_handover_account = serializers.SerializerMethodField()
    account_handovers = serializers.SerializerMethodField()

    def get_can_handover_account(self, employee) -> bool:
        request = self.context.get("request")
        return bool(request and can_handover(request.user, employee))

    def get_account_handovers(self, employee) -> list[dict]:
        result = []
        for relation, direction in (("incoming_handover", "received"), ("outgoing_handover", "transferred")):
            item = getattr(employee, relation, None)
            if item:
                other = item.previous_employee if direction == "received" else item.successor
                result.append({"direction": direction, "username": item.username, "employee_uuid": str(other.pk),
                               "display_name": other.display_name, "employee_code": other.employee_code,
                               "ended_on": item.ended_on.isoformat(), "joined_on": item.joined_on.isoformat(),
                               "created_at": item.created_at.isoformat(), "note": item.note})
        return result

    attendance_code = serializers.SerializerMethodField()

    def get_attendance_code(self, employee) -> str:
        from leave_domain.models import AttendanceEmployeeMapping
        return AttendanceEmployeeMapping.objects.filter(employee=employee).values_list('source_code', flat=True).first() or ''

    username = serializers.SerializerMethodField()

    def get_username(self, employee) -> str | None:
        return display_username(employee)

    class Meta(EmployeeLeaderSerializer.Meta):
        fields = EmployeeLeaderSerializer.Meta.fields + ["joined_on", "can_handover_account", "account_handovers", "attendance_code", "username", "national_id", "date_of_birth", "address", "version", "created_at", "updated_at"]


class EmployeeSelfSerializer(EmployeeLeaderSerializer):
    username = serializers.SerializerMethodField()
    must_change_password = serializers.SerializerMethodField()

    def get_username(self, employee) -> str | None:
        return employee.identity_user.username if employee.identity_user_id else None

    def get_must_change_password(self, employee) -> bool:
        state = getattr(employee, "account_state", None)
        return bool(state and state.must_change_password)

    class Meta(EmployeeLeaderSerializer.Meta):
        fields = EmployeeLeaderSerializer.Meta.fields + ["joined_on", "username", "date_of_birth", "address", "version", "created_at", "updated_at", "must_change_password"]


class EmployeeCreateSerializer(serializers.Serializer):
    employee_code = serializers.CharField(max_length=64)
    create_account = serializers.BooleanField(default=True)
    username = serializers.CharField(max_length=150, required=False, allow_blank=True)

    def validate_employee_code(self, value):
        from .employee_codes import normalize_employee_code
        value = normalize_employee_code(value)
        if Employee.objects.filter(employee_code__iexact=value).exists():
            raise serializers.ValidationError("Mã nhân sự đã tồn tại.")
        return value

    def validate(self, attrs):
        from .employee_codes import account_username
        if attrs.get("create_account", True):
            attrs["username"] = account_username(attrs["employee_code"], attrs.get("username", ""))
        else:
            attrs["username"] = ""
        return attrs


class EmployeeCreateResponseSerializer(EmployeeHRSerializer):
    temporary_password = serializers.CharField(required=False)

    class Meta(EmployeeHRSerializer.Meta):
        fields = EmployeeHRSerializer.Meta.fields + ["temporary_password"]


class EmployeeUpdateSerializer(serializers.ModelSerializer):
    attendance_code = serializers.CharField(max_length=64, required=False, allow_blank=True)
    expected_version = serializers.IntegerField(write_only=True, min_value=1)

    class Meta:
        model = Employee
        fields = ["joined_on", "attendance_code", "employee_code", "display_name", "national_id", "date_of_birth", "address", "job_title", "market", "ads_code", "rank", "expected_version"]
        extra_kwargs = {"employee_code": {"required": False}}

    def validate_employee_code(self, value):
        from .employee_codes import normalize_employee_code
        return normalize_employee_code(value)

    def validate_ads_code(self, value):
        import re
        code = ''.join(value.upper().split())
        # Same rule as the CRM code table (ADR-0096; \w so ĐAIGG fits): 2-20 letters, digits or _.
        if code and not re.fullmatch(r'\w{2,20}', code):
            raise serializers.ValidationError('Mã Ads gồm 2–20 chữ, số hoặc dấu _, ví dụ BHANH.')
        return code

    def validate_national_id(self, value):
        return value or None


class EmployeeSelfUpdateSerializer(serializers.ModelSerializer):
    expected_version = serializers.IntegerField(write_only=True, min_value=1)

    class Meta:
        model = Employee
        fields = ["display_name", "date_of_birth", "address", "expected_version"]


class AccountProvisionSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150, required=False, allow_blank=True, default="")


class AccountHandoverSerializer(serializers.Serializer):
    employee_code = serializers.CharField(max_length=64)
    display_name = serializers.CharField(max_length=160)
    ended_on = serializers.DateField()
    joined_on = serializers.DateField()
    team = serializers.PrimaryKeyRelatedField(queryset=Team.objects.filter(is_active=True), required=False, allow_null=True)
    expected_version = serializers.IntegerField(min_value=1)
    note = serializers.CharField(max_length=2000)


class TemporaryPasswordSerializer(serializers.Serializer):
    temporary_password = serializers.CharField()


class AccountCommandResponseSerializer(serializers.Serializer):
    employee = EmployeeHRSerializer()
    temporary_password = serializers.CharField(required=False, allow_null=True, help_text='Returned once only; null for an idempotent replay.')


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(write_only=True)
    new_password = serializers.CharField(write_only=True)


class EmploymentCommandSerializer(serializers.Serializer):
    command = serializers.ChoiceField(choices=["pause", "terminate", "reactivate"])
    note = serializers.CharField(min_length=1, max_length=2000)


class EmploymentHistorySerializer(serializers.ModelSerializer):
    from_label = serializers.CharField(source="get_from_status_display", read_only=True)
    to_label = serializers.CharField(source="get_to_status_display", read_only=True)
    actor_name = serializers.CharField(source="actor.employee_profile.display_name", read_only=True)

    class Meta:
        model = EmploymentTransition
        fields = ["uuid", "from_status", "from_label", "to_status", "to_label", "note", "actor_name", "effective_at"]


class MembershipHistorySerializer(serializers.ModelSerializer):
    from_team_name = serializers.CharField(source="from_team.name", read_only=True, allow_null=True)
    to_team_name = serializers.CharField(source="to_team.name", read_only=True, allow_null=True)
    actor_name = serializers.CharField(source="actor.employee_profile.display_name", read_only=True)

    class Meta:
        model = TeamMembershipHistory
        fields = ["uuid", "from_team", "from_team_name", "to_team", "to_team_name", "actor_name", "effective_at"]


class EmployeeHistorySerializer(serializers.Serializer):
    employment = EmploymentHistorySerializer(many=True)
    membership = MembershipHistorySerializer(many=True)


class AccessUpdateSerializer(serializers.Serializer):
    employee_uuid = serializers.UUIDField()
    bundle = serializers.ChoiceField(choices=["staff", "leader", "hr", "ceo"])


class AccessAccountSerializer(serializers.Serializer):
    employee_uuid = serializers.UUIDField()
    employee_code = serializers.CharField()
    display_name = serializers.CharField()
    team_name = serializers.CharField(allow_null=True)
    username = serializers.CharField(allow_null=True)
    account_active = serializers.BooleanField()
    groups = serializers.ListField(child=serializers.CharField())
    capabilities = serializers.ListField(child=serializers.CharField())


class AuditEventSerializer(serializers.ModelSerializer):
    actor_name = serializers.SerializerMethodField()

    def to_representation(self, instance):
        data = super().to_representation(instance)
        from .attendance_access import can_view_attendance_code
        if not can_view_attendance_code(getattr(self.context.get('request'), 'user', None)):
            data['changes'] = {k:v for k,v in data['changes'].items() if k != 'attendance_code'}
        return data

    def get_actor_name(self, event) -> str | None:
        if not event.actor_id:
            return None
        employee = getattr(event.actor, "employee_profile", None)
        return (employee.display_name or employee.employee_code) if employee else event.actor.username

    class Meta:
        model = AuditEvent
        fields = ["uuid", "actor_name", "action", "target_type", "target_uuid", "changes", "correlation_id", "created_at"]


class ImportResultSerializer(serializers.Serializer):
    created = serializers.IntegerField()


class PromotionSerializer(serializers.Serializer):
    note = serializers.CharField(min_length=1, max_length=1000)


class MembershipSerializer(serializers.Serializer):
    team_uuid = serializers.UUIDField(allow_null=True)


class LeadershipSerializer(serializers.Serializer):
    employee_uuid = serializers.UUIDField()


class TeamLeadershipSerializer(serializers.ModelSerializer):
    leader_name = serializers.CharField(source="leader.display_name", read_only=True)
    leader_code = serializers.CharField(source="leader.employee_code", read_only=True)

    class Meta:
        model = TeamLeadership
        fields = ["uuid", "leader", "leader_name", "leader_code", "created_at"]


class ApiErrorSerializer(serializers.Serializer):
    code = serializers.CharField()
    detail = serializers.CharField()
    correlation_id = serializers.UUIDField()
    errors = serializers.DictField(required=False)
