"""ADR-0078 request measurement: real CRM worker + real Facebook Reader code.

Only the Meta network layer is simulated (and counted); CRM reader_client,
Reader server/meta/cost_group/cost_run and the pacer bookkeeping are real.
Skipped where the reader source is not present (e.g. the CRM image).
"""
import io
import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock, skipUnless
from urllib.error import HTTPError
from urllib.parse import urlsplit, parse_qs
from zoneinfo import ZoneInfo
from django.test import TestCase
from django.utils import timezone
from . import cost_group
from .campaign_collection import step
from .models import CampaignAccount, CampaignCollection, CampaignCollectionItem, CampaignReset
from . import test_campaigns

READER = Path(__file__).resolve().parents[3] / 'facebook-reader'
REV = 'e' * 64
TOKEN = 'FAKE-ONLY-MEASURE-TOKEN'
ACCOUNTS = 34
VN = ZoneInfo('Asia/Ho_Chi_Minh')


class FakeGraph:
    """Counts every Graph GET by kind. Never touches the network."""
    def __init__(self, accounts, days, revoke_after=None, denied=()):
        # revoke_after: the token loses ads_read (token-wide). denied: grants removed per account.
        self.accounts, self.days, self.revoke_after, self.denied = accounts, days, revoke_after, set(denied)
        self.counts = {'permissions': 0, 'adaccounts': 0, 'metadata': 0, 'insights': 0}
        self.log = []

    def open(self, req, timeout=None):
        url = urlsplit(req.full_url)
        path = url.path.split('/', 2)[2]
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        assert TOKEN not in req.full_url and 'access_token' not in query
        self.log.append((path, query.get('fields')))
        if path == 'me/permissions':
            self.counts['permissions'] += 1
            revoked = self.revoke_after is not None and self.counts['insights'] >= self.revoke_after
            body = {'data': [{'permission': 'ads_read', 'status': 'declined' if revoked else 'granted'}]}
        elif path == 'me/adaccounts':
            self.counts['adaccounts'] += 1
            start = int(query.get('after', '0'))
            limit = int(query['limit'])
            page = self.accounts[start:start + limit]
            body = {'data': [self.meta(a) for a in page]}
            if start + limit < len(self.accounts):
                body['paging'] = {'next': 'ignored', 'cursors': {'after': str(start + limit)}}
        elif path.endswith('/insights'):
            self.counts['insights'] += 1
            account = path.split('/')[0]
            if (self.revoke_after is not None and self.counts['insights'] > self.revoke_after) or account in self.denied:
                raise HTTPError(req.full_url, 403, 'denied', {}, io.BytesIO(b'{"error":{"code":200}}'))
            body = {'data': [{'account_id': account[4:], 'campaign_id': '9' + account[4:], 'campaign_name': 'LINHTX - QA',
                              'date_start': str(day), 'date_stop': str(day), 'spend': '1.234567',
                              'account_currency': 'USD'} for day in self.days]}
        else:
            self.counts['metadata'] += 1
            body = self.meta(path)
        return Response(body)

    @staticmethod
    def meta(account):
        return {'id': account, 'name': 'QA ' + account, 'currency': 'USD', 'timezone_name': 'Asia/Ho_Chi_Minh'}

    @property
    def total(self):
        return sum(self.counts.values())


class Response(io.BytesIO):
    def __init__(self, body):
        super().__init__(json.dumps(body).encode())
        self.headers = {}

    def __enter__(self): return self
    def __exit__(self, *args): return False


