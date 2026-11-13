"""HR assigns codes; usernames follow the assigned code, without renumbering."""
import re

from rest_framework.exceptions import ValidationError


def normalize_employee_code(value):
    code = str(value).strip().upper()
    if len(code) > 64 or not re.fullmatch(r"MRE[0-9]+", code) or not int(code[3:]):
        raise ValidationError({"employee_code": "Mã nhân sự phải là MRE + số dương, ví dụ MRE001."})
    return code


def account_username(employee_code, supplied=""):
    code = normalize_employee_code(employee_code)
    if supplied and supplied.strip().upper() != code:
        raise ValidationError({"username": "Tên đăng nhập phải trùng mã nhân sự."})
    return code
