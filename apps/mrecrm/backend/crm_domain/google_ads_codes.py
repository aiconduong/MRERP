"""ADR-0096 (user 20/11/2026): Ads codes on Google campaign names (TULT, DONGNT…) -> the Team's ERP people.

CEO or the Team's Leader add/remove; everyone who can open the Google connection reads. User 26/11/2026: each Team
has its own code table (a code belongs to one person inside the Team; another Team may use the same code)."""
import re

from django.db import IntegrityError, transaction
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .google_ads import scope
from .erp_ads_codes import ERP_SOURCE
from .models import AdsCodeAlias, AdsCodeFix, Audit

CODE = re.compile(r'\w{2,20}')  # 01/12/2026: same rule as google_cost.unknown_code (ĐAIGG)


def people(ctx, team):
    """The Team's people, including those who left (plan approved 20/11/2026: codes stay with their person)."""
    staff = list(ctx.get('performance_employees', ctx.get('employees', []))) + list(ctx.get('former_employees', []))
    return {str(e['uuid']): e for e in staff if str(e.get('team_uuid')) == str(team)}


def left(person):
    return bool(person) and person.get('status') in {'terminated', 'paused'}


def pickable(person):
    """User 26/11/2026: only someone whose row the cost report shows (an Ads title, not Leader/CEO) can take a code;
    otherwise the money would sit on a hidden row."""
    from .ads_participation import ADS_TITLES
    # User 01/12/2026 ("Gán mã TAMVD cho Leader Tâm"): a Leader may own a code; the cost report then shows the
    # Leader's row in Tổng hợp MKT (ads_participation.filter_ads_report), without a tab or a ranking.
    if bool(person) and person.get('rank') == 'leader':
        return True
    return bool(person) and person.get('job_title') in ADS_TITLES and person.get('rank') not in {'leader', 'manager', 'ceo'}


def codes_payload(ctx, team):
    staff = people(ctx, team)
    rows = AdsCodeAlias.objects.filter(team_uuid=team).order_by('code')
    return [{'uuid': str(r.pk), 'code': r.code, 'employee_uuid': str(r.employee_uuid),
             'employee_name': staff.get(str(r.employee_uuid), {}).get('name', ''),
             'employee_code': staff.get(str(r.employee_uuid), {}).get('code', ''),
             'active': str(r.employee_uuid) in staff and not left(staff.get(str(r.employee_uuid))),
             'former': left(staff.get(str(r.employee_uuid))), 'left_on': (staff.get(str(r.employee_uuid)) or {}).get('left_on'),
             # HR rule (20/11/2026): a person keeps their code until they leave; then it is retired, never moved.
             'locked': left(staff.get(str(r.employee_uuid))),
             'from_erp': r.created_by == ERP_SOURCE} for r in rows]  # ADR-0121: changed on the ERP profile only


def suggested(ctx, team):
    """Codes on this month's campaign names of the Team's Google accounts that no person or code owns yet."""
    from django.utils import timezone
    from .google_cost import owners, team_accounts, unknown_code
    from .models import GoogleAdsCampaignDay
    owner = owners(ctx, team)
    first = timezone.localdate().replace(day=1)
    names = GoogleAdsCampaignDay.objects.filter(account__in=team_accounts(team), date__gte=first).values_list('name', flat=True).distinct()
    from .ads_code_fix import canonical_name
    names = [canonical_name(team, n) for n in names]  # ADR-0118: a fixed typo is not a code of its own
    return sorted({unknown_code(n) for n in names if unknown_code(n) and owner(n) is None})


def fixes_payload(team):
    return [{'uuid': str(f.pk), 'wrong': f.wrong, 'right': f.right, 'created_at': f.created_at}
            for f in AdsCodeFix.objects.filter(team_uuid=team).order_by('wrong')]


class GoogleAdsCodesView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        team = scope(request, request.query_params.get('team'))
        staff = sorted(people(request.auth, team).values(), key=lambda e: (e.get('name') or '', e.get('code') or ''))
        return Response({'codes': codes_payload(request.auth, team), 'suggested': suggested(request.auth, team),
                         'fixes': fixes_payload(team),
                         'people': [{'uuid': str(e['uuid']), 'name': e.get('name', ''), 'code': e.get('code', ''),
                                     'former': left(e), 'left_on': e.get('left_on'), 'pickable': pickable(e)} for e in staff]},
                        headers={'Cache-Control': 'private, no-store'})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if set(data) != {'team', 'code', 'employee'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team = scope(request, data['team'], write=True)
        code = ' '.join(str(data['code']).upper().split())
        if not CODE.fullmatch(code):
            raise ValidationError('Mã Ads gồm 2–20 chữ in hoa, số hoặc dấu gạch dưới, ví dụ TULT.')
        employee = people(request.auth, team).get(str(data['employee']))
        if not employee:
            raise ValidationError('Nhân sự không thuộc Team này.')
        if not pickable(employee):
            raise ValidationError('Hồ sơ ERP của người này chưa có chức danh Ads (Ads Google, Ads Facebook…). Nhờ HCNS sửa chức danh rồi gắn lại.')
        if AdsCodeAlias.objects.filter(team_uuid=team, code=code).exists():
            raise ValidationError(f'Mã {code} đã gắn cho một nhân sự khác trong Team.')
        try:
            with transaction.atomic():
                row = AdsCodeAlias.objects.create(team_uuid=team, code=code, employee_uuid=employee['uuid'],
                                                  created_by=request.auth['employee_uuid'])
                Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='ads_code_added', kind='google',
                                     object_uuid=row.pk, before={}, after={'code': code, 'employee': str(employee['uuid'])})
                from .ads_code_fix import release_code  # ADR-0122: orders shown under the code move to the person
                release_code(team, code, employee['uuid'], employee.get('name', ''))
        except IntegrityError:
            raise ValidationError(f'Mã {code} đã gắn cho một nhân sự khác trong Team.')
        return Response({'codes': codes_payload(request.auth, team)}, status=201)


