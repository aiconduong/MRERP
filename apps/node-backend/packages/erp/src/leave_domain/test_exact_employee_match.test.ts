// Port of leave_domain/test_exact_employee_match.py (ExactEmployeeMatchTests).
import { describe, expect, it } from 'vitest'
import { exact_employee_matches } from './actual_attendance.js'

describe('ExactEmployeeMatchTests', () => {
  const p = { pk: 'person', employee_code: 'MRE067', display_name: 'Mai Thị Linh Chi' }

  it('test_exact_code_and_accented_name_with_spacing_and_case', () => {
    const rows = [{ code: 'mre 067', name: '  MAI  THỊ LINH CHI ' }]
    expect(exact_employee_matches(rows, [p], {})).toEqual({ 'mre 067': 'person' })
  })

  it('test_mismatch_numeric_code_and_duplicate_sources_remain_unmatched', () => {
    for (const rows of [
      [{ code: 'MRE067', name: 'Mai Thi Linh Chi' }],
      [{ code: '067', name: p.display_name }],
      [{ code: 'MRE067', name: p.display_name }, { code: 'mre 067', name: p.display_name }],
    ]) expect(exact_employee_matches(rows, [p], {})).toEqual({})
  })

  it('test_preserve_hr_links_and_do_not_reuse_person', () => {
    const rows = [{ code: 'MRE067', name: p.display_name }]
    expect(exact_employee_matches(rows, [p], { other: 'person' })).toEqual({ other: 'person' })
    expect(exact_employee_matches(rows, [p], { MRE067: 'manual' })).toEqual({ MRE067: 'manual' })
    expect(exact_employee_matches(rows, [p, p], {})).toEqual({})
  })
})
