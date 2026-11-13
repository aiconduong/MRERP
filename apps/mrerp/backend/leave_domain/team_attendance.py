"""Private HR publications with optional atomic attendance import."""
from io import BytesIO
from decimal import Decimal
from zipfile import ZipFile

from django.db import transaction, IntegrityError
from django.db.models import Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema, extend_schema_field
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser, JSONParser
from rest_framework.response import Response

from config.file_storage import delete_stored_file, protected_file_response, save_upload, validate_upload
from people_domain.access import get_actor_employee
from people_domain.models import Employee, Team, TeamLeadership
from people_domain.services import audit
from people_domain.views import require_capability
from .models import TeamAttendanceBoard, TeamAttendancePublication
from .services import month_bounds
from .board_periods import board_periods, board_period
from .attendance_parser import parse_workbook
from .actual_attendance import (IMPORT, TEAM, COMPANY as ACTUAL_COMPANY, CommitSerializer,
                                commit_batch, prepare_batch, preview_payload, ImportConflict)
from .source_retention import expires_at, source_available, retained_preview

VIEW = 'leave_domain.view_team_attendance_board'
COMPANY = 'leave_domain.view_company_attendance_board'
PUBLISH = 'leave_domain.publish_team_attendance_board'


class BoardConflict(APIException):
    status_code = 409
    default_detail = 'Team/kỳ này đã có phiên bản mới. Hãy quay lại và xem trước file lần nữa.'


class SourceExpired(APIException):
    status_code = 410
    default_detail = 'File gốc đã hết thời gian lưu 3 tháng. Số công đã nhập và lịch sử vẫn được giữ.'
    default_code = 'attendance_source_expired'


def visible_teams(user):
    actor = get_actor_employee(user)
    require_capability(user, VIEW)
    teams = Team.objects.filter(is_active=True)
    if user.has_perm(COMPANY):
        return teams
    led = TeamLeadership.objects.filter(leader=actor).values_list('team_id', flat=True)
    return teams.filter(Q(pk=actor.team_id) | Q(pk__in=led))


class BoardUploadSerializer(serializers.Serializer):
    team_uuid = serializers.UUIDField()
    month = serializers.RegexField(r'^\d{4}-\d{2}$')
    period = serializers.CharField(max_length=16, default='month')
    title = serializers.CharField(max_length=200)
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True, default='')
    file = serializers.FileField()
    read_attendance = serializers.BooleanField(default=False)
    replaces_uuid = serializers.UUIDField(required=False)


class BoardPublishSerializer(serializers.Serializer):
    mappings = serializers.DictField(child=serializers.UUIDField(), required=False,
        help_text='Required for a draft linked to an attendance import; omit for original-source-only publication.')
    replace_existing = serializers.BooleanField(default=False)


class BoardSerializer(serializers.ModelSerializer):
    team_uuid = serializers.UUIDField(source='board.team_id')
    team_name = serializers.CharField(source='board.team.name')
    month = serializers.SerializerMethodField()
    period = serializers.CharField(source='board.period', read_only=True)
    period_label = serializers.SerializerMethodField()
    start_date = serializers.SerializerMethodField()
    end_date = serializers.SerializerMethodField()
    file_kind = serializers.SerializerMethodField()
    download_url = serializers.SerializerMethodField()
    preview_url = serializers.SerializerMethodField()
    author = serializers.SerializerMethodField()
    is_latest = serializers.SerializerMethodField()
    attendance_preview = serializers.SerializerMethodField()
    preview = serializers.SerializerMethodField()
    file_available = serializers.SerializerMethodField()
    file_expires_at = serializers.SerializerMethodField()

    class Meta:
        model = TeamAttendancePublication
        fields = ['uuid', 'team_uuid', 'team_name', 'month', 'period', 'period_label', 'start_date', 'end_date', 'title', 'note', 'filename', 'file_kind',
                  'size', 'version', 'created_at', 'published_at', 'author', 'is_latest',
                  'download_url', 'preview_url', 'preview', 'attendance_preview',
                  'file_available', 'file_expires_at']

    @extend_schema_field(OpenApiTypes.BOOL)
    def get_file_available(self, obj): return source_available(obj)

    @extend_schema_field(OpenApiTypes.DATETIME)
    def get_file_expires_at(self, obj): return expires_at(obj)

    @extend_schema_field(OpenApiTypes.OBJECT)
    def get_preview(self, obj):
        return obj.preview if source_available(obj) else retained_preview(obj)

    @extend_schema_field({"type": "object", "nullable": True})
    def get_attendance_preview(self, obj):
        user = getattr(self.context.get('request'), 'user', None)
        from people_domain.attendance_access import can_view_attendance_code
        if not can_view_attendance_code(user):
            return None
        if (source_available(obj) and not obj.published_at and obj.attendance_import_id and user
                and obj.created_by_id == user.pk and user.has_perm(IMPORT)):
            return preview_payload(obj.attendance_import)
        return None

    @extend_schema_field(OpenApiTypes.STR)
    def get_month(self, obj): return obj.board.month.strftime('%Y-%m')

    @extend_schema_field(OpenApiTypes.STR)
    def get_period_label(self, obj): return board_period(self.get_month(obj), obj.board.period)['label']

    @extend_schema_field(OpenApiTypes.DATE)
    def get_start_date(self, obj): return board_period(self.get_month(obj), obj.board.period)['start_date']

    @extend_schema_field(OpenApiTypes.DATE)
    def get_end_date(self, obj): return board_period(self.get_month(obj), obj.board.period)['end_date']

    @extend_schema_field(OpenApiTypes.STR)
    def get_file_kind(self, obj): return 'sheet' if obj.filename.lower().endswith('.xlsx') else 'image'

    @extend_schema_field(OpenApiTypes.URI)
    def get_download_url(self, obj): return f'/api/v1/leave/team-boards/{obj.pk}/download/'

    @extend_schema_field(OpenApiTypes.URI)
    def get_preview_url(self, obj): return f'/api/v1/leave/team-boards/{obj.pk}/preview-file/'

    @extend_schema_field(OpenApiTypes.STR)
    def get_author(self, obj):
        profile = getattr(obj.created_by, 'employee_profile', None)
        return profile.display_name if profile else 'HR'

    @extend_schema_field(OpenApiTypes.BOOL)
    def get_is_latest(self, obj): return bool(obj.version and obj.version == obj.board.version)


