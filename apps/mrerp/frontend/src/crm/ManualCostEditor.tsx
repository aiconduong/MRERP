import { useState } from 'react'
import { request } from '../api'
import { Select } from '../ui/kit'
import { OrderOverlay } from './OrderOverlay'
import type { ProductCostDetail } from './crm-api'

// ADR-0112: a typed ad cost on the Quảng cáo table, counted in CPQC.
export type ManualOptions = { can_add: boolean; level: 'manage' | 'own' | null; notes: string[]; currencies: string[]; people: { uuid: string; code: string; name: string }[] }
const URL = '/api/v1/crm/ads/manual-costs/'
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10)

export function canChangeManual(options: ManualOptions | null, row: ProductCostDetail, me: string) {
  return Boolean(row.manual && options?.level && (options.level === 'manage' || row.created_by === me))
}

export function ManualCostEditor({ team, options, products, row, startDelete = false, onClose, onSaved }: { team: string; options: ManualOptions; products: string[]; row?: ProductCostDetail; startDelete?: boolean; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    date: row?.date ?? today(), product: row?.product ?? '', employee_uuid: row?.employee_uuid ?? (options.people.length === 1 ? options.people[0].uuid : ''),
    amount: row ? String(Number(row.ads_spend ?? row.ad_cost)) : '', currency: row?.currency || 'VND', account_label: row?.account_name ?? '', note: row?.note || 'AGENCY',
  })
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [confirm, setConfirm] = useState(startDelete)
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }))
  const money = (v: string) => new Intl.NumberFormat('vi-VN').format(Math.round(Number(v)))
  async function save() {
    setBusy(true); setError('')
    try {
      const body = JSON.stringify({ ...form, amount: form.currency === 'VND' ? form.amount.replace(/[.,\s]/g, '') : form.amount.replace(/\s/g, '').replace(',', '.'), team, ...(row ? { version: row.version } : {}) })
      await request(row ? `${URL}${row.manual_uuid}/` : URL, { method: row ? 'PATCH' : 'POST', body })
      onSaved()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  async function remove() {
    setBusy(true); setError('')
    try { await request(`${URL}${row!.manual_uuid}/`, { method: 'DELETE', body: JSON.stringify({ version: row!.version }) }); onSaved() }
    catch (e) { setError((e as Error).message); setConfirm(false) } finally { setBusy(false) }
  }
  if (confirm && row) return <OrderOverlay title="Xóa dòng chi phí?" onClose={() => { if (!busy) { if (startDelete) onClose(); else setConfirm(false) } }}>
    <div className="mc-form"><p>{row.date.slice(8)}/{row.date.slice(5, 7)} · {row.product} · {row.employee_code || row.employee_name} · {money(row.ad_cost)} đ</p>
      <p>CPQC của {row.employee_code || row.employee_name} ngày {row.date.slice(8)}/{row.date.slice(5, 7)} giảm {money(row.ad_cost)} đ.</p>
      {error && <p className="crm-error" role="alert">{error}</p>}
      <div className="mc-actions"><button type="button" disabled={busy} onClick={() => startDelete ? onClose() : setConfirm(false)}>Hủy</button><button type="button" className="mc-danger" disabled={busy} onClick={() => void remove()}>{busy ? 'Đang xóa…' : 'Xóa dòng'}</button></div></div>
  </OrderOverlay>
  return <OrderOverlay title={row ? 'Sửa dòng chi phí' : 'Thêm dòng chi phí'} onClose={() => { if (!busy) onClose() }}>
    <form className="mc-form" onSubmit={e => { e.preventDefault(); void save() }}>
      <label>Ngày<input type="date" required max={today()} value={form.date} onChange={set('date')}/></label>
      <label>Sản phẩm<input required maxLength={200} list="mc-products" value={form.product} onChange={set('product')} placeholder="Chọn hoặc gõ tên"/></label>
      <datalist id="mc-products">{products.map(p => <option key={p} value={p}/>)}</datalist>
      <label>Nhân sự<Select wrapperClassName="w-full" required value={form.employee_uuid} onChange={set('employee_uuid')} disabled={options.level === 'own'}><option value="" disabled>Chọn nhân sự</option>{options.people.map(p => <option key={p.uuid} value={p.uuid}>{p.code} · {p.name}</option>)}</Select></label>
      <div className="mc-row2"><label>Số tiền<input required inputMode="decimal" value={form.amount} onChange={set('amount')} placeholder="0"/></label>
        <label>Tiền tệ<Select wrapperClassName="w-full" value={form.currency} onChange={set('currency')}>{options.currencies.map(c => <option key={c}>{c}</option>)}</Select></label></div>
      <label>Tài khoản chạy<input maxLength={120} value={form.account_label} onChange={set('account_label')} placeholder="Không bắt buộc"/></label>
      <label>Ghi chú<Select wrapperClassName="w-full" value={form.note} onChange={set('note')}>{options.notes.map(n => <option key={n}>{n}</option>)}</Select></label>
      {error && <p className="crm-error" role="alert">{error}</p>}
      <div className="mc-actions">{row && <button type="button" className="mc-danger mc-left" disabled={busy} onClick={() => setConfirm(true)}>Xóa dòng</button>}<button type="button" disabled={busy} onClick={onClose}>Hủy</button><button className="crm-primary" disabled={busy}>{busy ? 'Đang lưu…' : row ? 'Lưu thay đổi' : 'Lưu dòng'}</button></div>
    </form>
  </OrderOverlay>
}
