"""Read HR monthly exports without executing formulas or changing HR workdays."""
import calendar
import unicodedata
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation
from rest_framework.exceptions import ValidationError

WEEKDAYS = ('Hai', 'Ba', 'Tư', 'Năm', 'Sáu', 'Bảy', 'CN')
HR_MARKS = {'', 'x', 'x/2', 'tv', 'tv/2', 't3', 'l', 'p', 'p/2', 'k/2', 'm', 's', 'm/s', 's/m'}


def mark_flags(mark):
    if mark is None or str(mark).strip().casefold() not in HR_MARKS:
        return None, None
    parts = str(mark).strip().casefold().split('/')
    return 'm' in parts, 's' in parts


def attach_hr_summary(employee, summary):
    """Keep raw clock data separate from HR's daily decisions and totals."""
    marks = summary.get('hr_daily_marks') if summary else None
    for row in employee['rows']:
        row['hr_daily_mark'] = marks.get(row['date']) if marks is not None else None
        if row.get('hr_month_summary'):
            row['hr_month_total'] = summary.get('workdays') if summary else None
            row['hr_max_workdays'] = summary.get('max_workdays') if summary else None
            row['hr_leave_days'] = summary.get('leave_days') if summary else None
            row['hr_late_days'] = summary.get('late_days') if summary else None
            row['hr_early_days'] = summary.get('early_days') if summary else None


def name_key(value):
    return ' '.join(unicodedata.normalize('NFC', str(value or '')).casefold().split())


def source_day(value, weekday, year, month, expected):
    candidates = set()
    if isinstance(value, (date, datetime)):
        candidates.add(date(value.year, value.month, value.day))
        try:
            candidates.add(date(value.year, value.day, value.month))
        except ValueError:
            pass
    elif isinstance(value, str):
        for fmt in ('%m/%d/%Y', '%d/%m/%Y', '%Y-%m-%d'):
            try:
                candidates.add(datetime.strptime(value.strip(), fmt).date())
            except ValueError:
                pass
    valid = [d for d in candidates if d.year == year and d.month == month
             and d.day == expected and WEEKDAYS[d.weekday()].casefold() == str(weekday).strip().casefold()]
    if len(valid) != 1:
        raise ValueError('Ngày, thứ và thứ tự ngày không khớp kỳ báo cáo.')
    return valid[0]


def number(value):
    if value in (None, ''):
        return None
    try:
        result = Decimal(str(value))
        if not result.is_finite() or result < 0 or result > 100000:
            raise InvalidOperation
        return str(result)
    except InvalidOperation as exc:
        raise ValueError('Số công/chỉ số HR không hợp lệ hoặc thiếu cache công thức.') from exc