@skipUnless(READER.is_dir(), 'facebook-reader source not present')
class RequestMeasureTests(TestCase):
    setUp_base = test_campaigns.CampaignTests.setUp

    def setUp(self):
        self.setUp_base()
        # The shared setUp stubs reader_client verify_read_only; measure the real call.
        for patcher in [c for c in mock._patch._active_patches if getattr(c, 'attribute', None) == 'verify_read_only']:
            patcher.stop()
        sys.path.insert(0, str(READER))
        self.addCleanup(sys.path.remove, str(READER))
        import server, meta, cost_run
        self.server, self.meta, self.cost_run = server, meta, cost_run
        # The reader checks the month with its own clock; it runs on the tests' November 2026 clock too.
        class AppClock(meta.datetime):
            @classmethod
            def now(cls, tz=None):
                return timezone.now().astimezone(tz) if tz else timezone.now().replace(tzinfo=None)
        clock = mock.patch.object(meta, 'datetime', AppClock); clock.start(); self.addCleanup(clock.stop)
        cost_run._RUNS.clear(); cost_group._RUNS.clear()
        self.addCleanup(cost_run._RUNS.clear); self.addCleanup(cost_group._RUNS.clear)
        today = timezone.now().astimezone(VN).date()  # the app clock (tests run on a November 2026 clock)
        self.days = [d for d in (today - timedelta(days=1), today) if d.month == today.month]
        self.connection.source_revision = REV; self.connection.save()
        CampaignAccount.objects.exclude(pk=self.account.pk).delete()
        self.account.account_id = 'act_1000'; self.account.timezone = 'Asia/Ho_Chi_Minh'; self.account.currency = 'USD'
        self.account.save()
        self.rows = [self.account] + [CampaignAccount.objects.create(connection=self.connection, account_id=f'act_{1000+i}',
            name=f'QA {i}', currency='USD', timezone='Asia/Ho_Chi_Minh') for i in range(1, ACCOUNTS)]

    def collection(self):
        CampaignCollection.objects.all().delete()
        CampaignReset.objects.all().delete()
        batch = CampaignCollection.objects.create(connection=self.connection, actor_uuid=self.me,
            revision=self.connection.revision, source_revision=REV, date_from=self.days[0], date_to=self.days[-1],
            selective=True, telemetry={'kind': 'slot'})
        for row in self.rows:
            CampaignCollectionItem.objects.create(collection=batch, account=row, date_from=self.days[0], date_to=self.days[-1])
        return batch

    def reader_opener(self):
        """CRM mTLS opener -> real Reader dispatch (status/errors as the HTTP handler maps them)."""
        test = self
        class Opener:
            def open(self, req, timeout=None):
                target = req.full_url.split('facebook-reader:8443', 1)[1]
                try:
                    return Response(test.server.dispatch(target))
                except test.meta.MetaError as error:
                    raise HTTPError(req.full_url, 409 if error.code == 'revision' else 502, 'x', {},
                                    io.BytesIO(json.dumps({'code': error.code, 'retry_after': error.retry_after}).encode()))
        return Opener()

    def measure(self, env, graph=None, run_count=None):
        graph = graph or FakeGraph([r.account_id for r in self.rows], self.days)
        pacer = mock.Mock(interval=5); pacer.wait.return_value = 0
        batch = self.collection()
        # Same as the VPS worker: the legacy single path uses the combined account+insights read.
        with self.settings(FACEBOOK_COMBINED_READ=True), mock.patch.dict(os.environ, env), \
                mock.patch.object(self.meta, 'build_opener', return_value=graph), \
                mock.patch.object(self.meta, 'PACER', pacer), \
                mock.patch.object(self.server, 'token_value', return_value=TOKEN), \
                mock.patch.object(self.server, 'revision', return_value=REV), \
                mock.patch('crm_domain.reader_client.ssl.create_default_context'), \
                mock.patch('crm_domain.reader_client.build_opener', return_value=self.reader_opener()):
            for _ in range(200):
                step(batch); batch.refresh_from_db()
                if batch.status != 'collecting':
                    break
        jobs = CampaignReset.objects.order_by('account__account_id')
        return {'graph': dict(graph.counts), 'total': graph.total, 'paced': pacer.wait.call_count,
                'status': batch.status, 'error': batch.error_code,
                'ready': jobs.filter(status='ready').count(),
                'spend': {j.account.account_id: j.payload.get('spend') for j in jobs if j.status == 'ready'}}

    def record(self, name, result):
        out = os.getenv('CPQC_MEASURE_OUT')
        if out:
            data = json.loads(Path(out).read_text()) if Path(out).exists() else {}
            data[name] = result; Path(out).write_text(json.dumps(data, indent=1, default=str))

    def test_slot_request_counts_legacy_group_run(self):
        modes = {'legacy': {'FACEBOOK_CPQC_GROUP_READ': '0', 'FACEBOOK_CPQC_RUN_READ': '0'},
                 'group_adr0077': {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '0'},
                 'run_adr0078': {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '1'}}
        results = {}
        for name, env in modes.items():
            cost_group._RUNS.clear(); self.cost_run._RUNS.clear()
            results[name] = self.measure(env)
            self.record(name, {k: v for k, v in results[name].items() if k != 'spend'})
        for name, result in results.items():
            with self.subTest(mode=name):
                self.assertEqual(result['status'], 'ready', result)
                self.assertEqual(result['ready'], ACCOUNTS)
                self.assertEqual(result['paced'], result['total'])
        # Identical money in every mode; only the request pattern changes.
        self.assertEqual(results['legacy']['spend'], results['group_adr0077']['spend'])
        self.assertEqual(results['legacy']['spend'], results['run_adr0078']['spend'])
        # Calibrated against VPS evidence: the 09:00 slot (34 accounts) used 136 requests, 68 permission.
        self.assertEqual(results['legacy']['total'], 136)
        self.assertEqual(results['legacy']['graph']['permissions'], 68)
        self.assertEqual(results['group_adr0077']['total'], 92)
        run = results['run_adr0078']['graph']
        self.assertEqual(run, {'permissions': 1, 'adaccounts': 1, 'metadata': 0, 'insights': ACCOUNTS})

    def test_second_collection_begins_its_own_run(self):
        env = {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '1'}
        first = self.measure(env)
        second = self.measure(env)
        self.assertEqual(first['graph']['permissions'], 1)
        self.assertEqual(second['graph']['permissions'], 1)
        self.record('second_collection', {k: v for k, v in second.items() if k != 'spend'})

    def test_reader_restart_mid_collection_begins_exactly_one_new_run(self):
        env = {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '1'}
        original = self.cost_run.lookup
        calls = {'n': 0}
        def restart_once(run_id, revision):
            calls['n'] += 1
            if calls['n'] == 5: self.cost_run._RUNS.clear()  # simulated reader restart
            return original(run_id, revision)
        with mock.patch.object(self.cost_run, 'lookup', side_effect=restart_once):
            result = self.measure(env)
        self.assertEqual(result['status'], 'ready', result)
        self.assertEqual(result['graph']['permissions'], 2)
        self.assertEqual(result['graph']['adaccounts'], 2)
        self.assertEqual(result['ready'], ACCOUNTS)
        self.record('reader_restart', {k: v for k, v in result.items() if k != 'spend'})

    def test_permission_revoked_mid_run_blocks_without_partial_publication_rows(self):
        env = {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '1'}
        graph = FakeGraph([r.account_id for r in self.rows], self.days, revoke_after=10)
        result = self.measure(env, graph)
        self.assertEqual(result['status'], 'blocked')
        self.assertEqual(result['error'], 'permission')
        # Accounts read before revocation are ready-but-unpublished; publication re-verifies the source.
        self.assertLessEqual(result['ready'], 10)
        self.assertFalse(CampaignReset.objects.filter(status='failed').exclude(payload={}).exists())
        self.record('revoked_mid_run', {k: v for k, v in result.items() if k != 'spend'})

    def test_one_account_without_grant_is_isolated_and_the_slot_continues(self):
        # ADR-0080: Meta 403 on one account while the token still has ads_read.
        env = {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '1'}
        denied = self.rows[4].account_id
        graph = FakeGraph([r.account_id for r in self.rows], self.days, denied=[denied])
        result = self.measure(env, graph)
        self.assertEqual(result['status'], 'ready', result)
        self.assertEqual(result['ready'], ACCOUNTS - 1)
        failed = CampaignReset.objects.get(account__account_id=denied)
        self.assertEqual((failed.status, failed.error_code, failed.payload), ('failed', 'account_permission', {}))
        self.record('one_account_denied', {k: v for k, v in result.items() if k != 'spend'})

    def test_every_account_of_a_group_denied_checks_the_token_once(self):
        env = {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '1'}
        denied = [r.account_id for r in self.rows[:3]]
        graph = FakeGraph([r.account_id for r in self.rows], self.days, denied=denied)
        result = self.measure(env, graph)
        self.assertEqual(result['status'], 'ready', result)
        self.assertEqual(result['ready'], ACCOUNTS - 3)
        self.assertEqual(result['graph']['permissions'], 2)  # run start + one status check

    def test_old_reader_without_cost_run_keeps_group_read(self):
        env = {'FACEBOOK_CPQC_GROUP_READ': '1', 'FACEBOOK_CPQC_RUN_READ': '1'}
        real = self.server.operation
        def old_reader(target):
            if '/cost-run' in target or 'run=' in target:
                raise self.meta.MetaError('invalid_data')
            return real(target)
        with mock.patch.object(self.server, 'operation', side_effect=old_reader):
            result = self.measure(env)
        self.assertEqual(result['status'], 'ready', result)
        self.assertEqual(result['ready'], ACCOUNTS)
        self.record('old_reader_fallback', {k: v for k, v in result.items() if k != 'spend'})
