import { useEffect, useState } from 'react'
import { request } from '../api'
import { OrderOverlay } from './OrderOverlay'
import { Button } from '../ui/kit'
import { alert, cx, field } from '../ui/tw'

type Fx = { rate: string; usd_rate?: string; usd_default?: boolean; version: number; can_edit: boolean; rates?: Record<string, string>; currencies?: string[] }
type Target = { target: string | null; ads_percent: string | null; version: number; can_edit: boolean }

// 7000000000 → "7 TỶ", 7500000000 → "7,5 TỶ", 800000000 → "800 TRIỆU".
export function targetText(value: string | null) {
  if (value == null) return '—'
  const n = Number(value), fmt = (v: number) => v.toLocaleString('vi-VN', { maximumFractionDigits: 3 })
  return n >= 1e9 ? `${fmt(n / 1e9)} TỶ` : n >= 1e6 ? `${fmt(n / 1e6)} TRIỆU` : fmt(n)
}
const percent = (v: string | null) => v == null ? '—' : `${Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`
const errorText = (e: unknown, fallback: string) => e instanceof Error && e.message ? e.message : fallback

// ADR-0108: one rate box per currency the Team really uses (its ad accounts and orders), not a fixed PHP box.
// PHP stays for a Team that sells in PHP or has no currency yet (EDU unchanged); USD for the GG unit or USD accounts.
export function fxCurrencies(fx: Fx | null, gg: boolean) {
  const used = fx?.currencies ?? []
  const list = used.length ? used.filter(c => c !== 'VND') : ['PHP']
  if (gg && !list.includes('USD')) list.push('USD')
  if (gg && !list.includes('PHP')) list.unshift('PHP')
  return ['PHP', ...list.filter(c => c !== 'PHP')].filter(c => list.includes(c))
}
const fxValue = (fx: Fx | null, c: string) => c === 'PHP' ? fx?.rate : c === 'USD' ? fx?.usd_rate : fx?.rates?.[c]

