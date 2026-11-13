"""Synthetic full-month Team board. Only writes to an explicitly isolated QA database."""
from calendar import monthrange
from datetime import datetime
from io import BytesIO
from pathlib import Path

import django
django.setup()
from django.conf import settings
from openpyxl import Workbook
from people_domain.models import Employee
from leave_domain.models import AttendanceEmployeeMapping

root = Path(__file__).resolve().parents[5]
from scratch_database import require_scratch_database
require_scratch_database(settings.DATABASES['default'], root / 'tmp')

# Keep the preview's manually selected identity case visible on every test run.
AttendanceEmployeeMapping.objects.filter(source_code__startswith='UFT').delete()
staff = Employee.objects.get(employee_code='STF01')
names = ['Trần Quốc Bảo', 'Lê Thu Hà', 'Phạm Đức Long', 'Vũ Ngọc Mai', 'Đỗ Tuấn Kiệt', 'Nguyễn Thị Huyền', 'Phạm Thái Hưng']
people = [('00001', staff.display_name)]
for index, name in enumerate(names, 2):
    code = f'UFT{index:02}'
    employee, _ = Employee.objects.get_or_create(employee_code=code, defaults={'display_name': name, 'team': staff.team, 'employment_status': 'official'})
    people.append((code, employee.display_name))

book = Workbook()
sheet = book.active
sheet.title = 'Chi Tiet'
for index, (code, name) in enumerate(people):
    sheet.append(['BẢNG CHI TIẾT CHẤM CÔNG'])
    sheet.append([f'Mã nhân viên: {code}   Tên nhân viên: {name}   Bộ phận: Alpha'])
    sheet.append(['Ngày', 'Thứ', '1', None, '2', None, '3', None, 'Trễ', 'Sớm', 'Công', 'T.Giờ', 'T.Ca1', 'T.Ca2', 'T.Ca3', 'Nơi làm việc'])
    for day in range(1, monthrange(2026, 9)[1] + 1):
        date = datetime(2026, 9, day)
        work = 0 if date.weekday() == 6 else (0.5 if day == 7 + index else 1)
        sheet.append([date, '', '08:00' if work else None, '12:00' if work == 0.5 else '17:00' if work else None, None, None, None, None, 0, 0, work, work * 8, 0, 0, 0])
stream = BytesIO()
book.save(stream)
(root / 'tmp/unified-attendance.xlsx').write_bytes(stream.getvalue())
print('Synthetic eight-person month fixture ready in scratch SQLite.')
