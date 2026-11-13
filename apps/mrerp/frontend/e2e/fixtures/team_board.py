"""Synthetic source workbook for the Team publication browser flow."""
from pathlib import Path
from openpyxl import Workbook

book = Workbook(write_only=True)
sheet = book.create_sheet('Bảng công')
sheet.append(['Họ tên', 'Ngày 1', 'Ngày 2'])
sheet.append(['Nguyễn Minh Anh', 'x/2', 'tv'])
sheet.append(['Trần Quốc Bảo', 't3', '=1+2'])
book.create_sheet('Ghi chú').append(['Dữ liệu minh họa, không tính công'])
Path('tmp').mkdir(exist_ok=True)
book.save('tmp/team-board-e2e.xlsx')