class GoogleAdsCodeView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def delete(self, request, uuid):
        row = AdsCodeAlias.objects.filter(pk=uuid).first()
        if not row:
            raise NotFound('Không tìm thấy mã Ads.')
        team = scope(request, str(row.team_uuid), write=True)
        if left(people(request.auth, team).get(str(row.employee_uuid))):
            raise ValidationError(f'Mã {row.code} đã xóa sổ: người này đã nghỉ, mã không gỡ và không cấp lại.')
        if row.created_by == ERP_SOURCE:
            raise ValidationError(f'Mã {row.code} lấy từ hồ sơ nhân sự ERP. Sửa hoặc xóa ở ô Mã Ads trong hồ sơ.')
        with transaction.atomic():
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='ads_code_removed', kind='google',
                                 object_uuid=row.pk, before={'code': row.code, 'employee': str(row.employee_uuid)}, after={})
            row.delete()
        return Response({'codes': codes_payload(request.auth, team)})


class AdsCodeFixesView(APIView):
    """ADR-0118 (user 28/11/2026): CEO or the Team's Leader fixes a typo'd code in place (THANHTT -> THANHNN); the
    report reads it as the right code at once. Matched on the code only, never on a name."""
    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        if set(data) != {'team', 'wrong', 'right'}:
            raise ValidationError('Dữ liệu không hợp lệ.')
        team = scope(request, data['team'], write=True)
        wrong, right = (' '.join(str(data[k]).upper().split()) for k in ('wrong', 'right'))
        if not CODE.fullmatch(wrong) or not CODE.fullmatch(right):
            raise ValidationError('Mã chỉ gồm chữ in hoa, số và dấu _ (2–20 ký tự).')
        if wrong == right:
            raise ValidationError('Mã mới trùng mã cũ.')
        owner = AdsCodeAlias.objects.filter(team_uuid=team, code=wrong).first()
        if owner:
            name = people(request.auth, team).get(str(owner.employee_uuid), {}).get('name', 'một nhân sự')
            raise ValidationError(f'Mã {wrong} đang gắn cho {name}. Bỏ gắn trước khi sửa mã.')
        current = dict(AdsCodeFix.objects.filter(team_uuid=team).values_list('wrong', 'right'))
        final = current.get(right, right)  # one level: point at the end of a chain
        if final == wrong:
            raise ValidationError(f'Không sửa vòng: {right} đang được tính là {wrong}.')
        with transaction.atomic():
            # Codes already fixed to `wrong` now point at the final code too (never a chain).
            moved = list(AdsCodeFix.objects.select_for_update().filter(team_uuid=team, right=wrong))
            for fix in moved:
                fix.delete()
                AdsCodeFix.objects.create(team_uuid=team, wrong=fix.wrong, right=final, created_by=request.auth['employee_uuid'])
            before = AdsCodeFix.objects.filter(team_uuid=team, wrong=wrong).first()
            if before:
                before.delete()  # a re-edit is a new row (new time), so report caches see the change
            row = AdsCodeFix.objects.create(team_uuid=team, wrong=wrong, right=final, created_by=request.auth['employee_uuid'])
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='ads_code_fixed', kind='google', object_uuid=row.pk,
                                 before={'right': before.right} if before else {}, after={'team': str(team), 'wrong': wrong, 'right': final})
        return Response({'fixes': fixes_payload(team)}, status=201)


class AdsCodeFixView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def delete(self, request, uuid):
        row = AdsCodeFix.objects.filter(pk=uuid).first()
        if not row:
            raise NotFound('Không tìm thấy mã đã sửa.')
        team = scope(request, str(row.team_uuid), write=True)
        with transaction.atomic():
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='ads_code_fix_undone', kind='google', object_uuid=row.pk,
                                 before={'team': str(team), 'wrong': row.wrong, 'right': row.right}, after={})
            row.delete()
        return Response({'fixes': fixes_payload(team)})
