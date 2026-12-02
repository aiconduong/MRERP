"""ADR-0111: "Khóa POS" in the LadiPage tile (Cấu hình kết nối → Doanh số). Leader of the Team or CEO only.

Never returns the key (4 last characters only) nor a customer name; preview phones are masked.
"""
import hashlib
from datetime import date

from django.db import transaction
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Audit, PosConnection, PosKey, PosShop


def allowed(request, team, write=True):
    from .webcake_manage import require_connections
    from .webcake_teams import require_team
    require_connections(request.auth)
    require_team(request.auth, team, write)


def status(team):
    from .pos_client import read_key
    connection = PosConnection.objects.filter(pk=team).first()
    keys = list(PosKey.objects.filter(team_uuid=team).order_by('created_at', 'uuid'))
    hints = {k.pk: k.key_hint for k in keys}
    shops = []
    for shop in PosShop.objects.filter(team_uuid=team).order_by('name', 'shop_id'):
        shops.append({'shop_id': shop.shop_id, 'name': shop.name, 'currency': shop.currency, 'enabled': shop.enabled,
                      'key_id': str(shop.key_id) if shop.key_id else '', 'key_hint': hints.get(shop.key_id, ''),
                      'state': 'off' if not shop.enabled else 'error' if shop.last_error else 'ok' if shop.last_ok_at else 'waiting',
                      'last_error': shop.last_error, 'last_ok_at': shop.last_ok_at})
    others = list(PosShop.objects.filter(team_uuid__isnull=False).exclude(team_uuid=team).values_list('shop_id', flat=True))
    own = {s['shop_id'] for s in shops}
    seen = {shop for k in keys for shop in (k.shops_seen or [])}
    available = [{'shop_id': s.shop_id, 'name': s.name} for s in PosShop.objects.filter(pk__in=seen, team_uuid__isnull=True).order_by('name')]
    return {'keys': [{'id': str(k.pk), 'key_hint': k.key_hint, 'listing': bool(k.key_revision and k.shops_revision != k.key_revision),
                      'error': k.last_error, 'configured': bool(read_key(k.pk)), 'counts_from': k.counts_from,
                      'shops': sum(1 for s in shops if s['key_id'] == str(k.pk))} for k in keys],
            'configured': any(read_key(k.pk) for k in keys), 'key_hint': keys[0].key_hint if keys else '',
            'only_ladipage': connection.only_ladipage if connection else True,
            'field_map': connection.field_map if connection else {}, 'note_fields': connection.note_fields if connection else [],
            'confirmed_at': min((k.counts_from for k in keys if k.counts_from), default=None),
            'preview': connection.preview if connection else [],
            'shops': shops, 'taken_shops': others, 'available_shops': [s for s in available if s['shop_id'] not in own],
            'listing': any(k.key_revision and k.shops_revision != k.key_revision for k in keys),
            'key_error': next((k.last_error for k in keys if k.last_error), ''),
            'errors': sum(1 for s in shops if s['state'] == 'error')}


MAX_KEYS = 10


class KeyInput(serializers.Serializer):
    team_uuid = serializers.UUIDField()
    key = serializers.CharField(max_length=200, trim_whitespace=True)
    key_id = serializers.UUIDField(required=False)  # replace this key; without it a new key is added


class ShopInput(serializers.Serializer):
    shop_id = serializers.RegexField(r'^\d{1,20}$')
    enabled = serializers.BooleanField()


class SettingsInput(serializers.Serializer):
    team_uuid = serializers.UUIDField()
    shops = ShopInput(many=True, required=False)
    field_map = serializers.DictField(child=serializers.CharField(max_length=60, allow_blank=True), required=False)
    only_ladipage = serializers.BooleanField(required=False)

    def validate_field_map(self, value):
        if set(value) - {'ads', 'product', 'link'}:
            raise serializers.ValidationError('Chỉ chọn được ô mã Ads, sản phẩm, link.')
        return {k: v for k, v in value.items() if v}


