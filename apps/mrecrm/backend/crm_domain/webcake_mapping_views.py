from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Internal, optimistic-concurrency protected shared mapping configuration."""
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.exceptions import PermissionDenied, ValidationError
from .models import WebcakeEmployeeConnection, Audit
from .services import Conflict


class WebcakeMappingView(APIView):
    def connection(self, request, uuid, *, write=False):
        if request.auth.get('role') not in {'ceo','accountant'}:
            raise PermissionDenied('Chỉ CEO/Kế toán được quản lý mapping dùng chung.')
        qs = WebcakeEmployeeConnection.objects.filter(enabled=True)
        if write: qs = qs.select_for_update()
        return get_object_or_404(qs, pk=uuid)

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, uuid):
        row=self.connection(request, uuid)
        from .webcake_team_mapping import team_policy
        configured=team_policy(row.team_uuid)
        if configured is not None:
            return Response({**configured, 'read_only':True, 'managed_by':'team_config_file'})
        return Response(row.policy.get('form_mapping', {'version':0,'product_aliases':{}}))

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    @transaction.atomic
    def post(self, request, uuid):
        row=self.connection(request, uuid, write=True)
        from .webcake_team_mapping import team_policy
        if team_policy(row.team_uuid) is not None:
            raise ValidationError('Team dùng file cấu hình chung; không ghi đè bằng cấu hình nhân sự.')
        old=row.policy.get('form_mapping', {'version':0})
        b=request.data
        if type(b.get('version')) is not int or b['version']!=old['version']: raise Conflict()
        reason=b.get('reason')
        aliases=b.get('product_aliases')
        if not isinstance(reason,str) or not reason.strip() or len(reason)>1000:
            raise ValidationError('Cần lý do xác nhận mapping.')
        if not isinstance(aliases,dict) or len(aliases)>500:
            raise ValidationError('Danh sách alias không hợp lệ.')
        cleaned={}
        for key,value in aliases.items():
            if not isinstance(value,str) or not 1<=len(key.strip())<=200 or not 1<=len(value.strip())<=200 or key.strip().casefold() in {'product','váy','sách','combo','currency','null'}:
                raise ValidationError('Alias phải xác định sản phẩm cụ thể, không dùng tên chung.')
            canonical=key.strip().casefold()
            if canonical in cleaned and cleaned[canonical]!=value.strip(): raise ValidationError('Alias mâu thuẫn.')
            cleaned[canonical]=value.strip()
        if any(cleaned.get(k)!=v for k,v in old.get('product_aliases',{}).items()):
            raise ValidationError('Không đổi hoặc xóa alias đã xác nhận; cần đối chiếu lịch sử trước.')
        currency=b.get('default_currency','')
        meaning=b.get('structured_price_meaning','')
        if currency not in {'','VND'} or meaning not in {'','merchandise','includes_shipping','zero_shipping_only'}:
            raise ValidationError('Tiền tệ hoặc ý nghĩa giá chưa hỗ trợ.')
        new=dict(version=old['version']+1,default_currency=currency,
                 structured_price_meaning=meaning,product_aliases=cleaned)
        row.policy={**row.policy,'form_mapping':new};row.save(update_fields=['policy'])
        Audit.objects.create(actor_uuid=request.auth['employee_uuid'],action='webcake.mapping',kind='webcake',
            object_uuid=row.pk,before=old,after=new,reason=reason.strip())
        return Response(new)
