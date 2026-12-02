import { useEffect, useState } from 'react'
import { request } from '../api'
import type { Session } from '../types'
import { AppIcon } from './AppIcon'
import './view-as.css'

type Option = { uuid: string; code: string; name: string; team: string | null }

/** ADR-0095 / ADR-0101: Admin-only "Xem như", the same dropdown as the local role switcher. Always visible,
 *  so the Admin can switch to anyone or back at any time; actions run as the chosen person and are audited. */
export function ViewAsControl({ session }: { session: Session }) {
  const [options, setOptions] = useState<Option[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const enabled = Boolean(session.can_view_as)
  useEffect(() => {
    if (!enabled) return
    request<Option[]>('/api/v1/auth/view-as/options/').then(setOptions).catch(reason => setError(reason instanceof Error ? reason.message : 'Không tải được danh sách.'))
  }, [enabled])
  if (!enabled) return null
  const current = session.view_as ? session.employee_uuid ?? '' : ''
  async function choose(uuid: string) {
    if (uuid === current) return
    setBusy(true)
    setError('')
    try {
      if (uuid) await request('/api/v1/auth/view-as/', { method: 'POST', body: JSON.stringify({ employee_uuid: uuid }) })
      else await request('/api/v1/auth/view-as/', { method: 'DELETE' })
      window.location.assign('/')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không chuyển được.')
      setBusy(false)
    }
  }
  const me = session.view_as ? `${session.view_as.real_name}${session.view_as.real_code ? ` · ${session.view_as.real_code}` : ''}` : `${session.display_name}${session.employee_code ? ` · ${session.employee_code}` : ''}`
  return <label className="debug-role-switcher debug-role-switcher--dark view-as-switcher" title={error || undefined}>
    <span><i className="live-dot" />Xem như</span>
    <select aria-label="Xem như người khác" value={current} disabled={busy} onChange={event => void choose(event.target.value)}>
      <option value="">Tài khoản của tôi · {me}</option>
      {options.filter(o => o.code !== session.view_as?.real_code).map(o => <option key={o.uuid} value={o.uuid}>{o.name} · {o.code}{o.team ? ` · ${o.team}` : ''}</option>)}
    </select>
    {error && <small className="view-as-error" role="alert">{error}</small>}
  </label>
}

/** Shown on every screen while using ERP as someone else. */
export function ViewAsBanner({ session }: { session: Session }) {
  if (!session.view_as) return null
  async function leave() {
    await request('/api/v1/auth/view-as/', { method: 'DELETE' }).catch(() => undefined)
    window.location.assign('/')
  }
  return <div className="view-as-banner" role="status">
    <AppIcon name="people" size={16}/>
    <span>Đang dùng ERP như <strong>{session.display_name} · {session.employee_code}</strong>. Mọi thao tác ghi theo tên người này, nhật ký ghi kèm Admin. Tài khoản thật: {session.view_as.real_name}{session.view_as.real_code ? ` · ${session.view_as.real_code}` : ''}.</span>
    <button onClick={leave}>Về tài khoản của tôi</button>
  </div>
}