def parse_hr_month(book, header, metrics):
    summary = book['Bảng công']
    try:
        month, year = int(summary['B3'].value), int(summary['B4'].value)
        count = calendar.monthrange(year, month)[1]
    except (ValueError, TypeError) as exc:
        raise ValidationError('Bảng công thiếu tháng/năm hợp lệ.') from exc
    if not 2000 <= year <= 2100:
        raise ValidationError('Năm bảng công không hợp lệ.')
    try:
        max_workdays = number(summary['B2'].value)
        if max_workdays is None or not 0 < Decimal(max_workdays) <= count:
            raise ValueError
    except ValueError as exc:
        raise ValidationError('Ô B2 phải có Công chuẩn hợp lệ của tháng (có giá trị, lớn hơn 0 và không vượt số ngày tháng).') from exc
    totals, summary_options = {}, []
    calendar_valid = all(isinstance(summary.cell(6, 16+d).value, (date, datetime)) and
                         summary.cell(6, 16+d).value.strftime('%Y-%m-%d') == date(year, month, d).isoformat()
                         for d in range(1, count+1))
    for rowno, row in enumerate(summary.iter_rows(min_row=9, max_row=1000, max_col=16+count, values_only=True), 9):
        if isinstance(row[0], (int, float)) and row[1]:
            item = {'row': str(rowno), 'name': str(row[1]), 'workdays': number(row[12]), 'leave_days': number(row[15])}
            # M already includes K (paid leave): never add the P marks a second time.
            item['max_workdays'] = max_workdays
            item['credited_workdays'] = str(min(Decimal(item['workdays']), Decimal(max_workdays))) if item['workdays'] is not None else None
            marks = {date(year, month, d).isoformat(): str(row[15+d] if row[15+d] is not None else '').strip() for d in range(1, count+1)} if calendar_valid else None
            flags = [mark_flags(v) for v in marks.values()] if marks is not None else []
            valid = bool(flags) and all(flag[0] is not None for flag in flags)
            item.update(hr_daily_marks=marks,
                        late_days=sum(f[0] for f in flags) if valid else None,
                        early_days=sum(f[1] for f in flags) if valid else None)
            summary_options.append(item)
            totals.setdefault(name_key(row[1]), []).append(item)
    employees, errors, seen, corrected = [], [], set(), 0
    for sheet in book:
        if sheet.title.strip() not in ('Thử việc', 'Chính thức'):
            continue
        current, ready, day_index = None, False, 0
        for rowno, row in enumerate(sheet.iter_rows(max_col=16, values_only=True), 1):
            if rowno > 20000:
                raise ValidationError('Bảng vượt giới hạn 20.000 dòng.')
            first = row[0]
            if first == 'BẢNG CHI TIẾT CHẤM CÔNG':
                current, ready = None, False
                continue
            match = header.search(first) if isinstance(first, str) else None
            if match:
                code, name = match[1].strip(), match[2].strip()
                if not code or len(code) > 64 or code in seen:
                    raise ValidationError('Mã chấm công thiếu hoặc lặp trong file.')
                seen.add(code)
                total = totals.get(name_key(name), [])
                current = {'code': code, 'name': name, 'rows': [], 'summary_row': total[0]['row'] if len(total) == 1 else None, 'hr_month_total': total[0]['workdays'] if len(total) == 1 else None, 'hr_leave_days': total[0]['leave_days'] if len(total) == 1 else None}
                employees.append(current)
                ready, day_index = False, 0
            elif first == 'Ngày':
                ready = list(row[8:15]) == ['Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3']
                if not ready:
                    raise ValidationError('Cột giờ/công không đúng mẫu HR.')
            elif current and ready and first not in (None, ''):
                day_index += 1
                try:
                    day = source_day(first, row[1], year, month, day_index)
                    punches = [v.strftime('%H:%M:%S') if isinstance(v, (time, datetime)) else str(v).strip() if v not in (None, '') else None for v in row[2:8]]
                    values = {}
                    invalid_metrics = []
                    for k, v in zip(metrics, row[8:15]):
                        try:
                            values[k] = number(v)
                        except ValueError:
                            if k == 'workdays':
                                raise
                            values[k] = None
                            invalid_metrics.append(k)
                    parsed = {'date': day.isoformat(), 'source_row': rowno, 'source_sheet': sheet.title,
                              'source_date': str(first), 'punches': punches,
                              'invalid_source_metrics': invalid_metrics, **values}
                    if day_index == 1:
                        parsed['hr_month_total'] = current['hr_month_total']
                        parsed['hr_month_summary'] = True
                        parsed['hr_leave_days'] = current['hr_leave_days']
                    parsed['timing'] = timing(punches, parsed['workdays'])
                    current['rows'].append(parsed)
                    if isinstance(first, (date, datetime)) and (first.month != month or first.day != day.day):
                        corrected += 1
                except ValueError as exc:
                    errors.append(f'{sheet.title}, dòng {rowno}: {exc}')
    if not employees or len(employees) > 500:
        raise ValidationError('File phải có từ 1 đến 500 nhân sự.')
    for employee in employees:
        selected = next((s for s in summary_options if s['row'] == employee['summary_row']), None)
        attach_hr_summary(employee, selected)
        if len(employee['rows']) != count:
            errors.append(f"Mã {employee['code']}: chưa xác minh đủ {count} ngày.")
    return {'month': f'{year:04d}-{month:02d}', 'employees': employees, 'errors': errors[:100],
            'row_count': sum(len(e['rows']) for e in employees), 'date_corrections': corrected,
            'format': 'hr-month-v1', 'summary_options': summary_options, 'warnings': ['Giữ công HR; ngày tháng được kiểm theo kỳ, thứ và chuỗi ngày.',
            f"{sum(e['hr_month_total'] is None for e in employees)} nhân sự chưa nối được tổng tháng HR; không suy tổng HR từ công ngày."]}


def timing(punches, workdays):
    """Observations, not disciplinary decisions. Missing punches are not zero."""
    raw = list(punches or [])
    raw += [None] * (6 - len(raw))
    def clock(value):
        if not value:
            return None
        try:
            return time.fromisoformat(value)
        except (ValueError, TypeError):
            return None
    parsed = [clock(v) for v in raw]
    ins, outs = [v for v in parsed[::2] if v], [v for v in parsed[1::2] if v]
    first, last = min(ins) if ins else None, max(outs) if outs else None
    missing = any(v and p is None for v, p in zip(raw, parsed)) or bool(ins) != bool(outs) or any(bool(parsed[i]) != bool(parsed[i+1]) for i in (0,2,4))
    missing = missing or (not ins and Decimal(workdays or '0') > 0)
    minutes = lambda t: t.hour * 60 + t.minute + Decimal(t.second) / 60
    return {'first_in': first.isoformat() if first else None, 'last_out': last.isoformat() if last else None,
            'late_minutes': str(max(Decimal(0), minutes(first)-483)) if first else None,
            'early_minutes': str(max(Decimal(0), 1050-minutes(last))) if last else None,
            'missing_punch': missing, 'rule': '08:03/17:30-v1'}