/** Month notice beside the MKT ledger: target, ADS % and the month's rate box of each currency the Team uses. */
export function ReportMonthSide({ team, unit = '', month, onFxSaved }: { team: string; unit?: string; month: string; onFxSaved: () => void }) {
  const [fx, setFx] = useState<Fx | null>(null), [target, setTarget] = useState<Target | null>(null)
  const [editing, setEditing] = useState('')  // '' | 'target' | a currency code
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
  function open(kind: string) {
    setError('')
    const value = kind === 'target' ? undefined : fxValue(fx, kind)
    setForm({ target: target?.target ? String(Number(target.target) / 1e9) : '', ads: target?.ads_percent ?? '', rate: value ? String(Number(value)) : '' })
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
        const big = editing === 'USD' || Number(form.rate.replace(/\./g, '').replace(',', '.')) >= 1000
        const rate = big ? form.rate.replace(/\./g, '').replace(',', '.') : form.rate.replace(',', '.')
        if (!rate.trim() || !Number.isFinite(Number(rate)) || Number(rate) <= 0) throw new Error('Tỷ giá phải lớn hơn 0.')
        if (editing === 'USD' && (Number(rate) < 1000 || Number(rate) > 100000)) throw new Error('Nhập tỷ giá USD từ 1.000 đến 100.000, ví dụ 26638.')
        const value = editing === 'PHP' ? { rate } : editing === 'USD' ? { usd_rate: rate } : { rates: { [editing]: rate } }
        setFx(await request<Fx>('/api/v1/crm/reports/sales-fx/', { method: 'PUT', body: JSON.stringify({ team, month, ...value, version: fx?.version ?? 0, ...(unit ? { unit } : {}) }) }))
        onFxSaved()
      }
      setEditing('')
    } catch (e) { setError(errorText(e, 'Không lưu được.')) }
    finally { setBusy(false) }
  }
  const pencil = (kind: string, label: string) => <button type="button" className="month-side-edit absolute top-0.5 right-0.5 cursor-pointer rounded px-[3px] py-px text-[11px] leading-none text-current opacity-70 hover:bg-current/15 hover:opacity-100" aria-label={label} onClick={() => open(kind)}>✎</button>
  const gg = unit === 'GG'
  const boxes = fxCurrencies(fx, gg)
  return <div className={cx(`month-side${boxes.length > 1 ? ' month-side-four' : ''}`, 'box-border grid h-[calc(4*var(--ads-row)-6px)] py-[3px]', boxes.length > 1 ? 'gap-0.5 [&_b]:text-[13px]' : 'gap-[3px] [&_b]:text-[15px]')} style={{ gridTemplateRows: `repeat(${2 + boxes.length},1fr)` }}>
    <div className={cx("month-side-block month-side-target", "relative flex min-h-0 flex-col items-center justify-center overflow-hidden rounded-md px-3 text-center leading-[1.1] tabular-nums [&_small]:m-0 [&_small]:text-[9px] [&_small]:font-semibold [&_small]:tracking-[.3px] [&_b]:font-bold [&_b]:tracking-[-.01em] [&_b]:whitespace-nowrap", "bg-primary text-white")}><small>TARGET</small><b>{targetText(target?.target ?? null)}</b>{target?.can_edit && pencil('target', 'Sửa target và %ADS')}</div>
    <div className={cx("month-side-block month-side-ads", "relative flex min-h-0 flex-col items-center justify-center overflow-hidden rounded-md px-3 text-center leading-[1.1] tabular-nums [&_small]:m-0 [&_small]:text-[9px] [&_small]:font-semibold [&_small]:tracking-[.3px] [&_b]:font-bold [&_b]:tracking-[-.01em] [&_b]:whitespace-nowrap", "bg-primary-transparent text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-primary)_25%,transparent)]")}><small>ADS</small><b>{percent(target?.ads_percent ?? null)}</b>{target?.can_edit && pencil('target', 'Sửa target và %ADS')}</div>
    {boxes.map(c => { const v = fxValue(fx, c); return <div key={c} className={cx(`month-side-block ${c === 'USD' ? 'month-side-usd' : 'month-side-fx'}`, 'relative flex min-h-0 flex-col items-center justify-center overflow-hidden rounded-md px-3 text-center leading-[1.1] tabular-nums [&_small]:m-0 [&_small]:text-[9px] [&_small]:font-semibold [&_small]:tracking-[.3px] [&_b]:font-bold [&_b]:tracking-[-.01em] [&_b]:whitespace-nowrap', c === 'USD' ? 'bg-info-transparent text-info shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-info)_35%,transparent)]' : 'bg-warning-transparent text-warning shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-warning)_35%,transparent)]')}
      title={c === 'USD' && fx?.usd_default ? 'Mặc định, chưa ai đặt' : v ? `Đổi ${c} sang VND` : `Chưa có tỷ giá ${c}: số bằng ${c} chưa được tính`}>
      <small>{c === 'PHP' ? 'PhP' : c}/VND</small><b>{v ? Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 4 }) : '—'}</b>{fx?.can_edit && pencil(c, c === 'PHP' ? 'Sửa tỷ giá' : `Sửa tỷ giá ${c}`)}</div> })}
    {editing && <OrderOverlay kit small title={editing === 'target' ? `Target tháng ${month.slice(5)}/${month.slice(0, 4)}` : editing === 'PHP' ? `Tỷ giá tháng ${month.slice(5)}/${month.slice(0, 4)}` : `Tỷ giá ${editing} tháng ${month.slice(5)}/${month.slice(0, 4)}${unit ? ` · khối ${unit}` : ''}`} onClose={() => setEditing('')}>
      <form className="month-side-form grid min-w-0 gap-4 p-6 text-left whitespace-normal max-sm:p-4" onSubmit={e => { e.preventDefault(); void save() }}>
        {editing === 'target' ? <>
          <label className={field.label}>Target (tỷ đồng)<input className={cx(field.input, 'tabular-nums')} inputMode="decimal" value={form.target} onChange={e => setForm({ ...form, target: e.target.value })} autoFocus required/></label>
          <label className={field.label}>%ADS<input className={cx(field.input, 'tabular-nums')} inputMode="decimal" value={form.ads} onChange={e => setForm({ ...form, ads: e.target.value })} required/></label>
          
        </> : <>
          <label className={field.label}>{editing} → VND<input className={cx(field.input, 'tabular-nums')} inputMode="decimal" value={form.rate} onChange={e => setForm({ ...form, rate: e.target.value })} autoFocus required/></label>
          <p className="rounded-ctl border border-line bg-surface-2 px-3 py-2.5 text-xs leading-relaxed text-ink-2">Áp dụng cho toàn bộ tháng {month.slice(5)}/{month.slice(0, 4)}, kể cả các ngày đã qua: doanh số và chi phí quảng cáo tính bằng {editing}. Các tháng khác không đổi.
            {editing === 'USD' ? ' Tài khoản tính bằng VND không nhân.' : ''}
            {gg && editing === 'PHP' ? ' Chỉ khối GG, chỉ đổi doanh số; chi phí Google dùng ô USD/VND.' : unit ? ` Chỉ khối ${unit}.` : ''}</p>
        </>}
        {error && <p role="alert" className={alert.error}>{error}</p>}
        <div className="month-side-actions flex justify-end gap-2 border-t border-line pt-4"><Button variant="ghost" onClick={() => setEditing('')} disabled={busy}>Hủy</Button><Button type="submit" variant="primary" busy={busy}>{busy ? 'Đang lưu…' : 'Áp dụng'}</Button></div>
      </form>
    </OrderOverlay>}
  </div>
}
