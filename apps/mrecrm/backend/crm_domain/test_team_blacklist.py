"""ADR-0125 (user 03/12/2026): "Sheet bỏ đơn mà CRM nhận là CRM sai". Two blacklist faults made the CRM keep orders
the EDU Sheet drops:

1. The CRM compared phone strings exactly: the order says 639171110050, the list says 9171110050.
2. The CRM list was imported once (10/11); the Sheet's `sdt` tab keeps growing. Now each Team may point one Sheet
   ("Danh sách đen") at its own list, mirrored every 10 minutes; the list of a Team applies to that Team only.

December orders let in by either fault are excluded once by `apply_team_blacklist` (user: "tháng 12 thôi, nhưng phải
cập nhật blacklist trước"; "Loại hết theo danh sách"). A number removed from the Sheet is unblocked; old orders stay
excluded ("Bỏ chặn, không hoàn đơn cũ")."""
from datetime import timedelta
from io import StringIO
from unittest.mock import patch
from uuid import uuid4

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from . import sheet_backfill as sb
from . import test_sheet_backfill as sheet_fixtures
from .models import Audit, Order, TeamPhoneBlock, WebcakeReportOrder, WebcakeSheetSource, WebcakeWebhookInbox
from . import test_webcake_blacklist as blacklist_fixtures
from .webcake_blacklist import check, phone_key, team_key, update

PH = '639171110050'


class PhoneKeyTests(SimpleTestCase):
    def test_philippine_forms_share_one_key(self):
        self.assertEqual({phone_key(p) for p in ('639171110050', '09171110050', '9171110050')}, {'9171110050'})

    def test_other_numbers_never_meet_a_philippine_key(self):
        for other in ('0917111005', '0900000001', '60123456789', '66812345678', '917111005', '6391711100501', '+63 917'):
            self.assertNotEqual(phone_key(other), '9171110050', other)
        self.assertEqual(phone_key('0900000001'), '0900000001')  # a Vietnamese number keeps its exact string


class TeamKeyTests(SimpleTestCase):
    def test_thai_and_malay_forms_share_one_key_for_a_team_list(self):
        self.assertEqual({team_key(p) for p in ('66812345678', '0812345678', '812345678')}, {'812345678'})
        self.assertEqual({team_key(p) for p in ('60123456789', '0123456789', '123456789')}, {'123456789'})
        self.assertEqual({team_key(p) for p in ('601123456789', '01123456789')}, {'1123456789'})
        self.assertEqual(team_key('639171110050'), '9171110050')  # Philippines unchanged
        self.assertEqual(phone_key('0912345678'), '0912345678')  # the shared file never uses the Thai rule


class TeamKeyDbTests(TestCase):
    def test_thai_order_is_blocked_by_its_team_list(self):
        team = str(uuid4())
        TeamPhoneBlock.objects.create(team_uuid=team, key=team_key('0812345678'))
        with patch('crm_domain.webcake_blacklist.read', return_value={'version': 1, 'entries': []}):
            self.assertTrue(check('66812345678', team)[1])
            self.assertFalse(check('66812345678', str(uuid4()))[1])


class BlacklistMatchTests(blacklist_fixtures.BlacklistTests):
    def test_order_639_is_blocked_by_a_10_digit_entry_of_the_shared_list(self):
        update(self.auth(), 1, ['9171110050'], True, 'Synthetic list as in the Sheet')
        self.send(phone_number=PH); self.process()
        row = WebcakeWebhookInbox.objects.get()
        self.assertEqual((row.state, row.reason), ('excluded', 'phone_blacklisted'))
        self.assertFalse(WebcakeReportOrder.objects.filter(state='accepted').exists())

    def test_a_team_list_blocks_only_its_own_team(self):
        team = self.c['report_webhook']['team_uuid']
        TeamPhoneBlock.objects.create(team_uuid=uuid4(), key='9171110050')  # another Team (Trend Ads)
        self.assertEqual(check(PH, team)[1], False)
        self.send(phone_number=PH); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get().state, 'accepted')
        TeamPhoneBlock.objects.create(team_uuid=team, key='9171110050')
        self.assertEqual(check(PH, team)[1], True)
        self.assertEqual(check(PH)[1], False)  # without a Team only the shared list counts
        self.send(display_id=4, phone_number='09171110050'); self.process()
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='4').reason, 'phone_blacklisted')


