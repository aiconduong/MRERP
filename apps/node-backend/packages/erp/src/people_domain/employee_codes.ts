// Port of people_domain/employee_codes.py: HR assigns codes; usernames follow the assigned code, without renumbering.
import { validationError } from '@mrerp/core'

/** Python str.strip(): Unicode whitespace plus the ASCII separators \x1c-\x1f. */
export const py_strip = (s: string) => s.replace(/^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/gu, '')

/** str(value) for the values a DRF serializer or CSV can hand over. */
export const py_str = (value: unknown): string =>
  value === null || value === undefined ? 'None' : value === true ? 'True' : value === false ? 'False' : String(value)

export function normalize_employee_code(value: unknown): string {
  const code = py_strip(py_str(value)).toUpperCase()
  // re.fullmatch(r"MRE[0-9]+") with an ASCII class; int(code[3:]) must be positive.
  if (code.length > 64 || !/^MRE[0-9]+$/.test(code) || !/[1-9]/.test(code.slice(3))) {
    throw validationError({ employee_code: 'Mã nhân sự phải là MRE + số dương, ví dụ MRE001.' })
  }
  return code
}

export function account_username(employee_code: unknown, supplied = ''): string {
  const code = normalize_employee_code(employee_code)
  if (supplied && py_strip(supplied).toUpperCase() !== code) {
    throw validationError({ username: 'Tên đăng nhập phải trùng mã nhân sự.' })
  }
  return code
}