class BoardOptionsSerializer(serializers.Serializer):
    teams = serializers.ListField(child=serializers.DictField())
    can_publish = serializers.BooleanField()
    periods = serializers.ListField(child=serializers.DictField())


class BoardRosterSerializer(serializers.Serializer):
    code = serializers.CharField()
    name = serializers.CharField()
    days = serializers.ListField(child=serializers.DictField())
    total = serializers.DecimalField(max_digits=20, decimal_places=8, allow_null=True)


class BoardSummarySerializer(BoardSerializer):
    class Meta(BoardSerializer.Meta):
        fields = [field for field in BoardSerializer.Meta.fields if field not in ('preview', 'attendance_preview')]


def monthly_grid(source, mappings=None):
    employees = {str(e.pk): e for e in Employee.objects.filter(pk__in=(mappings or {}).values())}
    result = []
    for item in source['employees']:
        employee = employees.get((mappings or {}).get(item['code']))
        days = [{'date': r['date'], 'workdays': r['workdays']} for r in item['rows']]
        numbers = [Decimal(d['workdays']) for d in days if d['workdays'] is not None]
        result.append({'code': employee.employee_code if employee else item['code'],
                       'name': employee.display_name if employee else item['name'], 'days': days,
                       'total': str(sum(numbers, Decimal(0))) if numbers else None})
    return result


def sheet_preview(content):
    try:
        with ZipFile(BytesIO(content)) as archive:
            entries = archive.infolist()
            if len(entries) > 1000 or sum(item.file_size for item in entries) > 100 * 1024 * 1024:
                raise ValidationError({'file': 'Excel quá lớn sau giải nén.'})
            names = {item.filename.lower() for item in entries}
            if any('vbaproject' in name or name.startswith('xl/embeddings/') for name in names):
                raise ValidationError({'file': 'Không nhận file có macro hoặc nội dung nhúng.'})
            if '[content_types].xml' not in names or 'xl/workbook.xml' not in names:
                raise ValidationError({'file': 'File không phải workbook XLSX hợp lệ.'})
        from .sheet_viewer import formatted_preview
        preview = formatted_preview(content)
        if not preview['sheets']: raise ValidationError({'file': 'Workbook không có sheet hiển thị.'})
        return preview
    except ValidationError:
        raise
    except Exception as exc:
        raise ValidationError({'file': 'Không đọc được Excel. Hãy kiểm tra và lưu lại dưới dạng XLSX.'}) from exc


