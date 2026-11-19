import { useEffect, useMemo, useRef, useState } from 'react'
import { request } from '../api'
import type { Session } from '../types'
import { AppIcon } from './AppIcon'
import './view-as.css'

type Option = { uuid: string; code: string; name: string; team: string | null }

/** ADR-0095: Admin-only "Xem như". Read-only; the server refuses every write while viewing. */
export function ViewAsControl({ session }: { session: Session }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [options, setOptions] = useState<Option[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    ref.current?.showModal()
    request<Option[]>('/api/v1/auth/view-as/options/').then(setOptions).catch(reason => setError(reason instanceof Error ? reason.message : 'Không tải được danh sách.'))
  }, [open])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (q ? options.filter(o => `${o.code} ${o.name} ${o.team ?? ''}`.toLowerCase().includes(q)) : options).slice(0, 60)
  }, [options, query])
  if (!session.can_view_as || session.view_as) return null
  async function choose(uuid: string) {
    try {
      await request('/api/v1/auth/view-as/', { method: 'POST', body: JSON.stringify({ employee_uuid: uuid }) })
      window.location.assign('/')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không chuyển được.') }
  }
  return <>
    <button className="view-as-open" onClick={() => setOpen(true)} aria-label="Xem như người khác"><AppIcon name="people" size={16}/><span>Xem như</span></button>
    {open && <dialog ref={ref} className="view-as-dialog" aria-labelledby="view-as-title" onCancel={e => { e.preventDefault(); setOpen(false) }} onClose={() => setOpen(false)}>
      <header><h3 id="view-as-title">Xem như người khác</h3><button className="secondary-button" onClick={() => setOpen(false)}>Đóng</button></header>
      <p>Bạn sẽ thấy ERP đúng như người được chọn. Chỉ xem: mọi thao tác ghi đều bị máy chủ chặn, và mỗi lần xem được ghi nhật ký.</p>
      <input autoFocus placeholder="Tìm mã, tên hoặc Team" value={query} onChange={e => setQuery(e.target.value)} aria-label="Tìm nhân sự"/>
      {error && <div className="alert alert--error" role="alert">{error}</div>}
      <ul>{shown.map(o => <li key={o.uuid}><button onClick={() => choose(o.uuid)}><strong>{o.name}</strong><small>{o.code}{o.team ? ` · ${o.team}` : ''}</small></button></li>)}</ul>
    </dialog>}
  </>
}

/** Shown on every screen while viewing as someone else. */
export function ViewAsBanner({ session }: { session: Session }) {
  if (!session.view_as) return null
  async function leave() {
    await request('/api/v1/auth/view-as/', { method: 'DELETE' }).catch(() => undefined)
    window.location.assign('/')
  }
  return <div className="view-as-banner" role="status">
    <AppIcon name="lock" size={16}/>
    <span>Đang xem như <strong>{session.display_name} · {session.employee_code}</strong> — chỉ xem, không thao tác được. Tài khoản thật: {session.view_as.real_name}{session.view_as.real_code ? ` · ${session.view_as.real_code}` : ''}.</span>
    <button onClick={leave}>Thoát xem như</button>
  </div>
}
