import { useEffect, useRef, useState } from 'react'
import { request } from '../api'
import './sales-fx.css'

type Rate = { rate: string; version: number }
export function SalesFxInput({ team, month, editable, onSaved }: { team: string; month: string; editable: boolean; onSaved: () => void }) {
  const [saved, setSaved] = useState<Rate | null>(null), [value, setValue] = useState('')
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const saving = useRef(false)
  useEffect(() => {
    let active = true
    request<Rate>(`/api/v1/crm/reports/sales-fx/?team=${team}&month=${month}`).then(r => {
      if (active) { setSaved(r); setValue(String(Number(r.rate))) }
    }).catch(() => { if (active) setError('Không tải được tỷ giá.') })
    return () => { active = false }
  }, [team, month])
  async function save() {
    if (!editable || !saved || saving.current || Number(value) === Number(saved.rate)) return
    if (!value.trim() || !Number.isFinite(Number(value)) || Number(value) <= 0) { setError('Tỷ giá phải lớn hơn 0.'); return }
    saving.current = true; setBusy(true); setError('')
    try {
      const r = await request<Rate>('/api/v1/crm/reports/sales-fx/', { method: 'PUT', body: JSON.stringify({ team, month, rate: value, version: saved.version }) })
      setSaved(r); setValue(String(Number(r.rate))); onSaved()
    } catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được tỷ giá.') }
    finally { saving.current = false; setBusy(false) }
  }
  return <div className="sales-fx"><label>PHP → VND<input aria-label="Tỷ giá PHP sang VND" type="number" min="0.0001" step="0.0001" value={value} readOnly={!editable} disabled={busy || !saved} aria-busy={busy} aria-invalid={!!error} onChange={e => { setValue(e.target.value); setError('') }} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void save() } if (e.key === 'Escape' && saved) { setValue(String(Number(saved.rate))); setError('') } }}/></label>{error && <span role="alert">{error}</span>}</div>
}