class TeamAttendanceViewSet(viewsets.GenericViewSet):
    serializer_class = BoardSerializer
    queryset = TeamAttendancePublication.objects.none()
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_queryset(self):
        teams = visible_teams(self.request.user)
        rows = TeamAttendancePublication.objects.select_related('board__team', 'created_by__employee_profile').filter(board__team__in=teams)
        visible = Q(published_at__isnull=False)
        if self.request.user.has_perm(PUBLISH):
            visible |= Q(created_by=self.request.user)
        return rows.filter(visible)

    @extend_schema(parameters=[OpenApiParameter('month', OpenApiTypes.STR)], responses=BoardOptionsSerializer)
    @action(detail=False, methods=['get'])
    def options(self, request):
        return Response({'teams': [{'uuid': str(team.pk), 'name': team.name, 'code': team.code}
                                   for team in visible_teams(request.user).order_by('name')],
                         'can_publish': request.user.has_perm(PUBLISH),
                         'periods': board_periods(request.query_params.get('month', timezone.localdate().strftime('%Y-%m')))})

    @extend_schema(parameters=[OpenApiParameter('team_uuid', OpenApiTypes.UUID, required=True)], responses=BoardRosterSerializer(many=True))
    @action(detail=False, methods=['get'])
    def roster(self, request):
        actor = get_actor_employee(request.user)
        team_id = serializers.UUIDField().run_validation(request.query_params.get('team_uuid'))
        team = get_object_or_404(visible_teams(request.user), pk=team_id)
        employees = Employee.objects.filter(team=team, employment_status__in=['official', 'probation'])
        can_read_roster = request.user.has_perm(ACTUAL_COMPANY) or (
            request.user.has_perm(TEAM) and TeamLeadership.objects.filter(team=team, leader=actor).exists())
        if not can_read_roster:
            employees = employees.filter(pk=actor.pk)
        return Response([{'code': e.employee_code, 'name': e.display_name, 'days': [], 'total': None}
                         for e in employees.order_by('employee_code')])

    @extend_schema(parameters=[OpenApiParameter('month', OpenApiTypes.STR, required=True), OpenApiParameter('team_uuid', OpenApiTypes.UUID, required=True), OpenApiParameter('period', OpenApiTypes.STR)], responses=BoardSummarySerializer(many=True))
    def list(self, request):
        month, _ = month_bounds(request.query_params.get('month', ''))
        period = board_period(month.strftime('%Y-%m'), request.query_params.get('period', 'month'))
        team_id = serializers.UUIDField().run_validation(request.query_params.get('team_uuid'))
        get_object_or_404(visible_teams(request.user), pk=team_id)
        rows = self.get_queryset().filter(board__team_id=team_id, board__month=month, board__period=period['key'], published_at__isnull=False).order_by('-version')
        return Response(BoardSummarySerializer(rows, many=True).data)

    @extend_schema(responses=BoardSerializer)
    def retrieve(self, request, pk=None):
        return Response(self.get_serializer(self.get_object()).data)

    @extend_schema(request=BoardUploadSerializer, responses={201: BoardSerializer})
    @action(detail=False, methods=['post'], url_path='upload-preview')
    def upload_preview(self, request):
        get_actor_employee(request.user)
        require_capability(request.user, PUBLISH)
        serializer = BoardUploadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        values = serializer.validated_data
        team = get_object_or_404(visible_teams(request.user), pk=values['team_uuid'])
        month, _ = month_bounds(values['month'])
        period = board_period(values['month'], values['period'])
        replacement = None
        if values.get('replaces_uuid'):
            replacement = get_object_or_404(self.get_queryset(), pk=values['replaces_uuid'], published_at__isnull=False)
            if (replacement.board.team_id != team.pk or replacement.board.month != month
                    or replacement.board.period != period['key']
                    or replacement.filename.lower().endswith('.xlsx')):
                raise ValidationError('Chỉ thay ảnh trong đúng Team, tháng và kỳ của ảnh hiện tại.')
            if replacement.version != replacement.board.version:
                raise BoardConflict('Ảnh này không còn là bản mới nhất. Hãy mở lại bảng công.')
        upload = values['file']
        _, extension, _ = validate_upload(upload)
        if replacement and extension not in {'.png', '.jpg', '.jpeg'}:
            raise ValidationError({'file': 'Thay ảnh chỉ nhận PNG/JPG tối đa 10 MB.'})
        if period['key'] != 'month' and extension not in {'.png', '.jpg', '.jpeg'}:
            raise ValidationError({'file': 'Kỳ tuần chỉ nhận ảnh PNG/JPG. Chọn Cả tháng để nhập Excel.'})
        if 'period' in request.data and period['key'] == 'month' and extension != '.xlsx' and not replacement:
            raise ValidationError({'file': 'Cả tháng nhận Excel XLSX. Chọn một tuần để đăng ảnh.'})
        if extension not in {'.png', '.jpg', '.jpeg', '.xlsx'}:
            raise ValidationError({'file': 'Chỉ nhận PNG, JPG hoặc XLSX tối đa 10 MB.'})
        content = upload.read() if extension == '.xlsx' else None
        preview = sheet_preview(content) if content else {}
        parsed = None
        if content and values['read_attendance']:
            require_capability(request.user, IMPORT)
            try:
                parsed = parse_workbook(content)
            except ValidationError as exc:
                if 'Không tìm thấy sheet Chi Tiet' not in str(exc.detail):
                    raise
                preview['attendance_notice'] = 'Excel này chỉ đăng nguyên bảng, chưa cập nhật số công cá nhân. Mẫu đọc công cần sheet Chi Tiet.'
            if parsed:
                if parsed.get('format') == 'hr-month-v1':
                    raise ValidationError('File công toàn công ty: dùng Nhập Excel trong bảng công tháng để ghép nhân sự; không đăng file này cho cả Team.')
                if parsed['month'] != values['month']:
                    raise ValidationError(f"File thuộc tháng {parsed['month']}, khác tháng đã chọn.")
                preview['monthly_grid'] = monthly_grid(parsed)
        upload.seek(0)
        stored = save_upload(upload, 'attendance-team')
        try:
            with transaction.atomic():
                get_object_or_404(Team.objects.select_for_update(), pk=team.pk, is_active=True)
                board, _ = TeamAttendanceBoard.objects.get_or_create(team=team, month=month, period=period['key'])
                if replacement and replacement.version != board.version:
                    raise BoardConflict()
                batch = prepare_batch(request.user, upload.name, content, parsed, team, values['month']) if parsed else None
                item = TeamAttendancePublication.objects.create(board=board, title=values['title'], note=values['note'],
                    filename=stored['original_name'], storage_key=stored['storage_key'], content_type=stored['content_type'],
                    size=stored['size'], preview=preview, attendance_import=batch,
                    created_by=request.user, baseline_version=board.version)
                audit(actor=request.user, action='attendance.board.previewed', target=item,
                      changes={'team_uuid': str(team.pk), 'month': values['month'], 'period': period['key'],
                               **({'replaces_uuid': str(replacement.pk)} if replacement else {})})
        except Exception:
            delete_stored_file(stored['storage_key'])
            raise
        return Response(self.get_serializer(item).data, status=201)

    @extend_schema(request=BoardPublishSerializer, responses=BoardSerializer)
    @action(detail=True, methods=['post'])
    def publish(self, request, pk=None):
        try:
            return self._publish(request, pk)
        except IntegrityError as exc:
            raise ImportConflict() from exc

    def _publish(self, request, pk):
        get_actor_employee(request.user)
        require_capability(request.user, PUBLISH)
        item = self.get_object()
        if item.created_by_id != request.user.pk: raise Http404
        with transaction.atomic():
            board = TeamAttendanceBoard.objects.select_for_update().get(pk=item.board_id)
            item = TeamAttendancePublication.objects.select_for_update().get(pk=item.pk)
            if not item.published_at:
                if not source_available(item): raise SourceExpired()
                if board.version != item.baseline_version: raise BoardConflict()
                if item.attendance_import_id:
                    payload = CommitSerializer(data=request.data)
                    payload.is_valid(raise_exception=True)
                    batch = commit_batch(request.user, item.attendance_import_id, **payload.validated_data)
                    item.preview = {**item.preview, 'monthly_grid': monthly_grid(batch.source, batch.mappings)}
                board.version += 1
                board.save(update_fields=['version', 'updated_at'])
                item.version = board.version
                item.published_at = timezone.now()
                item.save(update_fields=['version', 'published_at', 'preview', 'updated_at'])
                audit(actor=request.user, action='attendance.board.published', target=item,
                      changes={'team_uuid': str(board.team_id), 'month': board.month.strftime('%Y-%m'), 'period': board.period, 'version': item.version})
            item.board = board
        return Response(self.get_serializer(item).data)

    @extend_schema(request=None, responses={204: None})
    def destroy(self, request, pk=None):
        require_capability(request.user, PUBLISH)
        item = self.get_object()
        if item.created_by_id != request.user.pk: raise Http404
        with transaction.atomic():
            TeamAttendanceBoard.objects.select_for_update().get(pk=item.board_id)
            item = TeamAttendancePublication.objects.select_for_update().get(pk=item.pk)
            if item.published_at: raise ValidationError('Không xóa bảng công đã đăng.')
            key = item.storage_key
            item.delete()
            transaction.on_commit(lambda: delete_stored_file(key))
        return Response(status=204)

    @extend_schema(responses=OpenApiTypes.BINARY)
    @action(detail=True, methods=['get'])
    def download(self, request, pk=None):
        item = self.get_object()
        if not source_available(item): raise SourceExpired()
        try:
            return protected_file_response(item.storage_key, item.filename, item.content_type)
        except FileNotFoundError as exc:
            raise Http404 from exc

    @extend_schema(responses=OpenApiTypes.BINARY)
    @action(detail=True, methods=['get'], url_path='preview-file')
    def preview_file(self, request, pk=None):
        item = self.get_object()
        response = self.download(request, pk)
        if not item.filename.lower().endswith('.xlsx'):
            response['Content-Disposition'] = 'inline'
        return response
