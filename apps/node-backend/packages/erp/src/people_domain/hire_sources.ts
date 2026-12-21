import { type Ctx, defineView } from '@mrerp/core'
import { ADD_EMPLOYEE } from './capabilities.js'
import { Employee_EmploymentStatus } from './models.js'

// ADR-0155: where a hire came from. One catalog; the create form and the profile read it from the API
// (hire_source_options), so adding a source is one line here and no frontend change.
export const HIRE_SOURCES = [
  { value: 'facebook', label: 'Facebook' },
  { value: 'gmail', label: 'Gmail' },
  { value: 'zalo', label: 'Zalo' },
  { value: 'topcv', label: 'TopCV' },
  { value: 'vietnamworks', label: 'VietnamWorks' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'careers', label: 'Trang tuyển dụng MRE' },
  { value: 'referral', label: 'Người quen giới thiệu' },
  { value: 'other', label: 'Khác' },
] as const

export const hire_source_label = (value: string): string => HIRE_SOURCES.find(s => s.value === value)?.label ?? ''

/** '' or a catalog key; anything else is an error message. */
export function check_hire_source(value: string): string | null {
  return value === '' || HIRE_SOURCES.some(s => s.value === value) ? null : 'Nguồn tuyển không có trong danh sách.'
}

/** '' or an http(s) link of at most 500 characters. */
export function check_cv_url(value: string): string | null {
  if (value === '') return null
  if (value.length > 500) return 'Link CV tối đa 500 ký tự.'
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:' ? null : 'Link CV phải bắt đầu bằng http:// hoặc https://.'
  } catch { return 'Link CV không hợp lệ.' }
}

/** Statuses HR may pick when adding someone (ADR-0155). Nghỉ việc goes through "Hồ sơ đã nghỉ (lưu trữ)". */
export const CREATE_STATUSES = ['probation', 'official', 'paused'] as const

/** GET people/employees/hire-sources/: the catalog for the "Thêm nhân sự" form (people who may add employees). */
export const HireSourcesView = defineView({
  async get(ctx: Ctx) {
    const { require_capability } = await import('./views.js')
    await require_capability(ctx.user, ADD_EMPLOYEE)
    return { sources: HIRE_SOURCES.map(s => ({ ...s })), statuses: CREATE_STATUSES.map(value => ({ value, label: Employee_EmploymentStatus[value] })) }
  },
})
