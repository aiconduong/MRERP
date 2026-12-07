// Not in the Python suite as its own file (covered through report views there): the 90% projection rules.
import { describe, expect, it } from 'vitest'
import { ninety, project, project_products, POLICY } from './mkt_sales_display.js'

describe('mkt_sales_display', () => {
  it('scales displayed sales once, keeps Decimal exponents and drops history fields', () => {
    const report = { metrics: { value: '100', count: 2, history_value: '1' }, groups: { employee_uuid: [{ value: '10.00' }, { value: null }] } }
    const out = project(report, {})
    expect(out.metrics).toEqual({ value: '90.0', count: 2 })
    expect(out.groups.employee_uuid).toEqual([{ value: '9.000' }, { value: null }])
    expect(out.sales_display).toEqual({ policy: POLICY, factor: '0.9' })
    expect(report.metrics.value).toBe('100') // source untouched
    expect(project(out, {})).toEqual(out) // already projected: returned as is
    expect(() => project({ ...out, sales_display: { policy: 'other', factor: '0.9' } }, {})).toThrow('MKT projection requires an unprojected report')
  })

  it('projects product reports and single totals', () => {
    const r = project_products({ metrics: { value: '1000' }, historical_sources: [{ value: '5' }] })
    expect(r.metrics.value).toBe('900.0')
    expect(r.historical_sources[0].value).toBe('4.5')
    expect(r.team_metrics).toBeUndefined()
    expect(ninety(null)).toBeNull()
    expect(ninety('123.45')).toBe('111.105')
  })
})
