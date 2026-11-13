"""Calendar periods for HR publications; no attendance calculation."""
from datetime import timedelta

from rest_framework.exceptions import ValidationError

from .services import month_bounds


def board_periods(month):
    first, last = month_bounds(month)
    periods = []

    def append(key, title, start, end):
        periods.append({'key': key, 'label': f'{title} · {start:%d/%m}–{end:%d/%m}',
                        'start_date': str(start), 'end_date': str(end),
                        'file_kind': 'sheet' if key == 'month' else 'image'})

    if first.weekday() in range(1, 6):
        append('head', 'Đầu tháng', first, min(last, first + timedelta(days=5-first.weekday())))
    monday_offset = (7-first.weekday()) % 7
    week = 1
    for offset in range(monday_offset, last.day, 7):
        start = first + timedelta(days=offset)
        end = first + timedelta(days=min(offset+5, last.day-1))
        append(f'week-{week}', f'Tuần {week}', start, end)
        week += 1
    append('month', 'Cả tháng', first, last)
    return periods


def board_period(month, key='month'):
    for period in board_periods(month):
        if period['key'] == key:
            return period
    raise ValidationError({'period': 'Kỳ không thuộc tháng đã chọn. Hãy chọn lại tuần hoặc cả tháng.'})
