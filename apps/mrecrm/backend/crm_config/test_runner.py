"""Test clock (user 01/12/2026: "Sửa 155 test lỗi do tháng 11").

The CRM test data is written for November 2026 (fixed dates such as 2026-11-10), while the code only lets the
current month be updated (current_month.require_current). On 01/12/2026 the real month moved on and every such test
failed with period_closed. The tests run on a clock that starts at TEST_NOW and keeps ticking (durations and
timeouts behave as in real time). Override with CRM_TEST_NOW=2026-11-27T10:00:00+07:00. Only `manage.py test` uses
this runner; the running services are never affected.
"""
import os
import time as _time
from datetime import datetime, timedelta, timezone as dt_timezone

from django.test.runner import DiscoverRunner

TEST_NOW = '2026-11-27T10:00:00+07:00'  # after the latest fixed order time in the tests (26/11 10:05)


class FrozenMonthRunner(DiscoverRunner):
    def setup_test_environment(self, **kwargs):
        super().setup_test_environment(**kwargs)
        from django.utils import timezone
        start = datetime.fromisoformat(os.environ.get('CRM_TEST_NOW', TEST_NOW))
        if start.tzinfo is None:
            raise ValueError('CRM_TEST_NOW must carry a timezone')
        started = _time.perf_counter()  # fine-grained: monotonic() ticks every ~15 ms on Windows
        from django.conf import settings
        last = [start]

        def now():
            # Strictly increasing, like the real clock, so two saves never share a time (audit order).
            moment = max(start + timedelta(seconds=_time.perf_counter() - started), last[0] + timedelta(microseconds=1))
            last[0] = moment
            return moment.astimezone(dt_timezone.utc) if settings.USE_TZ else moment.replace(tzinfo=None)
        # Set directly, not with mock.patch: several tests call patch.stopall(), which would stop the clock.
        self._real_now, timezone.now = timezone.now, now

    def teardown_test_environment(self, **kwargs):
        from django.utils import timezone
        timezone.now = self._real_now
        super().teardown_test_environment(**kwargs)
