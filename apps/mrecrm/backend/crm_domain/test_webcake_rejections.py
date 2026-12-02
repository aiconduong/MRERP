"""ADR-0105: refused Webcake deliveries are logged (summary only) and shown in "Nhật ký nhận đơn"."""
import json
import tempfile
import time
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from .models import WebcakeConnectedPage, WebcakeDeliveryRejection, WebcakeEmployeeConnection, WebcakeSourceOrder, WebcakeWebhookInbox
from . import test_webcake_webhook as webhook_base
from .webcake_rejections import ZONE, import_buffer

A, B = str(uuid4()), str(uuid4())


def ctx(role, teams, home=None):
    return {'role': role, 'employee_uuid': str(uuid4()), 'team_uuid': home or teams[0], 'team_read_access': True,
            'teams': [{'uuid': t, 'code': 'T' + t[:4]} for t in teams], 'employees': [],
            'webcake_teams': [{'uuid': t, 'name': 'Team ' + t[:4]} for t in teams]}


class BackendRefusalTests(TestCase):
    setUp = webhook_base.WebhookTests.setUp

    def send(self, token=None, **changes):
        return APIClient().post('/api/v1/crm/webcake-test/receive/', {**self.payload, **changes}, format='json',
                                HTTP_AUTHORIZATION='Bearer ' + (token or self.c['token']), HTTP_X_REQUEST_ID='trace-1')

    def test_bad_key_is_logged_once_per_order_without_customer_data(self):
        page = str(uuid4())
        for _ in range(3):
            self.assertEqual(self.send(token='wrong-' * 10, page_id=page, display_id=55681).status_code, 401)
        row = WebcakeDeliveryRejection.objects.get()
        self.assertEqual((row.reason, row.http_status, row.attempts, row.source), ('bad_key', 401, 3, 'backend'))
        self.assertEqual((str(row.page_id), row.display_id, row.trace_id), (page, '55681', 'trace-1'))
        self.assertGreater(row.size, 0)
        stored = json.dumps([getattr(row, f.name) for f in row._meta.fields], default=str)
        self.assertNotIn(self.payload['phone_number'], stored)
        self.assertNotIn(self.payload['full_name'], stored)
        self.assertNotIn('wrong-', stored)

    def test_invalid_request_is_logged_and_answer_unchanged(self):
        self.assertEqual(self.send(location='https://wrong.example/').status_code, 400)
        self.assertEqual(WebcakeDeliveryRejection.objects.get().reason, 'invalid_request')

    def test_accepted_and_duplicate_are_not_logged(self):
        self.assertEqual(self.send().status_code, 202)
        self.assertEqual(self.send().status_code, 200)
        self.assertFalse(WebcakeDeliveryRejection.objects.exists())


