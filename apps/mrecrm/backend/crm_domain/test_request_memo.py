"""The per-request report memo never outlives one report read (Đợt A)."""
from unittest.mock import patch
from django.test import SimpleTestCase
from .request_memo import active, remember, request_memo
from .report_snapshot import report_snapshot


class RequestMemoTests(SimpleTestCase):
    databases = {'default'}

    def test_nothing_is_remembered_outside_a_report_read(self):
        calls = []
        self.assertFalse(active())
        self.assertEqual(remember('k', lambda: calls.append(1) or len(calls)), 1)
        self.assertEqual(remember('k', lambda: calls.append(1) or len(calls)), 2)

    def test_one_read_shares_and_the_next_read_starts_empty(self):
        calls = []
        compute = lambda: calls.append(1) or len(calls)
        with request_memo():
            self.assertEqual(remember('sources', compute), 1)
            with request_memo():  # nested report call shares the outer memo
                self.assertEqual(remember('sources', compute), 1)
        self.assertFalse(active())
        with request_memo():
            self.assertEqual(remember('sources', compute), 2)

    def test_memo_is_dropped_even_when_the_read_fails(self):
        with self.assertRaises(RuntimeError):
            with request_memo():
                remember('team-a', lambda: 'secret')
                raise RuntimeError()
        self.assertFalse(active())
        with request_memo():
            self.assertEqual(remember('team-a', lambda: 'fresh'), 'fresh')

    def test_report_snapshot_opens_and_closes_the_memo(self):
        with report_snapshot():
            self.assertTrue(active())
            remember('x', lambda: 1)
        self.assertFalse(active())


class RequestMemoAcrossRequestsTests(SimpleTestCase):
    """Two report reads in a row never see each other's sources."""
    databases = {'default'}

    def test_converted_reads_sources_once_per_report_and_again_next_report(self):
        from . import cpqc
        seen = []
        def fake_sources(team, start, end):
            seen.append(team)
            return [], [], [], 'sig-' + team
        with patch.object(cpqc, 'sources', side_effect=fake_sources):
            with report_snapshot():
                a1 = cpqc.converted('team-a', '2026-10-01', '2026-10-01', [])[2]
                a2 = cpqc.converted('team-a', '2026-10-01', '2026-10-01', [])[2]
            with report_snapshot():
                b = cpqc.converted('team-b', '2026-10-01', '2026-10-01', [])[2]
                a3 = cpqc.converted('team-a', '2026-10-01', '2026-10-01', [])[2]
        self.assertEqual((a1, a2, b, a3), ('sig-team-a', 'sig-team-a', 'sig-team-b', 'sig-team-a'))
        self.assertEqual(seen, ['team-a', 'team-b', 'team-a'])
