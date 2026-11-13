from drf_spectacular.utils import OpenApiTypes, extend_schema
"""Private, atomically replaced configuration. Customer numbers never enter logs."""
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from .models import Audit, WebcakeLock
from .services import Conflict


class BlacklistUnavailable(Exception):
    pass


def normalize_phone(value):
    # Strings only: leading zeroes must not be reconstructed from numeric input.
    if not isinstance(value, str) or not re.fullmatch(r'[+0-9\s().-]+', value):
        raise ValueError('invalid_phone')
    number = re.sub(r'[\s().-]', '', value)
    if not re.fullmatch(r'\+?[0-9]{6,20}', number):
        raise ValueError('invalid_phone')
    return number.lstrip('+')


def path():
    return Path(os.environ.get('WEBCAKE_BLACKLIST_PATH', '/run/webcake-blacklist/phone-blacklist.json'))


def read():
    try:
        p = path()
        if p.stat().st_size > 10 * 1024 * 1024:
            raise ValueError()
        data = json.loads(p.read_text(encoding='utf-8'))
        if type(data.get('version')) is not int or data['version'] < 1 or not isinstance(data.get('entries'), list):
            raise ValueError()
        seen = set()
        for row in data['entries']:
            number = normalize_phone(row['phone'])
            if number != row['phone'] or number in seen or type(row.get('blocked')) is not bool or not isinstance(row.get('reason'), str):
                raise ValueError()
            seen.add(number)
        return data
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise BlacklistUnavailable('blacklist_unavailable') from None


def check(number):
    data = read()
    return data['version'], any(e['phone'] == number and e['blocked'] for e in data['entries'])


def lock(key):
    WebcakeLock.objects.get_or_create(key=key)
    return WebcakeLock.objects.select_for_update().get(key=key)


def require_manager(ctx):
    if ctx.get('role') not in {'ceo', 'accountant'}:
        raise PermissionDenied('Chỉ CEO/Kế toán được quản lý blacklist.')


def parse_numbers(values):
    if not isinstance(values, list) or len(values) > 50000:
        raise ValidationError('Danh sách tối đa 50.000 số, mỗi số là chuỗi.')
    good, invalid, duplicates = [], [], 0
    seen = set()
    for index, value in enumerate(values, 1):
        if isinstance(value, str) and not value.strip():
            continue
        try:
            number = normalize_phone(value)
        except ValueError:
            invalid.append(index)
            continue
        if number in seen:
            duplicates += 1
        else:
            seen.add(number); good.append(number)
    return good, invalid, duplicates


def atomic_write(p, value):
    fd, name = tempfile.mkstemp(prefix='.blacklist-', dir=p.parent)
    try:
        # API and worker may run as different UIDs. Atomic replacement must not
        # turn the private worker-readable file into an API-root-only file.
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            if os.name != 'nt':
                owner = (p if p.exists() else p.parent).stat()
                os.fchown(f.fileno(), owner.st_uid, owner.st_gid)
            json.dump(value, f, ensure_ascii=False); f.flush(); os.fsync(f.fileno())
        os.replace(name, p)
        if os.name != 'nt':
            directory = os.open(p.parent, os.O_DIRECTORY)
            try: os.fsync(directory)
            finally: os.close(directory)
    finally:
        if os.path.exists(name): os.unlink(name)


@transaction.atomic
def update(ctx, version, numbers, blocked, reason):
    require_manager(ctx)
    if not isinstance(reason, str) or not reason.strip() or len(reason) > 1000 or type(blocked) is not bool:
        raise ValidationError('Cần trạng thái và lý do thay đổi (tối đa 1.000 ký tự).')
    lock('blacklist:write')
    try: old = read()
    except BlacklistUnavailable: raise ValidationError('File blacklist thiếu/hỏng; cần khôi phục bản trước.') from None
    if type(version) is not int or old['version'] != version: raise Conflict()
    good, invalid, duplicates = parse_numbers(numbers)
    if invalid or not good: raise ValidationError({'invalid_rows':invalid, 'detail':'Sửa các số không hợp lệ trước khi lưu.'})
    entries = {e['phone']:dict(e) for e in old['entries']}
    now = timezone.now().isoformat()
    for number in good:
        entries[number] = {'phone':number, 'blocked':blocked, 'reason':reason.strip(), 'updated_at':now, 'updated_by':ctx['employee_uuid']}
    event = {'version':version+1, 'actor':ctx['employee_uuid'], 'at':now, 'reason':reason.strip(),
             'blocked':blocked, 'count':len(good), 'previous_version':version}
    data = {'version':version+1, 'entries':list(entries.values()), 'audit':old.get('audit', [])+[event]}
    if len(json.dumps(data, ensure_ascii=False).encode('utf-8')) > 10 * 1024 * 1024:
        raise ValidationError('Cấu hình vượt 10 MB; cần bảo trì trước khi thêm. File hiện tại được giữ nguyên.')
    p = path()
    atomic_write(p.with_name(f'phone-blacklist.v{version}.json'), old)
    # The file includes its own audit, durable even if the process stops before DB commit.
    Audit.objects.create(actor_uuid=ctx['employee_uuid'], action='webcake.blacklist', kind='webcake',
                         object_uuid=__import__('uuid').UUID(int=0), before={'version':version}, after=event, reason=reason.strip())
    atomic_write(p, data)
    return {'version':data['version'], 'updated':len(good), 'duplicates':duplicates}


class BlacklistView(APIView):
    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        require_manager(request.auth)
        try: data = read()
        except BlacklistUnavailable: return Response({'detail':'File blacklist thiếu hoặc hỏng. Đơn mới đang được giữ chờ.'}, status=503)
        term = request.query_params.get('search', '').strip()
        try: page = max(1, int(request.query_params.get('page', 1)))
        except ValueError: raise ValidationError('Trang không hợp lệ.') from None
        rows = [e for e in data['entries'] if term in e['phone']]
        state = request.query_params.get('state', 'all')
        if state not in {'all', 'blocked', 'unblocked'}:
            raise ValidationError('Trạng thái blacklist không hợp lệ.')
        if state != 'all':
            rows = [e for e in rows if e['blocked'] == (state == 'blocked')]
        return Response({'version':data['version'], 'count':len(rows), 'results':rows[(page-1)*50:page*50]})

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        require_manager(request.auth)
        body = request.data
        if body.get('action') == 'preview':
            good, invalid, duplicates = parse_numbers(body.get('numbers'))
            try: data = read()
            except BlacklistUnavailable: raise ValidationError('File blacklist thiếu/hỏng.') from None
            existing = {e['phone'] for e in data['entries']}
            return Response({'version':data['version'], 'valid':len(good), 'duplicates':duplicates,
                             'existing':sum(n in existing for n in good), 'invalid_rows':invalid})
        return Response(update(request.auth, body.get('version'), body.get('numbers'), body.get('blocked'), body.get('reason')))