class RetroactiveTests(blacklist_fixtures.BlacklistTests):
    def run_cmd(self, *args):
        out = StringIO()
        call_command('apply_team_blacklist', '--team', self.c['report_webhook']['team_uuid'], *args, stdout=out)
        return out.getvalue()

    def month_start(self):
        return timezone.localdate().replace(day=1)

    def test_dry_run_then_commit_excludes_only_this_month_of_this_team(self):
        team = self.c['report_webhook']['team_uuid']
        old = timezone.now().replace(day=1) - timedelta(days=3)
        self.send(display_id=1, phone_number=PH, inserted_at=old.isoformat())
        self.send(display_id=2, phone_number=PH)
        self.send(display_id=3, phone_number='639171110099')
        self.process()
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 3)
        TeamPhoneBlock.objects.create(team_uuid=team, key='9171110050')
        start = str(self.month_start())

        report = self.run_cmd('--from', start)
        self.assertIn('1 đơn', report)
        self.assertNotIn(PH, report)  # never prints the phone
        self.assertEqual(WebcakeReportOrder.objects.filter(state='accepted').count(), 3)  # dry run writes nothing

        self.run_cmd('--from', start, '--commit')
        dropped = WebcakeReportOrder.objects.get(source__display_id='2')
        self.assertEqual((dropped.state, dropped.reason, dropped.order_id), ('excluded', 'phone_blacklisted', None))
        self.assertEqual(WebcakeWebhookInbox.objects.get(display_id='2').reason, 'phone_blacklisted')
        self.assertEqual(WebcakeReportOrder.objects.get(source__display_id='1').state, 'accepted')  # last month kept
        self.assertEqual(WebcakeReportOrder.objects.get(source__display_id='3').state, 'accepted')
        self.assertEqual(Order.objects.count(), 2)
        audit = Audit.objects.get(action='team_blacklist.retroactive')
        self.assertEqual(audit.after['orders'], 1)
        self.assertNotIn('9171110050', str(audit.after))

        self.run_cmd('--from', start, '--commit')  # a second run changes nothing
        self.assertEqual(Audit.objects.filter(action='team_blacklist.retroactive').count(), 1)

    def test_shared_list_format_fault_is_also_repaired(self):
        self.send(display_id=2, phone_number=PH); self.process()
        update(self.auth(), 1, ['9171110050'], True, 'Synthetic list as in the Sheet')
        self.run_cmd('--from', str(self.month_start()), '--commit')
        self.assertEqual(WebcakeReportOrder.objects.get().state, 'excluded')

    def test_closed_month_is_refused(self):
        before = self.month_start() - timedelta(days=1)
        with self.assertRaises(CommandError):
            self.run_cmd('--from', str(before))


class SheetSyncTests(sheet_fixtures.SheetBackfillTests):
    def numbers(self, *phones):
        return [[p, '0'] for p in phones]

    def add_blacklist(self, rows):
        self.sheet_rows = rows
        r = self.client.post(self.sheet_url, {'team': self.team, 'link': sheet_fixtures.LINK.replace('gid=0', 'gid=77'), 'kind': 'blacklist'}, format='json')
        return r

    def keys(self):
        return set(TeamPhoneBlock.objects.filter(team_uuid=self.team).values_list('key', flat=True))

    def test_adding_the_tab_reads_it_at_once_and_mirrors_later_changes(self):
        r = self.add_blacklist(self.numbers('639171110050', '9181112222', '09191113333', 'ghi chú', '9.27E+09'))
        self.assertEqual(r.status_code, 201, r.data)
        src = WebcakeSheetSource.objects.get(kind='blacklist')
        self.assertEqual(self.keys(), {'9171110050', '9181112222', '9191113333'})
        self.assertEqual(r.data['sources'][0]['kind_label'], 'Danh sách đen')
        # Next read: one number added, one removed (unblocked, old orders untouched).
        self.sheet_rows = self.numbers('9171110050', '9181112222', '9201114444')
        with patch('crm_domain.sheet_backfill.EVERY', timedelta(0)):
            self.assertTrue(sb.auto_blacklist())
        self.assertEqual(self.keys(), {'9171110050', '9181112222', '9201114444'})
        src.refresh_from_db()
        self.assertEqual((src.rows_seen, src.last_error), (3, ''))
        audits = Audit.objects.filter(action='team_blacklist.synced').order_by('created_at')
        self.assertEqual([(a.after['added'], a.after['removed']) for a in audits], [(3, 0), (1, 1)])
        for a in audits:
            self.assertFalse({'9171110050', '9181112222', '9201114444', '9191113333'} & set(str(a.after).replace("'", ' ').split()))
        # The orders Sheet never adds orders: auto_backfill ignores a blacklist tab.
        self.assertFalse(sb.auto_backfill())

    def test_empty_or_halved_tab_keeps_the_list(self):
        self.add_blacklist(self.numbers('9171110050', '9181112222', '9191113333', '9201114444'))
        src = WebcakeSheetSource.objects.get(kind='blacklist')
        for rows in ([], self.numbers('9171110050')):
            self.sheet_rows = rows
            with patch('crm_domain.sheet_backfill.EVERY', timedelta(0)):
                sb.auto_blacklist()
            src.refresh_from_db()
            self.assertEqual(src.last_error, 'blacklist_guard')
            self.assertEqual(len(self.keys()), 4)
        data = self.client.get(self.sheet_url, {'team': self.team}).data
        self.assertIn('giữ danh sách cũ', data['sources'][0]['error'])

    def test_read_error_keeps_the_list(self):
        self.add_blacklist(self.numbers('9171110050'))
        from rest_framework.exceptions import ValidationError
        with patch('crm_domain.sheet_backfill.read_sheet', side_effect=ValidationError({'code': 'sheet_permission', 'detail': 'x'})), \
                patch('crm_domain.sheet_backfill.EVERY', timedelta(0)):
            sb.auto_blacklist()
        self.assertEqual(WebcakeSheetSource.objects.get().last_error, 'sheet_permission')
        self.assertEqual(self.keys(), {'9171110050'})

    def test_a_new_month_tab_replaces_the_old_one(self):
        self.add_blacklist(self.numbers('9171110050'))
        self.sheet_rows = self.numbers('9171110050', '9181112222')
        r = self.client.post(self.sheet_url, {'team': self.team, 'link': 'https://docs.google.com/spreadsheets/d/' + 'Z' * 44 + '/edit#gid=5', 'kind': 'blacklist'}, format='json')
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(list(WebcakeSheetSource.objects.filter(kind='blacklist', enabled=True).values_list('gid', flat=True)), ['5'])
        self.assertEqual(self.keys(), {'9171110050', '9181112222'})

    def test_a_tab_without_numbers_is_refused_and_ads_staff_cannot_add(self):
        r = self.add_blacklist([['Tên', 'Ghi chú']])
        self.assertEqual(r.status_code, 400)
        self.assertIn('số điện thoại', str(r.data))
        self.ctx['role'] = 'ads'
        self.assertEqual(self.add_blacklist(self.numbers('9171110050')).status_code, 403)
        self.assertFalse(WebcakeSheetSource.objects.exists())
        self.assertFalse(TeamPhoneBlock.objects.exists())