class PosView(APIView):
    @extend_schema(parameters=[OpenApiParameter('team', OpenApiTypes.UUID, required=True)], responses=OpenApiTypes.OBJECT)
    def get(self, request):
        team = request.query_params.get('team')
        allowed(request, team)
        return Response(status(team), headers={'Cache-Control': 'no-store'})

    @extend_schema(request=KeyInput, responses=OpenApiTypes.OBJECT)
    def put(self, request):
        """Add a POS account key, or replace one (`key_id`). User 01/12/2026: a Team keeps several keys and none
        overwrites another. crm-backend never calls POS (no egress): the history worker lists the key's shops within
        seconds and reads its orders of the last 30 days back."""
        import uuid as uuid_lib
        from . import pos_client
        from .pos_sync import BACK, day_start
        s = KeyInput(data=request.data)
        s.is_valid(raise_exception=True)
        team, key = str(s.validated_data['team_uuid']), s.validated_data['key']
        allowed(request, team)
        if not pos_client.KEY.fullmatch(key):
            raise ValidationError('Khóa POS không hợp lệ.')
        revision = hashlib.sha256(key.encode()).hexdigest()
        now = timezone.now()
        with transaction.atomic():
            keys = PosKey.objects.select_for_update().filter(team_uuid=team)
            same = keys.filter(key_revision=revision)
            if 'key_id' in s.validated_data:
                same = same.exclude(pk=s.validated_data['key_id'])
            if same.exists():
                raise ValidationError('Khóa này đã có trong Team.')
            if 'key_id' in s.validated_data:
                pos_key = keys.filter(pk=s.validated_data['key_id']).first()
                if pos_key is None:
                    raise ValidationError('Không tìm thấy khóa này trong Team.')
                before = {'key_hint': pos_key.key_hint}
            else:
                if keys.count() >= MAX_KEYS:
                    raise ValidationError('Mỗi Team tối đa %d khóa POS.' % MAX_KEYS)
                # The first key of a Team is named after the Team (the file of a key saved before 01/12).
                first = not keys.exists() and not PosKey.objects.filter(pk=team).exists()
                pos_key = PosKey(uuid=uuid_lib.UUID(team) if first else uuid_lib.uuid4(), team_uuid=team,
                                 counts_from=day_start(now) - BACK)
                before = {}
            pos_client.save_key(pos_key.uuid, key)
            pos_key.key_hint, pos_key.key_saved_at, pos_key.key_revision, pos_key.last_error = key[-4:], now, revision, ''
            pos_key.save()
            connection, _ = PosConnection.objects.get_or_create(team_uuid=team)
            connection.updated_by = request.auth.get('employee_uuid')
            connection.save(update_fields=['updated_by', 'updated_at'])
            # Orders read from POS are written with the Team's receiving key: make sure the Team has one.
            from .pos_orders import team_config
            if team_config(team) is None:
                from .webcake_teams import ensure_team_receiver
                ensure_team_receiver(request.auth, team)
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='pos.key_changed' if before else 'pos.key_added',
                                 kind='pos', object_uuid=team, before=before, after={'key_hint': pos_key.key_hint, 'key': str(pos_key.uuid)})
        return Response(status(team), headers={'Cache-Control': 'no-store'})

    @extend_schema(parameters=[OpenApiParameter('team', OpenApiTypes.UUID, required=True),
                               OpenApiParameter('key_id', OpenApiTypes.UUID, required=True)], responses=OpenApiTypes.OBJECT)
    def delete(self, request):
        """Remove one key: its shops stop being read (another key of the Team that sees a shop takes it over);
        orders already counted stay."""
        from . import pos_client
        team, key_id = request.query_params.get('team'), request.query_params.get('key_id')
        allowed(request, team)
        with transaction.atomic():
            pos_key = PosKey.objects.select_for_update().filter(team_uuid=team, pk=key_id).first()
            if pos_key is None:
                raise ValidationError('Không tìm thấy khóa này trong Team.')
            hint = pos_key.key_hint
            pos_client.delete_key(pos_key.uuid)
            pos_key.delete()  # its shops keep their Team, without a key until another key takes them over
            PosKey.objects.filter(team_uuid=team).update(shops_revision='')  # list again: adopt the orphan shops
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='pos.key_removed', kind='pos',
                                 object_uuid=team, before={'key_hint': hint, 'key': str(key_id)})
        return Response(status(team), headers={'Cache-Control': 'no-store'})

    @extend_schema(request=SettingsInput, responses=OpenApiTypes.OBJECT)
    def patch(self, request):
        """Shops used by the Team (a shop turned on counts from today; older orders never count)."""
        from . import pos_client
        s = SettingsInput(data=request.data)
        s.is_valid(raise_exception=True)
        team = str(s.validated_data['team_uuid'])
        allowed(request, team)
        with transaction.atomic():
            connection = PosConnection.objects.select_for_update().filter(pk=team).first()
            if not connection or not PosKey.objects.filter(team_uuid=team).exists():
                raise ValidationError('Dán khóa POS trước.')
            changed = []
            for item in s.validated_data.get('shops', []):
                shop = PosShop.objects.select_for_update().filter(pk=item['shop_id']).first()
                if shop is None:
                    raise ValidationError('Shop không có trong danh sách khóa đọc được.')
                if shop.team_uuid and str(shop.team_uuid) != team:
                    return Response({'detail': 'Shop này đã thuộc Team khác.'}, status=409)
                shop.team_uuid, shop.enabled = (team if item['enabled'] else None), item['enabled']
                if item['enabled'] and (shop.key_id is None or not PosKey.objects.filter(pk=shop.key_id, team_uuid=team).exists()):
                    # The Team's first key that reads this shop (user 01/12: several keys per Team).
                    shop.key = next((k for k in PosKey.objects.filter(team_uuid=team).order_by('created_at', 'uuid')
                                     if shop.shop_id in (k.shops_seen or [])), None)
                shop.save()
                changed.append(shop.shop_id)
            reset = False
            if 'field_map' in s.validated_data and s.validated_data['field_map'] != connection.field_map:
                connection.field_map, reset = s.validated_data['field_map'], True
            if 'only_ladipage' in s.validated_data and s.validated_data['only_ladipage'] != connection.only_ladipage:
                connection.only_ladipage, reset = s.validated_data['only_ladipage'], True
            if reset:
                connection.preview = []  # pages are read again with the new fields
            if not connection.confirmed_at and any(i['enabled'] for i in s.validated_data.get('shops', [])):
                connection.confirmed_at = timezone.now()  # counting starts the day a shop is used (user 28/11: one step)
            connection.updated_by = request.auth.get('employee_uuid')
            connection.save()
            Audit.objects.create(actor_uuid=request.auth['employee_uuid'], action='pos.settings', kind='pos', object_uuid=team,
                                 after={'shops': changed, 'field_map': connection.field_map, 'only_ladipage': connection.only_ladipage})
        return Response(status(team), headers={'Cache-Control': 'no-store'})