class LogTests(TestCase):
    def setUp(self):
        self.ctx = ctx('leader', [A])
        patch('crm_domain.identity.fetch_context', side_effect=lambda r: self.ctx).start()
        self.addCleanup(patch.stopall)
        self.client = APIClient()
        link = WebcakeEmployeeConnection.objects.create(key_digest='d' * 64, organization_id='144218', team_uuid=A, policy={})
        self.page = WebcakeConnectedPage.objects.create(page_id=uuid4(), connection=link, name='halo (Duplicate)', config={})
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)

    def buffer_file(self, display_id, size=21904, page=None):
        body = {'received_at': timezone.now().timestamp(),  # the app clock (tests run on a November 2026 clock)
                'reason': 'too_large', 'status': 413, 'size': size, 'trace': 't',
                'order': {'page_id': str(page or self.page.page_id), 'display_id': display_id, 'inserted_at': '2026-11-22T06:01:58'}}
        (Path(self.folder.name) / f'{time.time_ns()}-{display_id}.json').write_text(json.dumps(body), encoding='utf-8')

    def get(self, **params):
        with override_settings(WEBCAKE_BUFFER_REJECTED=self.folder.name):
            return self.client.get('/api/v1/crm/webcake/manage/rejections/', {'team': A, **params})

    def test_buffer_files_are_imported_once_with_team_and_deleted(self):
        self.buffer_file('55522')
        self.assertEqual(import_buffer(self.folder.name), 1)
        self.assertEqual(list(Path(self.folder.name).glob('*.json')), [])
        row = WebcakeDeliveryRejection.objects.get()
        self.assertEqual((row.reason, row.size, str(row.team_uuid), row.source), ('too_large', 21904, A, 'buffer'))

    def test_leader_sees_own_team_and_recovered_orders(self):
        self.buffer_file('55522')
        self.buffer_file('55563')
        WebcakeWebhookInbox.objects.create(organization_id='144218', page_id=self.page.page_id, display_id='55563', payload={},
            payload_hash='h', config_hash='c', state='accepted', reason='', receive_count=1, attempts=0,
            received_at=timezone.now(), last_received_at=timezone.now(), team_uuid=A, source_day=timezone.now().date())
        r = self.get()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data['rejected'], r.data['missing'], r.data['recovered'], r.data['received']), (2, 1, 1, 1))
        rows = {x['display_id']: x for x in r.data['results']}
        self.assertIsNone(rows['55522']['recovered_at'])
        self.assertEqual(rows['55563']['recovered_by'], 'webhook')
        self.assertEqual(rows['55522']['page_name'], 'halo (Duplicate)')

    def test_unknown_page_only_for_ceo_and_other_team_hidden(self):
        self.buffer_file('1', page=uuid4())
        self.assertEqual(self.get().data['rejected'], 0)
        self.ctx = ctx('ceo', [A, B])
        self.assertEqual(self.get().data['rejected'], 1)
        self.assertEqual(self.get().data['results'][0]['team_known'], False)
        self.ctx = ctx('leader', [B])
        self.assertEqual(self.get().status_code, 403)

    def test_only_ceo_and_leader(self):
        for role in ('ads', 'viewer', 'accountant'):
            self.ctx = ctx(role, [A])
            self.assertEqual(self.get().status_code, 403, role)


class OrderGapTests(LogTests):
    """ADR-0105 (23/11): numbers Webcake skipped are orders it created but never sent to the CRM."""

    def inbox(self, number, minutes, org='144218', team=A):
        when = timezone.now().replace(hour=3, minute=0, second=0, microsecond=0) + timedelta(minutes=minutes)
        row = WebcakeWebhookInbox.objects.create(organization_id=org, page_id=self.page.page_id, display_id=str(number), payload={},
            payload_hash=str(number), config_hash='c', state='accepted', reason='', receive_count=1, attempts=0,
            received_at=when, last_received_at=when, team_uuid=team, source_day=when.date())
        WebcakeWebhookInbox.objects.filter(pk=row.pk).update(received_at=when, last_received_at=when)  # auto timestamps

    def test_missing_late_and_history_numbers(self):
        for number, minutes in [(100, 0), (101, 1), (103, 3), (104, 50), (106, 6), (107, 7)]:
            self.inbox(number, minutes)
        self.inbox(999999, 2, org='other-workspace')  # another workspace never widens the range
        WebcakeSourceOrder.objects.create(organization_id='144218', source_id=uuid4(), display_id='105',
            source_created_at=timezone.now(), source_updated_at=timezone.now(), last_seen_at=timezone.now())
        r = self.get()
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual((r.data['webcake_total'], r.data['webcake_received'], r.data['gap_missing']), (8, 6, 1))
        gaps = {g['display_id']: g for g in r.data['gaps']}
        self.assertEqual(set(gaps), {'102', '104', '105'})
        self.assertIsNone(gaps['102']['recovered_at'])
        self.assertEqual((gaps['104']['recovered_by'], gaps['105']['recovered_by']), ('webhook', 'history'))
        self.assertLess(gaps['102']['from'], gaps['102']['to'])

    def test_other_team_key_on_same_workspace_id_does_not_hide_gaps(self):
        # 25/11: Trend Team key was recorded as workspace 144218 but its pages number orders ~91.727 in their own
        # Webcake workspace. Its order must not widen the EDU range (which made the day show no gaps at all).
        for number, minutes in [(100, 0), (101, 1), (103, 3)]:
            self.inbox(number, minutes)
        self.inbox(91727, 2, team=uuid4())
        r = self.get()
        self.assertEqual((r.data['webcake_total'], r.data['webcake_received']), (4, 3))
        self.assertEqual([g['display_id'] for g in r.data['gaps']], ['102'])

    def test_numbers_skipped_between_yesterday_and_the_first_order_of_today_are_gaps_of_today(self):
        # 26/11: Sheet had an order at 00:14 (20/11) that the log never showed: Webcake skipped it, and it sat between
        # the Team's last number of the previous day and its first number of the day.
        self.inbox(97, -24 * 60)  # yesterday
        self.inbox(98, -24 * 60 + 5, team=uuid4())  # another Team's order in between still counts as received
        for number, minutes in [(100, 0), (101, 1), (103, 3)]:
            self.inbox(number, minutes)
        r = self.get()
        self.assertEqual((r.data['webcake_total'], r.data['webcake_received']), (6, 4))
        gaps = {g['display_id']: g for g in r.data['gaps']}
        self.assertEqual(set(gaps), {'99', '102'})  # 98 was received (by the other Team) on time: not a gap
        self.assertIsNone(gaps['99']['recovered_at'])
        self.assertIsNotNone(gaps['99']['from'])  # the window starts at yesterday's last order
        yesterday = (timezone.localdate() - timedelta(days=1)).isoformat()
        self.assertEqual([g['display_id'] for g in self.get(date=yesterday).data['gaps']], [])  # never counted twice

    def test_a_far_previous_number_does_not_widen_the_day(self):
        self.inbox(10, -24 * 60)
        for number, minutes in [(9000, 0), (9001, 1), (9003, 3)]:
            self.inbox(number, minutes)
        self.assertEqual([g['display_id'] for g in self.get().data['gaps']], ['9002'])

    def test_no_numbers_no_gaps(self):
        r = self.get()
        self.assertEqual((r.data['gaps'], r.data['gap_missing']), ([], 0))


