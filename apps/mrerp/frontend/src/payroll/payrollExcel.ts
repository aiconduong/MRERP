import { type XCell, xlsx } from '../leave/xlsx'
import { type PayrollRow, fmtDate, paySchedule } from './api'

const HEADERS = [
  'STT', 'Mã NV', 'Họ và tên', 'Vị trí', 'Team', 'Khối', 'Thị trường',
  'Ngày bắt đầu', 'Ngày chính thức', 'Công chuẩn', 'Tổng công', 'Công chính thức', 'Công thử việc',
  'Ngày học việc', 'Số lần muộn', 'Lương cứng', 'Lương theo công', 'Lương thử việc',
  'Lương 3 ngày đầu', 'Phụ cấp trách nhiệm', 'Phụ cấp khác', 'KPI/Win', 'KPI Ads',
  'Cộng khác', 'Thưởng lễ', 'Thưởng tuần/tháng', 'Thưởng quý', 'BHXH',
  'Phạt đi muộn', 'Trừ khác', 'Thực nhận', 'Đã trả', 'Còn lại', 'Hình thức', 'Lịch trả',
  'Ghi chú', 'TK CTY', 'Tiền mặt', 'CK',
]

const WIDTHS = [
  6, 11, 22, 16, 15, 12, 13,
  13, 14, 11, 11, 13, 13,
  12, 12, 14, 15, 14,
  14, 16, 14, 13, 13,
  13, 13, 16, 13, 13,
  13, 13, 15, 14, 15, 14, 24,
  24, 14, 14, 15,
]

const SUM_COLS = [
  'days_official', 'days_probation', 'days_t3', 'late_count',
  'base_salary', 'byDays', 'trial', 'first3', 'responsibility_allowance', 'other_allowance',
  'kpi_win', 'kpi_ads', 'add_other', 'bonus_holiday', 'bonus_week_month', 'bonus_quarter',
  'bhxh', 'late_fine', 'minus_other', 'net', 'paid', 'due',
] as const

export function exportPayrollExcel(month: string, rows: PayrollRow[]) {
  const [yyyy, mm] = month.split('-')
  const titleRow: XCell[] = [{ v: `BẢNG LƯƠNG THÁNG ${mm}/${yyyy}`, s: 3 }]
  const headerRow: XCell[] = HEADERS.map((h) => ({ v: h, s: 1 }))

  const dataRows: XCell[][] = rows.map((r, i) => [
    { v: i + 1, s: 2 },
    { v: r.code, s: 2 },
    r.name,
    r.title,
    r.department,
    r.block,
    r.market,
    { v: fmtDate(r.joined_on), s: 2 },
    { v: fmtDate(r.official_on), s: 2 },
    { v: r.standard, s: 2 },
    r.days_official + r.days_probation,
    r.days_official,
    r.days_probation,
    r.days_t3,
    r.late_count,
    r.base_salary,
    r.byDays,
    r.trial,
    r.first3,
    r.responsibility_allowance,
    r.other_allowance,
    r.kpi_win,
    r.kpi_ads,
    r.add_other,
    r.bonus_holiday,
    r.bonus_week_month,
    r.bonus_quarter,
    r.bhxh,
    r.late_fine,
    r.minus_other,
    r.net,
    r.paid,
    r.due,
    r.payment_method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản',
    paySchedule(month, r.bhxh_enabled),
    r.note,
    r.company_transfer,
    r.cash,
    r.bank,
  ])

  const sum = (k: (typeof SUM_COLS)[number] | 'company_transfer' | 'cash' | 'bank') =>
    rows.reduce((acc, r) => acc + Number(r[k] ?? 0), 0)

  const totalRow: XCell[] = [
    '', '', { v: 'Tổng', s: 6 }, '', '', '', '', '', '', '',
    { v: sum('days_official') + sum('days_probation'), s: 6 },
    ...SUM_COLS.map((k) => ({ v: sum(k), s: 6 as const })),
    '', '', '',
    { v: sum('company_transfer'), s: 6 },
    { v: sum('cash'), s: 6 },
    { v: sum('bank'), s: 6 },
  ]

  const blob = xlsx({
    name: `Luong ${mm}-${yyyy}`,
    rows: [titleRow, headerRow, ...dataRows, totalRow],
    widths: WIDTHS,
    freeze: { row: 2, col: 3 },
    heights: { 0: 24, 1: 28 },
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `bang-luong-${mm}-${yyyy}.xlsx`
  a.click()
  URL.revokeObjectURL(url)
}
