"""ADR-0115: CRM only reads its sources. Any write to Webcake, POS, Facebook, Google or LadiPage is refused,
and a code change that adds one fails here."""
import ast
import re
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request

from django.test import SimpleTestCase

from . import pos_client, source_guard, webcake_history, webcake_sync

HERE = Path(__file__).resolve().parent
APPS = HERE.parents[2]
URLS = ['https://api.webcake.io/api/v1/pages/all', 'https://pos.pages.fm/api/v1/shops/1/orders',
        'https://graph.facebook.com/v21.0/act_1/campaigns', 'https://googleads.googleapis.com/v20/customers/1/googleAds:mutate',
        'https://sheets.googleapis.com/v4/spreadsheets/x', 'https://api.ladipage.com/x']
# Modules allowed to open network connections themselves: they only talk to MRERP's own services or to CRM's
# own readers (facebook-reader, google-ads-reader), never to a source host.
INTERNAL_ONLY = {'identity.py', 'automation_context.py', 'facebook_configuration.py', 'google_ads.py', 'reader_client.py'}
SOURCE_LITERAL = re.compile(r'webcake\.io|pages\.fm|graph\.facebook\.com|googleapis\.com|docs\.google\.com|ladipage\.com')


def code_files():
    for path in sorted(HERE.glob('*.py')):
        if not path.name.startswith(('test_', 'sim_')) and path.name != 'tests.py':
            yield path


class GuardTests(SimpleTestCase):
    def test_only_get_reaches_a_source(self):
        for url in URLS:
            source_guard.check(Request(url))  # a read is fine
            for method in ('POST', 'PUT', 'PATCH', 'DELETE'):
                with self.subTest(url=url, method=method), self.assertRaises(source_guard.SourceWriteBlocked):
                    source_guard.check(Request(url, method=method))
            with self.assertRaises(source_guard.SourceWriteBlocked):
                source_guard.check(Request(url, data=b'{}'))  # a body makes urllib send POST

    def test_a_write_never_leaves_the_machine(self):
        with patch('crm_domain.source_guard._build_opener') as real:
            opener = source_guard.build_opener()
            with self.assertRaises(source_guard.SourceWriteBlocked):
                opener.open(Request('https://api.webcake.io/api/v1/pages/1', method='PUT'))
            real.return_value.open.assert_not_called()
            opener.open(Request('https://api.webcake.io/api/v1/pages/all'))
            real.return_value.open.assert_called_once()

    def test_webcake_and_pos_open_through_the_guard(self):
        for module in (webcake_sync, webcake_history, pos_client):
            self.assertIs(module.build_opener, source_guard.build_opener, module.__name__)

    def test_no_other_module_opens_the_network_or_names_a_source_host_outside_the_guard(self):
        guarded = {'webcake_sync.py', 'webcake_history.py', 'pos_client.py', 'source_guard.py'}
        for path in code_files():
            text = path.read_text(encoding='utf-8')
            tree = ast.parse(text)
            raw_network = any(isinstance(n, ast.ImportFrom) and n.module in {'urllib.request', 'http.client', 'requests', 'httpx'}
                              and any(a.name in {'build_opener', 'urlopen', 'HTTPSConnection', 'HTTPConnection', '*'} for a in n.names)
                              for n in ast.walk(tree)) or re.search(r'^\s*import (requests|httpx)\b', text, re.M)
            if path.name in guarded:
                self.assertNotRegex(text, r'from urllib\.request import[^\n]*\bbuild_opener\b' if path.name != 'source_guard.py' else r'$^')
                continue
            with self.subTest(module=path.name):
                if raw_network:
                    self.assertIn(path.name, INTERNAL_ONLY, 'Mở kết nối mạng phải đi qua source_guard (ADR-0115).')
                if path.name in INTERNAL_ONLY:
                    self.assertIsNone(SOURCE_LITERAL.search(text), 'Module nội bộ không được gọi thẳng tới nguồn.')

    def test_readers_never_write(self):
        if not (APPS / 'facebook-reader').exists():
            self.skipTest('reader sources are not in this image')
        meta = (APPS / 'facebook-reader' / 'meta.py').read_text(encoding='utf-8')
        self.assertEqual(set(re.findall(r'method\s*=\s*["\'](\w+)', meta)), {'GET'})
        gads = (APPS / 'google-ads-reader' / 'gads.py').read_text(encoding='utf-8')
        self.assertNotRegex(gads, r"f?['\"][^'\"\n]*:mutate")
        self.assertIn("endswith('/googleAds:search')", gads)

    def test_no_bulk_attach_extension(self):
        self.assertFalse((APPS / 'webcake-attach-extension').exists(), 'Tiện ích ghi vào Webcake đã gỡ (ADR-0115).')