class SenderDetailTests(LogTests):
    """ADR-0105 (23/11): Team, Ads staff, campaign and key of a refused delivery; repeats grouped."""

    def post(self, body, key='wrong-' * 10):
        return APIClient().post('/api/v1/crm/webcake-test/receive/', body, format='json', HTTP_AUTHORIZATION='Bearer ' + key)

    def test_repeats_without_order_are_one_row_and_no_secret_or_customer_value_is_kept(self):
        body = {'full_name': 'Khach Hang', 'phone_number': '0912345678', 'address': '12 Le Loi'}
        for _ in range(3):
            self.assertEqual(self.post(body).status_code, 401)
        row = WebcakeDeliveryRejection.objects.get()
        self.assertEqual((row.attempts, len(row.key_hint)), (3, 4))
        self.assertEqual(row.fields, ['full_name', 'phone_number', 'address'])
        kept = json.dumps([getattr(row, f.name) for f in row._meta.fields], default=str)
        for secret in ('Khach', '0912345678', 'Le Loi', 'wrong-'):
            self.assertNotIn(secret, kept)

    def test_ads_code_gives_team_and_staff_and_ad_gives_campaign(self):
        from .models import WebcakeAdsIdentity
        WebcakeAdsIdentity.objects.create(key='ad:777', evidence={'campaign_name': 'LUYENEDU-VIT-FROZEN-21/11'},
                                          expires_at=timezone.now() + timedelta(days=1))
        self.ctx['employees'] = [{'uuid': str(uuid4()), 'code': 'LUYENEDU', 'name': 'Lương Thị Luyến', 'team_uuid': A}]
        self.post({'display_id': 55681, 'fields': {'ads': 'luyenedu'},
                   'location': 'https://www.webcake.me/preview/' + str(uuid4()) + '/?ad_id=777&fbclid=x'})
        r = self.get()
        row = r.data['results'][0]
        self.assertEqual((row['team_name'], row['ads_code'], row['ads_name']), ('Team ' + A[:4], 'LUYENEDU', 'Lương Thị Luyến'))
        self.assertEqual(row['campaign'], 'LUYENEDU-VIT-FROZEN-21/11')
        self.assertNotIn('fbclid', row['location'])

    def test_key_of_deleted_configuration_is_named(self):
        from .models import WebcakeApiConfiguration
        from .webcake_dynamic import key_digest
        old = 'old-key-' * 6
        WebcakeApiConfiguration.objects.create(anchor=WebcakeEmployeeConnection.objects.get(), scope='team', name='CRM EDU cũ',
            key_digest=key_digest(old), request_id=uuid4(), created_by=uuid4(), date_from=timezone.now().date(),
            deleted_at=timezone.now())
        self.post({'note': 'x'}, key=old)
        row = self.get().data['results'][0]
        self.assertEqual((row['key_config'], row['team_known']), ('CRM EDU cũ (đã xóa)', True))

    def test_only_ceo_names_a_connected_workspace(self):
        url = '/api/v1/crm/webcake/manage/workspaces/'
        self.assertEqual(self.client.put(url, {'organization_id': '144218', 'name': 'MR Quý group'}, format='json').status_code, 403)
        self.ctx = ctx('ceo', [A])
        self.assertEqual(self.client.put(url, {'organization_id': '999', 'name': 'x'}, format='json').status_code, 400)
        self.assertEqual(self.client.put(url, {'organization_id': '144218', 'name': ' MR  Quý group '}, format='json').status_code, 200)
        self.assertEqual(self.get().data['workspace'], {'organization_id': '144218', 'name': 'MR Quý group'})


