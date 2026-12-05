"""ADR-0125 phase B (user 03/12/2026): "tôi sẽ gửi bạn toàn bộ file đơn hàng của 3 team là trend, thái và malay, bạn
hãy vào page sdt và cập nhật luôn blacklist của từng team lên vps"; asked how, the user chose "Nạp một lần từ file".

Adds the numbers of a private text file (one per line, column A of the `sdt` tab) to one Team's list. Only adds: a
number already listed stays, nothing is removed. Dry run unless --commit. Phones never printed; the file is not kept."""
import uuid
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from crm_domain.models import Audit, TeamPhoneBlock
from crm_domain.sheet_backfill import blacklist_keys


class Command(BaseCommand):
    help = 'ADR-0125: add the numbers of a text file to one Team\'s blacklist (dry run unless --commit).'

    def add_arguments(self, parser):
        parser.add_argument('--team', required=True)
        parser.add_argument('--file', required=True)
        parser.add_argument('--commit', action='store_true')

    def handle(self, *args, **o):
        try:
            team = str(uuid.UUID(o['team']))
        except ValueError:
            raise CommandError('Team UUID không hợp lệ.') from None
        p = Path(o['file'])
        if not p.is_file() or p.stat().st_size > 5 * 1024 * 1024:
            raise CommandError('Không đọc được file (tối đa 5 MB).')
        lines = p.read_text(encoding='utf-8-sig').splitlines()
        keys = blacklist_keys([[line.split(',')[0].split('\t')[0].strip()] for line in lines])
        if not keys:
            raise CommandError('File không có số điện thoại nào; không làm gì.')
        current = set(TeamPhoneBlock.objects.filter(team_uuid=team).values_list('key', flat=True))
        added = keys - current
        self.stdout.write(f'Đọc {len(lines)} dòng · {len(keys)} số hợp lệ · đã có {len(keys & current)} · thêm mới {len(added)}'
                          + ('' if o['commit'] else ' (chạy thử, chưa ghi gì)'))
        if not o['commit'] or not added:
            return
        with transaction.atomic():
            TeamPhoneBlock.objects.bulk_create([TeamPhoneBlock(team_uuid=team, key=k) for k in added], ignore_conflicts=True)
            Audit.objects.create(actor_uuid=uuid.UUID(int=0), action='team_blacklist.imported', kind='webcake',
                                 object_uuid=uuid.UUID(team), reason='ADR-0125 nạp một lần từ file tab sdt',
                                 after={'team_uuid': team, 'read': len(keys), 'added': len(added),
                                        'total': len(current) + len(added)})
        self.stdout.write(f'Đã thêm {len(added)} số; Team có {len(current) + len(added)} số.')
