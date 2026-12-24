import { useEffect, useState } from 'react'
import { request } from '../api'
import type { Session } from '../types'
import { AppIcon } from './AppIcon'
import { buttonClass, Select } from '../ui/kit'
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
    <Select aria-label="Xem như người khác" value={current} disabled={busy} onChange={event => void choose(event.target.value)} className="h-7 min-w-[170px] text-[11px] font-bold">
      <option value="">Tài khoản của tôi · {me}</option>
      {options.filter(o => o.code !== session.view_as?.real_code).map(o => <option key={o.uuid} value={o.uuid}>{o.name} · {o.code}{o.team ? ` · ${o.team}` : ''}</option>)}
    </Select>
    {error && <small className="tw absolute top-[calc(100%+6px)] right-0 z-[95] animate-pop-in rounded-md bg-danger px-2 py-1 text-[11px] font-medium whitespace-nowrap text-white shadow-pop" role="alert">{error}</small>}
  </label>
}

/** Shown on every screen while using ERP as someone else. */
export function ViewAsBanner({ session }: { session: Session }) {
  if (!session.view_as) return null
  async function leave() {
    await request('/api/v1/auth/view-as/', { method: 'DELETE' }).catch(() => undefined)
    window.location.assign('/')
  }
  return <div className="view-as-banner tw fixed inset-x-0 bottom-0 z-[200] flex animate-pop-in flex-wrap items-center gap-x-3 gap-y-2 border-t border-warning/30 bg-warning-transparent px-4 py-2.5 text-[13px] text-ink shadow-pop backdrop-blur-md" role="status">
    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-warning text-white" aria-hidden="true"><AppIcon name="people" size={15}/></span>
    <span className="min-w-[200px] flex-1 leading-snug text-ink-2">Đang dùng ERP như <strong className="font-semibold text-ink">{session.display_name} · {session.employee_code}</strong>. Mọi thao tác ghi theo tên người này, nhật ký ghi kèm Admin. Tài khoản thật: {session.view_as.real_name}{session.view_as.real_code ? ` · ${session.view_as.real_code}` : ''}.</span>
    <button className={buttonClass('dark', 'sm')} onClick={leave}>Về tài khoản của tôi</button>
  </div>
}