class GapPullTests(LogTests):
    """ADR-0105 (23/11): skipped numbers can be picked and read from Webcake with the read key."""
    key = {'organization_id': '144218', 'team_uuid': A, 'token': 'x' * 40, 'enabled': True}

    def inbox(self, number, minutes, org='144218', state='accepted', reason='', trace='t'):
        OrderGapTests.inbox(self, number, minutes, org)
        WebcakeWebhookInbox.objects.filter(display_id=str(number)).update(state=state, reason=reason, last_trace_id=trace)

    def make_run(self, ids, state='done', rows=(), results=(), error=''):
        from .models import WebcakeHistoryRun
        return WebcakeHistoryRun.objects.create(team_uuid=A, actor_uuid=uuid4(), organization_id='144218',
            date_from=timezone.now().astimezone(ZONE).date(), until=timezone.now(), credential_revision='r', display_ids=ids,
            state=state, rows=[{'display_id': n} for n in rows], results=list(results), import_cursor=len(rows), error_code=error)

    def pull(self, ids, **extra):
        return self.client.post('/api/v1/crm/webcake/manage/rejections/pull/', {'team': A, 'display_ids': ids, **extra}, format='json')

    def test_each_number_says_where_it_stands(self):
        for number, minutes in [(100, 0), (103, 3), (106, 6), (107, 7)]:
            self.inbox(number, minutes)
        self.inbox(102, 60, state='pending', reason='suspected_duplicate', trace='history-x')
        run = self.make_run(['104', '105'], rows=['104'], results=[{'reason': 'page_unmapped'}])
        run.expected = 40
        run.save()
        r = self.get()
        gaps = {g['display_id']: g for g in r.data['gaps']}
        self.assertEqual({k: g['state'] for k, g in gaps.items()},
                         {'101': 'missing', '102': 'held', '104': 'other_team', '105': 'not_found'})
        self.assertEqual((gaps['102']['recovered_by'], gaps['102']['note']), ('history', 'Nghi trùng khách/ngày'))
        self.assertEqual(r.data['gap_missing'], 1)
        self.assertEqual(r.data['pull'], {'configured': False, 'active': False, 'paused': False, 'run': None})

    def test_running_and_failed_pulls(self):
        for number, minutes in [(100, 0), (104, 4)]:
            self.inbox(number, minutes)
        self.make_run(['101'], state='failed', error='auth_required')
        self.make_run(['102'], state='scanning')
        gaps = {g['display_id']: g for g in self.get().data['gaps']}
        self.assertEqual((gaps['101']['state'], gaps['101']['note']), ('failed', 'Khóa đọc Webcake bị từ chối'))
        self.assertEqual((gaps['102']['state'], gaps['103']['state']), ('pulling', 'missing'))
        self.assertEqual(self.get().data['pull']['active'], True)

    def test_pull_of_a_number_skipped_overnight_reads_from_the_previous_day(self):
        # 26/11 (review): a number between yesterday's last order and today's first may be an order placed late
        # yesterday; reading only today would report "not found".
        from .models import WebcakeHistoryRun
        self.inbox(98, -24 * 60)
        for number, minutes in [(100, 0), (101, 1), (103, 3)]:
            self.inbox(number, minutes)
        today = timezone.now().astimezone(ZONE).date()
        with patch('crm_domain.webcake_history.history_config', return_value=self.key):
            self.assertEqual(self.pull(['102']).status_code, 202)
            self.assertEqual(WebcakeHistoryRun.objects.get().date_from, today)  # a number inside today: today only
            WebcakeHistoryRun.objects.all().delete()
            self.assertEqual(self.pull(['99', '102']).status_code, 202)
            self.assertEqual(WebcakeHistoryRun.objects.get().date_from, today - timedelta(days=1))

    def test_pull_needs_key_open_numbers_and_rights(self):
        from .models import WebcakeHistoryRun
        for number, minutes in [(100, 0), (103, 3)]:
            self.inbox(number, minutes)
        self.assertEqual(self.pull(['101']).status_code, 400)  # no read key
        with patch('crm_domain.webcake_history.history_config', return_value=self.key):
            self.assertEqual(self.get().data['pull']['configured'], True)
            self.assertEqual(self.pull(['100']).status_code, 400)  # already in the CRM
            self.assertEqual(self.pull(['abc']).status_code, 400)
            r = self.pull(['101', '102'])
            self.assertEqual(r.status_code, 202, r.data)
            run = WebcakeHistoryRun.objects.get()
            self.assertEqual((run.display_ids, run.state, run.organization_id), (['101', '102'], 'queued', '144218'))
            self.assertEqual(self.pull(['101']).status_code, 400)  # one run at a time
            WebcakeHistoryRun.objects.all().delete()
            self.ctx = ctx('ads', [A])
            self.assertEqual(self.pull(['101']).status_code, 403)
            self.ctx = ctx('leader', [B])
            self.assertEqual(self.pull(['101']).status_code, 403)
        self.assertFalse(WebcakeHistoryRun.objects.exists())

    def test_pull_run_keeps_only_chosen_orders_and_imports_them(self):
        from . import webcake_history as history
        run = self.make_run(['72'], state='queued')
        run.rows, run.import_cursor = [], 0
        run.save()
        raw = [{'display_id': n, 'page_id': str(uuid4()), 'source_id': str(uuid4())} for n in ('71', '72', '73')]
        with patch.object(history, 'history_config', return_value=self.key), patch.object(history, 'revision', return_value='r'), \
                patch.object(history, 'context', return_value=self.ctx), patch.object(history, 'fetch', return_value=(raw, 3)), \
                patch.object(history, 'sanitized', side_effect=lambda r, c: dict(r)), \
                patch.object(history, 'classify', side_effect=lambda run, r, ctx, c: ({'reason': 'ready', 'display_id': r['display_id']}, None, None)), \
                patch.object(history, 'import_one', return_value={'reason': 'imported'}) as imported:
            history.process_history()
            run.refresh_from_db()
            self.assertEqual(run.error_code, '')
            self.assertEqual(([r['display_id'] for r in run.rows], run.state, len(run.results)), (['72'], 'importing', 1))
            history.process_history()
            run.refresh_from_db()
            self.assertEqual((run.state, imported.call_count), ('done', 1))

    def test_key_that_sees_nothing_keeps_numbers_open(self):
        for number, minutes in [(100, 0), (102, 2)]:
            self.inbox(number, minutes)
        self.make_run(['101'])  # expected stays empty: the key read 0 orders that day
        gap = self.get().data['gaps'][0]
        self.assertEqual((gap['state'], gap['note']), ('failed', 'Khóa đọc không thấy đơn nào trong ngày'))

    def test_refused_order_with_a_number_can_be_read_back(self):
        WebcakeDeliveryRejection.objects.create(reason='bad_key', http_status=401, code='authentication_failed', size=8090,
            page_id=self.page.page_id, display_id='55681', team_uuid=A, source='backend', attempts=12, first_seen_at=timezone.now(), last_seen_at=timezone.now())
        WebcakeDeliveryRejection.objects.create(reason='bad_key', http_status=401, code='authentication_failed', size=140,
            team_uuid=A, source='backend', attempts=12, first_seen_at=timezone.now(), last_seen_at=timezone.now())  # no number: nothing to read back
        row = self.get().data['results'][0]
        self.assertEqual((row['display_id'], row['state'], row['state_label']), ('55681', 'missing', 'Chưa vào CRM'))
        with patch('crm_domain.webcake_history.history_config', return_value=self.key):
            self.assertEqual(self.pull(['55681']).status_code, 202)
        rows = {r['display_id']: r for r in self.get().data['results']}
        self.assertEqual((rows['55681']['state'], rows['']['state']), ('pulling', ''))