class ImportFileTests(blacklist_fixtures.BlacklistTests):
    """Phase B: "Nạp một lần từ file" for Trend, Thái, Malay (and EDU)."""
    def test_dry_run_then_add_only(self):
        import tempfile, os
        team = str(uuid4())
        TeamPhoneBlock.objects.create(team_uuid=team, key='9171110050')
        fd, name = tempfile.mkstemp(suffix='.txt'); os.close(fd)
        try:
            with open(name, 'w', encoding='utf-8') as f:
                f.write('sdt\n639171110050\n09181112222\n9.27E+09\n66812345678,x\n')
            out = StringIO()
            call_command('import_team_blacklist', '--team', team, '--file', name, stdout=out)
            self.assertIn('thêm mới 2', out.getvalue())
            self.assertNotIn('9181112222', out.getvalue())
            self.assertEqual(TeamPhoneBlock.objects.filter(team_uuid=team).count(), 1)
            call_command('import_team_blacklist', '--team', team, '--file', name, '--commit', stdout=StringIO())
            self.assertEqual(set(TeamPhoneBlock.objects.filter(team_uuid=team).values_list('key', flat=True)),
                             {'9171110050', '9181112222', '812345678'})
            self.assertFalse(TeamPhoneBlock.objects.exclude(team_uuid=team).exists())
            audit = Audit.objects.get(action='team_blacklist.imported')
            self.assertEqual(audit.after['added'], 2)
            self.assertNotIn('9181112222', str(audit.after))
            with open(name, 'w', encoding='utf-8') as f:
                f.write('ghi chú\n')
            with self.assertRaises(CommandError):
                call_command('import_team_blacklist', '--team', team, '--file', name, '--commit', stdout=StringIO())
        finally:
            os.unlink(name)


class TeamListScreenTests(blacklist_fixtures.BlacklistTests):
    """User 03/12/2026: "tại sao đã lên vps rồi mà tôi thấy số lượng sdt trong blacklist vẫn như cũ?" → the Blacklist
    screen also shows each Team's own list (counts only)."""
    def test_blacklist_screen_counts_each_team_list(self):
        edu, trend = str(uuid4()), str(uuid4())
        TeamPhoneBlock.objects.bulk_create([TeamPhoneBlock(team_uuid=edu, key=k) for k in ('9171110050', '9181112222')]
                                           + [TeamPhoneBlock(team_uuid=trend, key='9191113333')])
        WebcakeSheetSource.objects.create(team_uuid=trend, spreadsheet_id='S' * 44, gid='1', title='TREND sdt', kind='blacklist',
                                          created_by=uuid4(), last_ok_at=timezone.now())
        self.auth('ceo', teams=[{'uuid': edu, 'name': 'EDU'}, {'uuid': trend, 'name': 'Trend Ads'}])
        data = self.client.get('/api/v1/crm/webcake/blacklist/').data
        rows = {r['team_name']: r for r in data['teams']}
        self.assertEqual((rows['EDU']['count'], rows['EDU']['source']), (2, 'file'))
        self.assertEqual((rows['Trend Ads']['count'], rows['Trend Ads']['source'], rows['Trend Ads']['sheet_title']), (1, 'sheet', 'TREND sdt'))
        self.assertNotIn('9171110050', str(data['teams']))
        self.auth('leader')
        self.assertEqual(self.client.get('/api/v1/crm/webcake/blacklist/').status_code, 403)
