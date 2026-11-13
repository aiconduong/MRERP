"""Version 1 XLSX contracts. Formulas are rejected, never evaluated."""
from collections import OrderedDict
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from io import BytesIO
from xml.etree.ElementTree import ParseError
from defusedxml.common import DefusedXmlException
from zipfile import ZipFile, BadZipFile
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment
from rest_framework.exceptions import ValidationError

COLUMNS = {
    "performance": [("month", "Tháng"), ("team_code", "Mã Team"), ("employee_code", "Mã nhân sự"), ("personal_sales", "Doanh số cá nhân"), ("clearance_target", "Doanh số xả tồn tối thiểu"), ("clearance_sales", "Doanh số xả tồn"), ("clearance_profit", "Lợi nhuận gộp xả tồn"), ("clearance_cost", "Giá vốn xả tồn")],
    "orders": [
        ("code", "Mã đơn chuẩn"), ("line_code", "Mã dòng"), ("date", "Ngày tạo đơn"),
        ("team_code", "Mã Team"), ("employee_code", "Mã nhân sự"), ("source", "Nguồn dữ liệu"),
        ("customer_name", "Tên khách"), ("customer_phone", "Điện thoại"), ("customer_address", "Địa chỉ"),
        ("product", "Sản phẩm"), ("quantity", "Số lượng"), ("unit_price", "Đơn giá"),
        ("processing", "Xử lý đơn"), ("delivery", "Giao hàng"), ("payment", "Thanh toán"),
        ("carrier", "Đơn vị kho vận"), ("waybill", "Mã vận đơn"), ("cod_due", "COD phải thu"),
    ],
    "costs": [("code", "Mã khoản chi"), ("date", "Ngày phát sinh"), ("team_code", "Mã Team"), ("employee_code", "Mã nhân sự"), ("platform", "Nền tảng"), ("account", "Tài khoản quảng cáo"), ("amount", "Chi phí"), ("note", "Ghi chú")],
    "settlements": [("code", "Mã dòng chuyển tiền"), ("period", "Kỳ chuyển tiền"), ("carrier", "Đơn vị kho vận"), ("waybill", "Mã vận đơn"), ("collected", "COD báo thu"), ("shipping_fee", "Phí giao"), ("storage_fee", "Phí lưu kho"), ("return_fee", "Phí hoàn"), ("other_fee", "Khấu trừ khác"), ("received", "Thực chuyển"), ("date", "Ngày nhận tiền")],
}
STATES = {
    "processing": ["Mới", "Đã xác nhận", "Đang xử lý", "Hoàn tất", "Đã hủy"],
    "delivery": ["Chưa có dữ liệu giao hàng", "Chưa giao", "Đang giao", "Giao thành công", "Giao thất bại", "Hoàn hàng", "Đã hủy"],
    "payment": ["Chưa thanh toán", "Thanh toán một phần", "Đã thanh toán", "Đã hoàn tiền"],
}
FEES = ("shipping_fee", "storage_fee", "return_fee", "other_fee")
MONEY = ("cod_due", "amount", "unit_price", "collected", *FEES, "received")
LIMITS = {"code": 100, "line_code": 100, "source": 80, "customer_name": 160, "customer_phone": 40, "customer_address": 500, "product": 200, "platform": 80, "account": 120, "note": 500, "carrier": 100, "waybill": 100, "period": 100}


def decimal(value, *, optional=False, positive=False, signed=False):
    if value in (None, ""):
        if optional:
            return None
        raise ValueError("Thiếu số tiền/số lượng.")
    try:
        number = Decimal(str(value))
        if not number.is_finite() or (number < 0 and not signed) or abs(number) > Decimal("9999999999999999.99") or (positive and number <= 0) or number != number.quantize(Decimal("0.01")):
            raise ValueError()
    except (InvalidOperation, ValueError):
        raise ValueError("Số tiền/số lượng không hợp lệ; tối đa hai số thập phân, chỉ lợi nhuận được âm, không dùng dấu phân cách hàng nghìn.") from None
    return str(number.quantize(Decimal("0.01")))


def day(value, optional=False):
    if value in (None, "") and optional:
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    try:
        return date.fromisoformat(str(value)).isoformat()
    except ValueError:
        raise ValueError("Ngày cần định dạng YYYY-MM-DD hoặc ô ngày Excel.") from None


def month_day(value):
    if isinstance(value, (date, datetime)):
        return value.date().replace(day=1) if isinstance(value, datetime) else value.replace(day=1)
    text = str(value)
    if len(text) != 7 or text[4] != "-":
        raise ValueError("Tháng cần định dạng YYYY-MM.")
    try:
        return date.fromisoformat(text + "-01")
    except ValueError:
        raise ValueError("Tháng cần định dạng YYYY-MM.") from None


def performance_code(team, employee, month):
    return f"{team}:{employee}:{month.strftime('%Y-%m')}"