class PullPauseTests(GapPullTests):
    """23/11: a pull shows where it is (reading the day, then importing) and can be paused and resumed."""
    def control(self, run, action):
        with patch('crm_domain.webcake_history.history_config', return_value=self.key),                 patch('crm_domain.webcake_history.revision', return_value='r'):
            return self.client.post('/api/v1/crm/webcake/manage/history/', {'team_uuid': A, 'action': action, 'run_uuid': str(run.pk)}, format='json')

    def test_progress_of_reading_then_importing(self):
        run = self.make_run(['72'], state='scanning', rows=['71', '72', '73'])
        run.expected, run.import_cursor = 9, 0
        run.save()
        self.assertEqual(self.get().data['pull']['run'] | {'uuid': ''}, {'uuid': '', 'state': 'scanning', 'date': run.date_from.isoformat(),
                         'count': 1, 'phase': 'reading', 'done': 3, 'total': 9})
        run.state, run.rows, run.results = 'importing', [{'display_id': '72'}], [{'reason': 'ready'}]
        run.save()
        self.assertEqual({k: self.get().data['pull']['run'][k] for k in ('phase', 'done', 'total')}, {'phase': 'importing', 'done': 0, 'total': 1})

    def test_pause_keeps_place_blocks_new_pull_and_resume_goes_on(self):
        from .models import WebcakeHistoryRun
        for number, minutes in [(100, 0), (103, 3)]:
            self.inbox(number, minutes)
        run = self.make_run(['101'], state='scanning', rows=['99'])
        run.import_cursor = 0
        run.save()
        r = self.control(run, 'pause')
        self.assertEqual((r.status_code, r.data['state']), (200, 'paused'), r.data)
        data = self.get().data
        self.assertEqual((data['pull']['active'], data['pull']['paused']), (False, True))
        self.assertEqual({g['display_id']: g['state'] for g in data['gaps']}, {'101': 'paused', '102': 'missing'})
        with patch('crm_domain.webcake_history.history_config', return_value=self.key):
            self.assertEqual(self.pull(['102']).status_code, 400)  # one open run at a time, paused included
        from . import webcake_history as history
        self.assertFalse(history.process_history())  # the worker skips a paused run
        self.assertEqual(self.control(run, 'pause').status_code, 400)
        self.assertEqual(self.control(run, 'resume').data['state'], 'scanning')
        run.state, run.rows, run.results = 'paused', [{'display_id': '101'}], [{'reason': 'ready'}]
        run.save()
        self.assertEqual(self.control(run, 'resume').data['state'], 'importing')
        self.ctx = ctx('leader', [B])
        self.assertEqual(self.control(run, 'pause').status_code, 403)
        self.assertEqual(WebcakeHistoryRun.objects.get().state, 'importing')

    def test_pause_during_a_page_read_drops_that_page(self):
        from . import webcake_history as history
        run = self.make_run(['72'], state='queued')
        run.rows, run.import_cursor = [], 0
        run.save()
        def fetch(r, c):
            type(run).objects.filter(pk=run.pk).update(state='paused')
            return [{'display_id': '72', 'page_id': str(uuid4()), 'source_id': str(uuid4())}], 1
        with patch.object(history, 'history_config', return_value=self.key), patch.object(history, 'revision', return_value='r'),                 patch.object(history, 'context', return_value=self.ctx), patch.object(history, 'fetch', side_effect=fetch),                 patch.object(history, 'sanitized', side_effect=lambda r, c: dict(r)),                 patch.object(history, 'classify', return_value=({'reason': 'ready'}, None, None)):
            history.process_history()
        run.refresh_from_db()
        self.assertEqual((run.state, run.rows, run.next_page, run.error_code), ('paused', [], 1, ''))
