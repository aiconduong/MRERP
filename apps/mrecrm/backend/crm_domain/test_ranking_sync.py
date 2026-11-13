import hashlib
import json
import tempfile
import time
from datetime import date, timedelta
from django.utils import timezone
from pathlib import Path
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from django.db import transaction
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from .models import ReportPublication
from .report_publication import record_publication
from .ranking_sync import PATH
from .tests import context


class PublicationTests(TestCase):
    def test_months_idempotency_and_rollback(self):
        for _ in range(2):
            with transaction.atomic():
                record_publication('sheet', 'fixture', date(2026, 9, 30), date(2026, 10, 2))
        self.assertEqual(list(ReportPublication.objects.order_by('month').values_list('month', flat=True)), ['2026-09', '2026-10'])
        with self.assertRaises(RuntimeError), transaction.atomic():
            record_publication('sheet', 'rolled-back', date(2026, 11, 1), date(2026, 11, 1))
            raise RuntimeError()
        self.assertEqual(ReportPublication.objects.count(), 2)

    def test_sheet_commit_emits_once_but_preview_does_not(self):
        from .sheet_metrics import preview_sheet, commit_sheet
        ctx = context()
        data = {'kind': 'sheet_metrics', 'team_uuid': ctx['teams'][0]['uuid'], 'from': '2026-10-01', 'to': '2026-10-01',
                'orders_tsv': 'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t100',
                'costs_tsv': 'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t20'}
        preview = preview_sheet(data, ctx)
        self.assertEqual(ReportPublication.objects.count(), 0)
        commit_sheet(preview['uuid'], {'version': preview['version'], 'complete': True}, ctx)
        self.assertEqual(list(ReportPublication.objects.values_list('month', flat=True)), ['2026-10'])


class ServiceReadTests(TestCase):
    @override_settings(APP_ENV='production', CACHES={
        'default': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache'},
        'security': {'BACKEND': 'django.core.cache.backends.locmem.LocMemCache', 'LOCATION': 'ranking-replay-test'},
    })
    def test_production_nonce_required_and_not_reusable(self):
        from django.core.cache import caches
        caches['security'].clear()
        self.assertEqual(self.call({'action': 'changes'}).status_code, 401)
        self.assertEqual(self.call({'action': 'changes'}, {'jti': 'test-once'}).status_code, 200)
        self.assertEqual(self.call({'action': 'changes'}, {'jti': 'test-once'}).status_code, 401)
        with patch('crm_domain.ranking_sync.caches') as unavailable:
            unavailable.__getitem__.return_value.add.side_effect = ConnectionError
            self.assertEqual(self.call({'action': 'changes'}, {'jti': 'outage'}).status_code, 401)

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.key = Ed25519PrivateKey.generate()
        path = Path(self.directory.name) / 'public.json'
        path.write_text(json.dumps({'public_keys': {'fixture': self.key.public_key().public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo).decode()}}))
        settings = override_settings(RANKING_SYNC_KEYS=str(path))
        settings.enable(); self.addCleanup(settings.disable)
        self.client = APIClient()

    def token(self, raw, **changes):
        now = int(time.time()) - 2
        claims = {'iss': 'mrerp-ranking-sync', 'aud': 'mrecrm-ranking-sync', 'iat': now, 'exp': now + 30,
                  'scope': 'ranking:read', 'method': 'POST', 'target': PATH, 'body_sha256': hashlib.sha256(raw).hexdigest()}
        claims.update(changes)
        return jwt.encode(claims, self.key, algorithm='EdDSA', headers={'kid': 'fixture'})

    def call(self, payload, changes=None, raw_override=None, path=PATH):
        raw = json.dumps(payload).encode()
        return self.client.post(path, data=raw_override or raw, content_type='application/json', HTTP_AUTHORIZATION='Bearer ' + self.token(raw, **(changes or {})))

    def test_events_paginated_and_read_only(self):
        ReportPublication.objects.bulk_create([ReportPublication(key=str(i), month='2026-10') for i in range(105)])
        self.assertEqual(self.call({'action':'changes'}).data['events'], [])
        ReportPublication.objects.update(created_at=timezone.now()-timedelta(seconds=31))
        first = self.call({'action': 'changes'}); self.assertEqual(first.status_code, 200, first.data)
        self.assertEqual(len(first.data['events']), 100)
        second = self.call({'action': 'changes', 'after': first.data['cursor']})
        self.assertEqual(len(second.data['events']), 5)
        self.assertEqual(set(first.data), {'events', 'cursor'})
        self.assertEqual(set(first.data['events'][0]), {'id', 'month'})

    def test_auth_fail_closed_expired_wrong_scope_body_and_path(self):
        raw = b'{"action":"changes"}'
        self.assertEqual(self.client.post(PATH, data=raw, content_type='application/json').status_code, 401)
        for changes in [{'exp': 1}, {'scope': 'orders:read'}, {'aud': 'other'}, {'iss': 'other'}, {'method': 'GET'}, {'target': '/other/'}, {'exp': int(time.time()) + 120}]:
            self.assertEqual(self.call({'action': 'changes'}, changes).status_code, 401, changes)
        self.assertEqual(self.call({'action': 'changes'}, raw_override=b'{"action":"ranking"}').status_code, 401)
        self.assertEqual(self.call({'action': 'changes'}, path=PATH+'?extra=1').status_code, 401)
        self.assertNotEqual(self.call({'action': 'changes'}, path='/api/v1/crm/orders/').status_code, 200)

    def test_ranking_uses_only_projection_and_fixed_source(self):
        ctx = context()
        with patch('crm_domain.ranking_sync.ranking', return_value={'results': []}) as reader:
            response = self.call({'action': 'ranking', 'month': '2026-10', 'teams': ctx['teams'], 'employees': ctx['employees']})
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual(set(response.data), {'revenue', 'profit', 'ratio'})
            self.assertEqual(reader.call_count, 3)
            self.assertTrue(all(c.args[0]['report_source'] == 'facebook_sheet' and c.args[1]['role'] == 'rewards_reader' for c in reader.call_args_list))
        self.assertEqual(self.call({'action': 'ranking', 'month': '2026-99'}).status_code, 400)
        self.assertEqual(self.call({'action': 'ranking', 'month': '2026-10'}).status_code, 400)