def parse(data, filename, kind, ctx):
    if kind not in COLUMNS:
        raise ValidationError("Loại dữ liệu không hợp lệ.")
    if not filename.lower().endswith(".xlsx") or len(data) > 10 * 1024 * 1024:
        raise ValidationError("Chỉ nhận XLSX tối đa 10 MB.")
    try:
        with ZipFile(BytesIO(data)) as archive:
            if sum(i.file_size for i in archive.infolist()) > 50 * 1024 * 1024 or any("vbaproject" in i.filename.lower() for i in archive.infolist()):
                raise ValueError()
        book = load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False)
        if "Du lieu" not in book.sheetnames:
            raise ValueError()
        sheet = book["Du lieu"]
        if sheet.max_row > 5001 or sheet.max_column > len(COLUMNS[kind]):
            raise ValidationError("Mẫu hỗ trợ tối đa 5.000 dòng và đúng các cột quy định.")
        iterator = sheet.iter_rows()
        header = next(iterator)
        if [str(c.value or "").strip() for c in header] != [label for _, label in COLUMNS[kind]]:
            raise ValidationError("Cột không đúng mẫu phiên bản 1. Hãy tải mẫu mới.")
        rows = list(iterator)
        for other in book.worksheets:
            if other.title == "Du lieu":
                continue
            if other.max_row > 10000 or other.max_column > 100:
                raise ValidationError("Sheet phụ vượt giới hạn hỗ trợ.")
            if any(c.data_type == "f" for cells in other.iter_rows() for c in cells):
                raise ValidationError("File có công thức ở sheet phụ. Dán giá trị trước khi nhập.")
    except ValidationError:
        raise
    except (BadZipFile, ValueError, KeyError, StopIteration, OSError, TypeError, ParseError, DefusedXmlException):
        raise ValidationError("Không đọc được mẫu XLSX. Cần sheet Du lieu và đúng các cột mẫu.") from None
    teams = {t["code"].casefold(): t for t in ctx["teams"]}
    employees = {e["code"].casefold(): e for e in ctx["employees"]}
    records, errors, seen = OrderedDict(), [], set()
    for index, cells in enumerate(rows, 2):
        if all(c.value is None for c in cells):
            continue
        try:
            if any(c.data_type == "f" for c in cells):
                raise ValueError("Không nhận công thức. Dán giá trị trước khi nhập.")
            row = {key: (str(cell.value).strip() if cell.value is not None else "") for (key, _), cell in zip(COLUMNS[kind], cells)}
            for key, value in row.items():
                if len(value) > LIMITS.get(key, 120):
                    raise ValueError(f"{key}: vượt độ dài cho phép.")
            if kind == "performance":
                month = month_day(cells[0].value)
                team = teams.get(row.pop("team_code").casefold())
                employee = employees.get(row["employee_code"].casefold())
                if not team or not employee or employee["team_uuid"] != team["uuid"]:
                    raise ValueError("Mã Team/nhân sự chưa khớp hoặc ngoài Team được phép.")
                row.pop("month")
                row.update(code=performance_code(team["uuid"], employee["uuid"], month), date=month.isoformat(), team_uuid=team["uuid"], team_name=team["name"], employee_uuid=employee["uuid"], employee_name=employee["name"], employee_code=employee["code"])
                for key in ("personal_sales", "clearance_target", "clearance_sales", "clearance_profit", "clearance_cost"):
                    row[key] = decimal(row[key], optional=True, signed=key == "clearance_profit")
                if row["code"] in seen:
                    raise ValueError("Nhân sự/Team/tháng bị lặp trong file.")
                seen.add(row["code"])
                records[row["code"]] = row
                continue
            if not row["code"]:
                raise ValueError("Thiếu mã bản ghi ổn định.")
            date_cell = cells[[key for key, _ in COLUMNS[kind]].index("date")].value
            row["date"] = day(date_cell, optional=kind == "settlements")
            if kind != "settlements":
                team = teams.get(row.pop("team_code").casefold())
                employee_code = row.pop("employee_code")
                employee = employees.get(employee_code.casefold()) if employee_code else None
                if not team:
                    raise ValueError("Mã Team chưa khớp hoặc ngoài phạm vi được phép.")
                if employee_code and (not employee or employee["team_uuid"] != team["uuid"]):
                    raise ValueError("Mã nhân sự chưa khớp hoặc không thuộc Team đã chọn.")
                row.update(team_uuid=team["uuid"], team_name=team["name"], employee_uuid=employee["uuid"] if employee else None, employee_name=employee["name"] if employee else "")
            for key in MONEY:
                if key in row:
                    row[key] = decimal(row[key], optional=key not in {"amount", "unit_price"})
            if kind == "orders":
                for key, states in STATES.items():
                    if row[key] not in states:
                        raise ValueError(f"{key}: trạng thái chưa hỗ trợ. Xem sheet Hướng dẫn.")
                if not row["source"] or not row["line_code"] or not row["product"]:
                    raise ValueError("Thiếu nguồn, mã dòng hoặc sản phẩm.")
                if (row["waybill"] and not row["carrier"]) or any(x in row["waybill"] for x in (",", ";", "\n")):
                    raise ValueError("Cần đơn vị kho vận và một mã vận đơn/đơn.")
                quantity = decimal(row.pop("quantity"), positive=True)
                if Decimal(quantity) > Decimal("9999999999.99"):
                    raise ValueError("Số lượng vượt giới hạn.")
                line = {"code": row.pop("line_code"), "product": row.pop("product"), "quantity": quantity, "unit_price": row.pop("unit_price")}
                unique = (row["code"], line["code"])
                if unique in seen:
                    raise ValueError("Mã dòng bị lặp trong cùng đơn.")
                if row["code"] in records:
                    previous = records[row["code"]]
                    if {k: v for k, v in previous.items() if k not in {"lines", "value"}} != row:
                        raise ValueError("Các dòng cùng đơn phải có cùng thông tin đơn, Team và vận đơn.")
                    previous["lines"].append(line)
                else:
                    records[row["code"]] = {**row, "lines": [line]}
            else:
                unique = row["code"]
                if unique in seen:
                    raise ValueError("Mã bản ghi bị lặp trong file.")
                if kind == "costs" and (not row["platform"] or not row["account"]):
                    raise ValueError("Thiếu nền tảng hoặc tài khoản quảng cáo.")
                if kind == "settlements":
                    if not all(row[k] for k in ("period", "carrier", "waybill")):
                        raise ValueError("Thiếu kỳ, kho vận hoặc mã vận đơn.")
                    if row["received"] is not None and row["date"] is None:
                        raise ValueError("Có thực chuyển thì cần ngày nhận tiền.")
                records[row["code"]] = row
            seen.add(unique)
        except ValueError as exc:
            errors.append({"row": index, "message": str(exc)})
    book.close()
    for row in records.values():
        if kind == "orders":
            try:
                row["value"] = decimal(sum(Decimal(x["quantity"]) * Decimal(x["unit_price"]) for x in row["lines"]).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
            except (ValueError, InvalidOperation):
                errors.append({"row": row["code"], "message": "Tổng giá trị đơn vượt giới hạn hỗ trợ."})
    if not records and not errors:
        errors.append({"row": 2, "message": "File chưa có dữ liệu."})
    return list(records.values()), errors


def safe_cell(value):
    if value is None:
        return ""
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def workbook(columns, rows, *, ctx=None, kind=None):
    book = Workbook()
    sheet = book.active
    sheet.title = "Du lieu"
    sheet.append([label for _, label in columns])
    for row in rows:
        sheet.append([Decimal(str(row[key])) if key == "clearance_profit" and row.get(key) is not None else safe_cell(row.get(key)) for key, _ in columns])
    for cell in sheet[1]:
        cell.fill = PatternFill("solid", fgColor="FFC400")
        cell.font = Font(bold=True, color="111111")
        sheet.column_dimensions[cell.column_letter].width = 24
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    if ctx:
        guide = book.create_sheet("Hướng dẫn")
        if kind == "performance" or columns == COLUMNS["performance"]:
            for text in ["Tổng kết tháng • Tháng YYYY-MM • VND • Dữ liệu do Leader xác nhận", "Dùng mã ERP, không ghép theo tên. Một dòng cho mỗi Team/nhân sự/tháng.", "Ô trống là chưa có dữ liệu, số 0 là giá trị thật; chỉ lợi nhuận gộp được âm.", "Mục tiêu không tự tính 5%. Sửa mục tiêu cần lý do; tháng kết thúc chỉ CEO.", "Xác nhận nhập là phát hành. Dán giá trị, không dùng công thức."]:
                guide.append([text])
        else:
            for text in ["MRECRM • Mẫu phiên bản 1 • VND • Ngày YYYY-MM-DD", "Không đổi tên cột hoặc sheet Du lieu. Dán giá trị, không dùng công thức.", "Một mã đơn cần đủ tất cả dòng sản phẩm trong lần cập nhật; bản xem trước nêu rõ phần thay thế.", "Mã bản ghi phải ổn định giữa các lần nhập. Ô tiền COD/phí trống nghĩa là chưa có dữ liệu; số 0 nghĩa là không phát sinh.", *[f"{key}: {', '.join(values)}" for key, values in STATES.items()]]:
                guide.append([text])
        guide.column_dimensions["A"].width = 110
        for row in guide:
            row[0].alignment = Alignment(wrap_text=True)
        refs = book.create_sheet("Danh mục Team")
        refs.append(["Mã Team", "Tên Team"])
        for t in ctx["teams"]:
            refs.append([safe_cell(t["code"]), safe_cell(t["name"])])
        refs = book.create_sheet("Danh mục nhân sự")
        refs.append(["Mã nhân sự", "Họ tên", "Mã Team"])
        codes = {t["uuid"]: t["code"] for t in ctx["teams"]}
        for e in ctx["employees"]:
            refs.append([safe_cell(e["code"]), safe_cell(e["name"]), safe_cell(codes.get(e["team_uuid"], ""))])
    out = BytesIO()
    book.save(out)
    return out.getvalue()
