import { useEffect, useState } from 'react'
import { request } from '../api'
import { OrderOverlay } from './OrderOverlay'
import './report-month-side.css'

type Fx = { rate: string; version: number; can_edit: boolean }
type Target = { target: string | null; ads_percent: string | null; version: number; can_edit: boolean }

// 7000000000 → "7 TỶ", 7500000000 → "7,5 TỶ", 800000000 → "800 TRIỆU".
export function targetText(value: string | null) {
  if (value == null) return '—'
  const n = Number(value), fmt = (v: number) => v.toLocaleString('vi-VN', { maximumFractionDigits: 3 })
  return n >= 1e9 ? `${fmt(n / 1e9)} TỶ` : n >= 1e6 ? `${fmt(n / 1e6)} TRIỆU` : fmt(n)
}
const percent = (v: string | null) => v == null ? '—' : `${Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`
const errorText = (e: unknown, fallback: string) => e instanceof Error && e.message ? e.message : fallback

/** Display-only month notice beside the MKT ledger: target, ADS % and the PHP → VND rate. */
export function ReportMonthSide({ team, unit = '', month, onFxSaved }: { team: string; unit?: string; month: string; onFxSaved: () => void }) {
  const [fx, setFx] = useState<Fx | null>(null), [target, setTarget] = useState<Target | null>(null)
  const [editing, setEditing] = useState<'' | 'target' | 'fx'>('')
  const [form, setForm] = useState({ target: '', ads: '', rate: '' })
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    const q = `team=${encodeURIComponent(team)}&month=${encodeURIComponent(month)}`
    // User 20/11/2026: a split Team's FB and GG units each have their own PhP/VND box.
    request<Fx>(`/api/v1/crm/reports/sales-fx/?${q}${unit ? `&unit=${unit}` : ''}`).then(r => { if (active) setFx(r) }).catch(() => undefined)
    request<Target>(`/api/v1/crm/reports/sales-target/?${q}`).then(r => { if (active) setTarget(r) }).catch(() => undefined)
    return () => { active = false }
  }, [team, unit, month])
  function open(kind: 'target' | 'fx') {
    setError('')
    setForm({ target: target?.target ? String(Number(target.target) / 1e9) : '', ads: target?.ads_percent ?? '', rate: fx ? String(Number(fx.rate)) : '' })
    setEditing(kind)
  }
  async function save() {
    setBusy(true); setError('')
    try {
      if (editing === 'target') {
        const vnd = Math.round(Number(form.target.replace(',', '.')) * 1e9), ads = form.ads.replace(',', '.')
        if (!form.target.trim() || !Number.isFinite(vnd) || vnd < 0) throw new Error('Nhập target bằng số tỷ đồng, ví dụ 7.')
        if (!ads.trim() || !Number.isFinite(Number(ads)) || Number(ads) < 0) throw new Error('Nhập %ADS, ví dụ 29.')
        setTarget(await request<Target>('/api/v1/crm/reports/sales-target/', { method: 'PUT', body: JSON.stringify({ team, month, target: String(vnd), ads_percent: ads, version: target?.version ?? 0 }) }))
      } else {
        const rate = form.rate.replace(',', '.')
        if (!rate.trim() || !Number.isFinite(Number(rate)) || Number(rate) <= 0) throw new Error('Tỷ giá phải lớn hơn 0.')
        setFx(await request<Fx>('/api/v1/crm/reports/sales-fx/', { method: 'PUT', body: JSON.stringify({ team, month, rate, version: fx?.version ?? 0, ...(unit ? { unit } : {}) }) }))
        onFxSaved()
      }
      setEditing('')
    } catch (e) { setError(errorText(e, 'Không lưu được.')) }
    finally { setBusy(false) }
  }
  const pencil = (kind: 'target' | 'fx', label: string) => <button type="button" className="month-side-edit" aria-label={label} onClick={() => open(kind)}>✎</button>
  return <div className="month-side">
    <div className="month-side-block month-side-target"><small>TARGET</small><b>{targetText(target?.target ?? null)}</b>{target?.can_edit && pencil('target', 'Sửa target và %ADS')}</div>
    <div className="month-side-block month-side-ads"><small>ADS</small><b>{percent(target?.ads_percent ?? null)}</b>{target?.can_edit && pencil('target', 'Sửa target và %ADS')}</div>
    <div className="month-side-block month-side-fx"><small>PhP/VND</small><b>{fx ? Number(fx.rate).toLocaleString('vi-VN', { maximumFractionDigits: 4 }) : '—'}</b>{fx?.can_edit && pencil('fx', 'Sửa tỷ giá')}</div>
    {editing && <OrderOverlay title={editing === 'fx' ? `Tỷ giá tháng ${month.slice(5)}/${month.slice(0, 4)}` : `Target tháng ${month.slice(5)}/${month.slice(0, 4)}`} onClose={() => setEditing('')}>
      <form className="month-side-form" onSubmit={e => { e.preventDefault(); void save() }}>
        {editing === 'target' ? <>
          <label>Target (tỷ đồng)<input inputMode="decimal" value={form.target} onChange={e => setForm({ ...form, target: e.target.value })} autoFocus required/></label>
          <label>%ADS<input inputMode="decimal" value={form.ads} onChange={e => setForm({ ...form, ads: e.target.value })} required/></label>
          <p>Chỉ là dòng thông báo, không ảnh hưởng số liệu báo cáo.</p>
        </> : <>
          <label>PHP → VND<input inputMode="decimal" value={form.rate} onChange={e => setForm({ ...form, rate: e.target.value })} autoFocus required/></label>
          <p>Áp dụng cho toàn bộ tháng {month.slice(5)}/{month.slice(0, 4)}, kể cả các ngày đã qua. Các tháng khác không đổi.{unit === 'GG' ? ' Chỉ khối GG: doanh số và chi phí Google nhân theo tỷ giá này.' : unit ? ` Chỉ khối ${unit}.` : ''}</p>
        </>}
        {error && <p role="alert" className="crm-error">{error}</p>}
        <div className="month-side-actions"><button type="button" onClick={() => setEditing('')} disabled={busy}>Hủy</button><button className="crm-primary" disabled={busy}>{busy ? 'Đang lưu…' : 'Áp dụng'}</button></div>
      </form>
    </OrderOverlay>}
  </div>
}
