import { useEffect, useState } from 'react'
import { request } from '../api'
import { Select } from '../ui/kit'

type Person = { uuid: string; name: string; code: string; former?: boolean; pickable?: boolean }
type Codes = { people?: Person[] }
const cache = new Map<string, Promise<Codes>>()
const codesOf = (team: string) => {
  if (!cache.has(team)) cache.set(team, request<Codes>(`/api/v1/crm/google/ads-codes/?team=${encodeURIComponent(team)}`).catch(e => { cache.delete(team); throw e }))
  return cache.get(team)!
}
const peopleOf = (team: string) => codesOf(team).then(r => (r.people ?? []).filter(p => !p.former && p.pickable !== false))
const message = (e: unknown, fallback: string) => e instanceof Error ? e.message : fallback
const CODE = /^[A-Z0-9_]{2,20}$/

/**
 * ADR-0118 (user 28/11/2026: "như sheet là leader sửa luôn tên, sau đó nhận diện luôn, không dài dòng"): the code of a
 * "Nhân sự mới" row has a pencil. The Leader/CEO types the right code (THANHTT -> THANHNN), Enter, and the report
 * reads the typo as the right code at once. User 28/11: no extra line on the row ("rất thừa thãi"); the typos it took
 * are only a hover hint on the code.
 */
export function NewCodeName({ team, code, fixedFrom = [], canEdit }: { team: string; code: string; fixedFrom?: string[]; canEdit: boolean }) {
  const [editing, setEditing] = useState(false), [value, setValue] = useState(code), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function save() {
    const right = value.trim().toUpperCase()
    if (right === code) { setEditing(false); return }
    if (!CODE.test(right)) { setError('Mã chỉ gồm chữ in hoa, số và dấu _ (2–20 ký tự).'); return }
    if (busy) return
    setBusy(true); setError('')
    try {
      await request('/api/v1/crm/google/ads-codes/fixes/', { method: 'POST', body: JSON.stringify({ team, wrong: code, right }) })
      cache.delete(team); window.location.reload()
    } catch (e) { setError(message(e, 'Không sửa được mã.')); setBusy(false) }
  }
  return <>
    {editing
      ? <span className="ncp-edit"><input aria-label={`Sửa mã ${code}`} autoFocus value={value} disabled={busy}
          onChange={e => { setValue(e.target.value.toUpperCase()); setError('') }}
          onKeyDown={e => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') { setEditing(false); setValue(code); setError('') } }}/>
          <button type="button" className="crm-primary" aria-label="Lưu mã" disabled={busy} onClick={() => void save()}>✓</button></span>
      : <span className="ads-person-name" title={fixedFrom.length ? `Gồm cả mã ${fixedFrom.join(', ')}` : undefined}>{code}{canEdit && <button type="button" className="ncp-pen" aria-label={`Sửa mã ${code}`} onClick={() => setEditing(true)}>✎</button>}</span>}
    {error && <small className="ncp-error" role="alert">{error}</small>}
  </>
}

/**
 * User 26/11/2026: a GG or FB campaign code nobody is mapped to yet ("Nhân sự mới · CODE") is mapped to an ERP person
 * right on its row. Same API as Kết nối Google → Mã Ads; the server re-checks the Leader's Team and the code.
 */
export function NewCodePicker({ team, code }: { team: string; code: string }) {
  const [people, setPeople] = useState<Person[] | null>(null), [pick, setPick] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState('')
  useEffect(() => { let live = true; peopleOf(team).then(p => { if (live) setPeople(p) }).catch(e => { if (live) setError(e instanceof Error ? e.message : 'Không tải được nhân sự ERP.') }); return () => { live = false } }, [team])
  async function save() {
    if (!pick || busy) return
    setBusy(true); setError('')
    try {
      await request('/api/v1/crm/google/ads-codes/', { method: 'POST', body: JSON.stringify({ team, code, employee: pick }) })
      setDone(people?.find(p => p.uuid === pick)?.name || 'nhân sự đã chọn')
      window.setTimeout(() => window.location.reload(), 600)
    } catch (e) { setError(e instanceof Error ? e.message : 'Không gắn được mã.') } finally { setBusy(false) }
  }
  if (done) return <span className="ncp-done" role="status">Đã gắn cho {done}</span>
  if (people && !people.length) return <span className="ncp"><Select disabled value="Chưa có hồ sơ ERP" onChange={() => {}} aria-label={`Nhân sự ERP cho mã ${code}`} wrapperClassName="w-full max-w-[190px]" className="h-7 text-xs!"><option>Chưa có hồ sơ ERP</option></Select><small className="ncp-hint">Nhờ HCNS tạo hồ sơ có chức danh Ads trong Team</small></span>
  return <span className="ncp">
    <Select aria-label={`Nhân sự ERP cho mã ${code}`} value={pick} disabled={!people || busy} onChange={e => { setPick(e.target.value); setError('') }} wrapperClassName="w-full max-w-[190px]" className="h-7 text-xs!">
      <option value="">{people ? 'Chọn người…' : 'Đang tải…'}</option>
      {people?.map(p => <option key={p.uuid} value={p.uuid}>{p.name}{p.code ? ` · ${p.code}` : ''}</option>)}
    </Select>
    <button type="button" className="crm-primary" disabled={!pick || busy} onClick={() => void save()}>{busy ? 'Đang gắn…' : 'Gắn'}</button>
    {error && <small className="ncp-error" role="alert">{error}</small>}
  </span>
}
