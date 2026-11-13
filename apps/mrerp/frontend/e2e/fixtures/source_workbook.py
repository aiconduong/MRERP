"""Generate a fully synthetic 60-person source-viewer workbook; never read HR files."""
from datetime import datetime
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from pathlib import Path

def generate(path):
    book=Workbook();sheet=book.active;sheet.title='Chi Tiet'
    names=['Nguyễn Minh Anh','Trần Quốc Bảo','Lê Thu Hà','Phạm Đức Long','Vũ Ngọc Mai','Đỗ Tuấn Kiệt']
    for index in range(60):
        first=sheet.max_row+1 if index else 1
        sheet.append(['BẢNG CHI TIẾT CHẤM CÔNG'])
        sheet.append([f'Mã nhân viên: QA{index:04}   Tên nhân viên: {names[index%6]}   Bộ phận: Alpha'])
        sheet.append(['DỮ LIỆU GIẢ KIỂM THỬ, KHÔNG DÙNG TÍNH LƯƠNG'])
        sheet.append(['Ngày','Thứ','1',None,'2',None,'3',None,'Trễ','Sớm','Công','T.Giờ','T.Ca1','T.Ca2','T.Ca3','Nơi làm việc'])
        sheet.append([None,None,'Vào','Ra','Vào','Ra','Vào','Ra'])
        for day in range(1,31):
            value=0 if datetime(2026,9,day).weekday()==6 else (0.5 if day==7 else 1)
            sheet.append([datetime(2026,9,day),'','08:00' if value else None,'12:00' if value==0.5 else '17:00' if value else None,None,None,None,None,0,0,value,value*8,0,0,0,'Mẫu QA'])
        sheet.append([''])
        for offset in range(3):sheet.merge_cells(start_row=first+offset,start_column=1,end_row=first+offset,end_column=16)
        for cell in sheet[first]: cell.font=Font(bold=True);cell.fill=PatternFill('solid',fgColor='FFF4CC')
    guide=book.create_sheet('Huong dan')
    for i in range(10):guide.append([f'Hướng dẫn minh họa {i+1}'])
    book.save(path)

if __name__ == "__main__":
    import sys
    target = Path(sys.argv[1]).resolve()
    scratch = Path(__file__).resolve().parents[5] / "tmp"
    if not target.is_relative_to(scratch):
        raise SystemExit("Synthetic workbook output must be under ignored tmp/.")
    target.parent.mkdir(parents=True, exist_ok=True)
    generate(target)
