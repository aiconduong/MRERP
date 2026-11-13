import io
import unittest
from unittest.mock import Mock, patch

import local_runtime


class StartupTests(unittest.TestCase):
    def test_waits_through_database_failure_then_recovers(self):
        probe = Mock(side_effect=[False, False, True])
        sleep = Mock()
        local_runtime.wait_for_database(probe, sleep)
        self.assertEqual(probe.call_count, 3)
        self.assertEqual(sleep.call_count, 2)

    def test_does_not_wait_when_database_already_ready(self):
        sleep = Mock()
        local_runtime.wait_for_database(lambda: True, sleep)
        sleep.assert_not_called()

    def test_session_requires_valid_api_response(self):
        for body, status, expected in [
            (b'{"authenticated": false}', 200, True),
            (b'{"authenticated": true}', 200, True),
            (b'<html>frontend</html>', 200, False),
            (b'{}', 200, False),
            (b'{"authenticated": false}', 502, False),
        ]:
            with self.subTest(body=body, status=status):
                response = io.BytesIO(body)
                response.status = status
                with patch.object(local_runtime, 'urlopen', return_value=response):
                    self.assertEqual(local_runtime.session_ready(), expected)

    def test_unreachable_api_not_ready(self):
        with patch.object(local_runtime, 'urlopen', side_effect=OSError):
            self.assertFalse(local_runtime.session_ready())


if __name__ == '__main__':
    unittest.main()
