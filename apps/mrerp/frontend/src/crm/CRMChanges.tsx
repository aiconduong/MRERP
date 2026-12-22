import { money, dateLabel } from './crm-api'

const fields: Record<string, string> = { code: 'Mã', date: 'Ngày', team_name: 'Team', employee_name: 'Người phụ trách', source: 'Nguồn', customer_name: 'Tên khách', customer_phone: 'Điện thoại', customer_address: 'Địa chỉ', processing: 'Xử lý', delivery: 'Giao hàng', payment: 'Thanh toán nguồn', carrier: 'Kho vận', waybill: 'Vận đơn', cod_due: 'COD phải thu', value: 'Giá trị đơn', platform: 'Nền tảng', account: 'Tài khoản quảng cáo', amount: 'Chi phí', note: 'Ghi chú', period: 'Kỳ chuyển tiền', collected: 'COD báo thu', shipping_fee: 'Phí giao', storage_fee: 'Phí lưu kho', return_fee: 'Phí hoàn', other_fee: 'Khấu trừ khác', received: 'Thực chuyển', confirmed_at: 'Xác nhận lúc', lines: 'Sản phẩm' }
Object.assign(fields, { personal_sales: 'Doanh số cá nhân', clearance_target: 'Doanh số xả tồn tối thiểu', clearance_sales: 'Doanh số xả tồn', clearance_profit: 'Lợi nhuận gộp xả tồn', clearance_cost: 'Giá vốn xả tồn', employee_code: 'Mã nhân sự', confirmed_name: 'Người xác nhận' })
const amounts = new Set(['cod_due', 'value', 'amount', 'collected', 'shipping_fee', 'storage_fee', 'return_fee', 'other_fee', 'received', 'personal_sales', 'clearance_target', 'clearance_sales', 'clearance_profit', 'clearance_cost'])
function display(key: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return 'Chưa có dữ liệu'
  if (amounts.has(key)) return money(String(value))
  if (key === 'date') return dateLabel(String(value))
  if (key === 'confirmed_at') return new Date(String(value)).toLocaleString('vi-VN')
  if (key === 'lines' && Array.isArray(value)) return value.map(x => `${x.code}: ${x.product} · ${x.quantity} × ${money(x.unit_price)}`).join('\n')
  return String(value)
}
export function CRMChanges({ before, after }: { before: Record<string, unknown>; after: Record<string, unknown> }) {
  const keys = Object.keys(fields).filter(k => (k in before || k in after) && JSON.stringify(before[k]) !== JSON.stringify(after[k]))
  if (!keys.length) return <p className="text-[13px] text-ink-3">Thông tin giữ nguyên.</p>
  // Tailwind classes apply in rewritten (kit) screens; inside legacy CRM screens their own CSS still wins.
  const head = 'border-b border-line bg-surface-2 px-3 py-2 text-left text-xs font-medium text-ink-2', cell = 'border-b border-line px-3 py-2 align-top text-[13px] whitespace-pre-line [overflow-wrap:anywhere]'
  return <div className="table-wrap overflow-auto rounded-xl border border-line"><table className="crm-changes w-full border-separate border-spacing-0"><thead><tr><th className={head}>Thông tin</th><th className={head}>Hiện tại</th><th className={head}>Sau cập nhật</th></tr></thead><tbody>{keys.map(key => <tr key={key}><th scope="row" className={`${cell} font-medium text-ink`}>{fields[key]}</th><td className={`${cell} text-ink-3`}>{display(key, before[key])}</td><td className={`${cell} text-ink`}>{display(key, after[key])}</td></tr>)}</tbody></table></div>
}
