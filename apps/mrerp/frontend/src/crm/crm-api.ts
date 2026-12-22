import type {ComboPricing,SalesGroup} from './ComboPrice'
import { request } from '../api'
import { crmNavigationContext } from './team-selection'
import { unitInUrl } from './team-units'

export type Kind = 'orders' | 'costs' | 'settlements' | 'performance'
export type CRMContext = {
  company_scope?: boolean
  // ADR-0090: false for accountants and the BackOffice Team; the server refuses the screen too.
  can_open_connections?: boolean
  // ADR-0167: Teams whose campaign name rules Kế toán and the admin edit without any other CRM write.
  camp_rule_teams?: { uuid: string; code: string; name: string }[]
  history_window?: {unrestricted: boolean; min: string | null; max: string | null; current_month: string; timezone: string}
  default_team_uuid?: string | null
  employee_uuid: string; display_name: string; role: 'ceo' | 'leader' | 'accountant' | 'ads' | 'viewer'; team_read_access?: boolean; can_read_contacts?: boolean; team_uuid: string | null
  write_teams?: { uuid: string; code: string; name: string }[]
  teams: { uuid: string; code: string; name: string; market?: string; markets?: string[]; units?: string[] }[]
  // ADR-0092: {team uuid: 'FB'|'GG'} for an Ads Facebook/Google employee of a split Team.
  unit_scope?: Record<string, string>
  employees: { uuid: string; code: string; name: string; team_uuid: string; job_title?: string; market?: string; rank?: string }[]
  report_employees?: { uuid: string; code: string; name: string; team_uuid: string; job_title?: string; rank?: string; erp_code?: string; tab_label?: string }[]
  /** ADR-0122: report tabs a Leader/CEO added by hand (an Ads code, or an ERP person of any job title). */
  report_tabs?: { tab_uuid: string; kind: 'employee'; value: string; team_uuid: string; uuid: string; tab_label: string; name: string; code: string }[]
  performance_employees?: { uuid: string; code: string; name: string; team_uuid: string; job_title?: string; rank?: string }[]
}
export type CRMRecord = {
  order_context?: {placed_at?:string|null;package?:string|null}; pricing?:ComboPricing; can_edit_price?:boolean
  marketing?: {campaign_name: string | null; landing_url: string | null}
  company_import?: {row_number:number;placed_at:string;timezone:string;source_code:string;package:string;landing_url:string;batch_uuid:string}
  uuid: string; code: string; version: number; date: string | null; team_uuid?: string; team_name?: string; employee_name?: string
  source?: string; source_platform?: 'Ladipage' | 'Webcake' | 'Sheet'; customer_name?: string; customer_phone?: string; customer_address?: string
  value?: string | null; processing?: string; delivery?: string; payment?: string; waybill?: string; carrier?: string
  lines?: { code: string; product: string; quantity: string | null; unit_price: string | null }[]
  platform?: string; account?: string; amount?: string; note?: string
  period?: string; collected?: string | null; shipping_fee?: string | null; storage_fee?: string | null; return_fee?: string | null; other_fee?: string | null; received?: string | null
  order_code?: string | null; status?: string; confirmed_at?: string | null; can_confirm?: boolean
  candidates?: { uuid: string; code: string; value: string; team_name: string }[]
  reconciliation?: Record<string, string | number | null>
  history?: { action: string; created_at: string; reason: string; before: Record<string, unknown>; after: Record<string, unknown> }[]
}
export type ImportPreview = {
  uuid: string; kind: Kind; filename: string; version: number; errors: { row: string | number; message: string }[]
  changes: { code: string; action: string; before: Record<string, unknown>; after: Record<string, unknown> }[]
  committed_at?: string | null; result: Record<string, number>; source_available?: boolean
}
export type ImportHistory = { uuid: string; kind: Kind | 'company_orders'; filename: string; created_at: string; committed_at: string | null; error_count: number; source_available: boolean }
export type EmployeeMetrics = { key: string; name: string; employee_code: string; count: number; value: string; delivered_count: number; delivered_value: string; ad_cost: string | null; returned_count: number; cancelled_count: number; delivered_rate: string | null; returned_rate: string | null; cancelled_rate: string | null; cost_per_order: string | null }
export type ReportMetrics = { count?: number | string | null; value?: number | string | null; ad_cost?: number | string | null; ratio_applicable?: boolean }
export type ProductCostDetail = { ads_spend?: string; account_name?: string; source_row?: string; date: string; product: string; employee_uuid: string; employee_code: string; employee_name: string; currency: string; rate: string; ad_cost: string; note: string | null; manual?: boolean; manual_uuid?: string; created_by?: string; version?: number }
export type ProductCosts = { unassigned_ad_cost?: string; unrecognized_codes?: string[]; source_label?: string; observed_at?: string; details: ProductCostDetail[]; rows: { name: string; ad_cost: string | null; days: { date: string; ad_cost: string | null }[] }[]; days: { date: string; ad_cost: string | null; complete: boolean }[]; ad_cost: string | null; complete: boolean }
export type Report = { webcake_sales?: { version: string; employees: string[]; test_price: boolean; partial_scope: boolean }; accounts?: {uuid: string; account_id: string; name: string}[]; selected_account?: string | null; product_costs?: ProductCosts; source?: string; issues?: string[]; coverage?: { complete: boolean; missing: { team_uuid: string; date: string }[]; period_days?: number; metrics?: Record<string, { known: number; expected: number; days: number }> }; metrics: ReportMetrics; groups: Record<string, ({ key: string; date?: string } & ReportMetrics)[]>; definitions: string }
export type PerformanceRow = {
  uuid: string | null; version: number; employee_uuid: string; employee_name: string; employee_code: string
  personal_sales: string | null; clearance_target: string | null; clearance_sales: string | null; clearance_profit: string | null; clearance_cost: string | null
  completion: string | null; rank: number | null; confirmed: boolean; confirmed_at: string | null; confirmed_name: string
  computed: Omit<EmployeeMetrics, 'key' | 'name' | 'employee_code'>
  source?: string; source_filename?: string; source_batch_uuid?: string
  history?: { action: string; created_at: string; reason: string; actor_name: string; before: Record<string, unknown>; after: Record<string, unknown> }[]
}
export type PerformanceReport = { month: string; team_uuid: string; metric: string; results: PerformanceRow[]; computed_totals: Record<string, string | number | null>; unassigned: EmployeeMetrics | null; definitions: string }
const base = '/api/v1/crm/'
export const crm = {
  context: async () => unitInUrl(crmNavigationContext(await request<CRMContext>(`${base}context/`))),
  records: (kind: Kind, query: string) => request<{ count: number; review_count?:number; sales?:Record<string,SalesGroup[]>; groups?:Record<string,Record<string,string|number>[]>; page: number; page_size: number; results: CRMRecord[] }>(`${base}${kind}/?${query}`),
  detail: (kind: Kind, id: string) => request<CRMRecord>(`${base}${kind}/${id}/`),
  reports: (query: string) => request<Report>(`${base}reports/?${query}`),
  performance: (query: string) => request<PerformanceReport>(`${base}performance/?${query}`),
  performanceDetail: (id: string) => request<PerformanceRow>(`${base}performance/${id}/`),
  target: (body: { team_uuid: string; employee_uuid: string; month: string; target: string | null; version: number; reason: string }) => request<PerformanceRow>(`${base}targets/`, { method: 'POST', body: JSON.stringify(body) }),
  history: () => request<{ results: ImportHistory[] }>(`${base}imports/`),
  preview: (kind: Kind, file: File) => { const body = new FormData(); body.append('kind', kind); body.append('file', file); return request<ImportPreview>(`${base}imports/`, { method: 'POST', body }) },
  commit: (p: ImportPreview, reason: string) => request<Pick<ImportPreview, 'result' | 'version' | 'committed_at'>>(`${base}imports/${p.uuid}/commit/`, { method: 'POST', body: JSON.stringify({ version: p.version, reason }) }),
  confirm: (row: CRMRecord, order: string) => request<CRMRecord>(`${base}settlements/${row.uuid}/confirm/`, { method: 'POST', body: JSON.stringify({ version: row.version, order_uuid: order }) }),
}
export function money(v: string | number | null | undefined) {
  if (v == null) return 'Chưa có dữ liệu'
  const raw = String(v)
  if (!/^-?\d+(\.\d+)?$/.test(raw)) return 'Chưa có dữ liệu'
  const [whole, decimals = ''] = raw.replace(/^-/, '').split('.')
  // User 20/11/2026: VND shows whole đồng across the system; ,5 and above round up (display only).
  const rounded = BigInt(whole) + (Number(decimals[0] || '0') >= 5 ? 1n : 0n)
  return `${raw.startsWith('-') && rounded ? '−' : ''}${new Intl.NumberFormat('vi-VN').format(rounded)} ₫`
}
export const dateLabel = (v: string | null) => v ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('vi-VN') : '—'
// Same whole-đồng rounding as money(); rounding once avoids 0,495 → 0,50 → 1.
export const sheetMoney = (v: string | number | null | undefined) => money(v)
export const titles: Record<Kind, string> = { orders: 'Đơn hàng', costs: 'Chi phí quảng cáo', settlements: 'Đối soát COD', performance: 'Tổng kết hiệu suất tháng' }
