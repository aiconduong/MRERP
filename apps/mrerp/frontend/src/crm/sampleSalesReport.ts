import type { CRMContext, EmployeeMetrics, Report } from './crm-api'

// Display-only figures for permitted ERP references; never create CRM records.
const surnames = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Đỗ', 'Vũ', 'Bùi', 'Ngô', 'Đặng', 'Phan', 'Đinh', 'Võ', 'Dương', 'Mai', 'Cao', 'Lý', 'Hồ', 'Đào', 'Trương']
const givenNames = ['Minh Anh', 'Quang Huy', 'Thu Hà']
export function sampleSalesContext(context: CRMContext): CRMContext {
  const teams = context.teams
  const refs = teams.length ? teams : [{ uuid: 'sample-team', code: 'MAU', name: 'Team minh họa' }]
  const employees = context.employees.filter(p => refs.some(t => t.uuid === p.team_uuid))
  const additional = Array.from({ length: Math.max(0, 60 - employees.length) }, (_, i) => ({ uuid: `sample-person-${i + 1}`, code: `MẪU-${String(i + 1).padStart(3, '0')}`, name: `${surnames[i % surnames.length]} ${givenNames[Math.floor(i / surnames.length)]}`, team_uuid: refs[i % refs.length].uuid }))
  return { ...context, teams: refs, employees: [...employees, ...additional] }
}
export function sampleSalesReport(context: CRMContext, filters: Record<string, string>): Report {
  const refs = sampleSalesContext(context)
  const records = refs.employees.flatMap((p, i) => Array.from({ length: 31 }, (_, d) => {
    const count = 2 + (i + d) % 9
    const value = count * (350000 + i % 4 * 50000)
    const ad_cost = value * (15 + 2 * ((i + d) % 7)) / 100
    return { ...p, date: `2026-10-${String(d + 1).padStart(2, '0')}`, count, value, ad_cost }
  }))
    .filter(r => (!filters.from || r.date >= filters.from) && (!filters.to || r.date <= filters.to) && (!filters.team || r.team_uuid === filters.team) && (!filters.employee || r.uuid === filters.employee) && (!filters.source || 'google sheet'.includes(filters.source.toLocaleLowerCase('vi'))) && (!filters.status || filters.status === 'Giao thành công'))
  const sum = (rows: typeof records) => ({ count: rows.reduce((n, r) => n + r.count, 0), value: String(rows.reduce((n, r) => n + r.value, 0)), ad_cost: String(rows.reduce((n, r) => n + r.ad_cost, 0)) })
  const people: EmployeeMetrics[] = refs.employees.filter(p => records.some(r => r.uuid === p.uuid)).map(p => {
    const totals = sum(records.filter(r => r.uuid === p.uuid))
    return { key: p.uuid, name: p.name, employee_code: p.code, ...totals, delivered_count: totals.count, delivered_value: totals.value, returned_count: 0, cancelled_count: 0, delivered_rate: '100', returned_rate: '0', cancelled_rate: '0', cost_per_order: totals.count ? String(Number(totals.ad_cost) / totals.count) : null }
  })
  return { metrics: sum(records), groups: { employee_date: records.map(r => ({ key: r.uuid, date: r.date, count: r.count, value: String(r.value), ad_cost: String(r.ad_cost) })), employee_uuid: people, team_uuid: refs.teams.filter(t => records.some(r => r.team_uuid === t.uuid)).map(t => ({ key: t.uuid, ...sum(records.filter(r => r.team_uuid === t.uuid)) })), date: [...new Set(records.map(r => r.date))].sort().map(date => ({ key: date, ...sum(records.filter(r => r.date === date)) })) }, definitions: 'Dữ liệu minh họa để xem giao diện, không phải kết quả kinh doanh.' }
}
