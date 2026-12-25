import { createPortal } from 'react-dom'
import { MARKET_LABELS, PlatformIcons, platformsForTitle } from '../components/PlatformIcons'
import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { HandoverAccountForm } from './HandoverAccountForm'
import { api } from '../api'
import type { Employee, Team } from '../types'
import { initials, marketsOf, rankLabels, titleOf } from './presentation'
import { CareerLog } from './CareerLog'
import { AppIcon } from '../components/AppIcon'
import { alert, badge, btn, card, cx, field } from '../ui/tw'
import { Combobox } from '../ui/combobox'
import { Avatar, Button, Segmented, Select } from '../ui/kit'
import { avatarApi, useAvatarPhoto } from '../ui/avatarPhotos'

export function EmployeeDrawer({ employee, teams, teamMarket = {}, canEdit, canPromote, canManageMembership, onOpenWall, onClose, onChanged }: {
  /** ADR-0195: opens this person's wall. */
  onOpenWall?: () => void
  employee: Employee
  teams: Team[]
  /** Team uuid → the market most of its people work in (fills the second Team's market). */
  teamMarket?: Record<string, string>
  canEdit: boolean
  canPromote: boolean
  canManageMembership: boolean
  onClose: () => void
  onChanged: () => Promise<void>
}) {
  const drawerRef = useRef<HTMLElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  // The second press of a double click on a person lands on the backdrop of the sheet it just opened; it must not close it.
  const openedAt = useRef(0)
  useEffect(() => { openedAt.current = performance.now() }, [])
  // 18/12/2026: contact and bank details come only in the HR projection (HR/CEO); a Leader never gets them.
  const contact = employee.phone !== undefined
  const [form, setForm] = useState({ joined_on: employee.joined_on ?? '', cv_url: employee.cv_url ?? '', hire_source: employee.hire_source ?? '', employee_code: employee.employee_code, attendance_code: employee.attendance_code ?? '', display_name: employee.display_name ?? '', national_id: employee.national_id ?? '', date_of_birth: employee.date_of_birth ?? '', address: employee.address ?? '', phone: employee.phone ?? '', email: employee.email ?? '', bank_name: employee.bank_name ?? '', bank_account: employee.bank_account ?? '', job_title: employee.job_title ?? '', second_job_title: employee.second_job_title ?? '', market: employee.market ?? '', ads_code: employee.ads_code ?? '', rank: employee.rank ?? 'staff' })
  // ADR-0179: HR/CEO take down a photo that breaks the rules, always with a reason (null = the box is closed).
  const photo = useAvatarPhoto(employee.uuid)
  const [photoReason, setPhotoReason] = useState<string | null>(null)
  const [handoverOpen, setHandoverOpen] = useState(false)
  const [promotionNote, setPromotionNote] = useState('')
  const [employmentNote, setEmploymentNote] = useState('')
  const username = employee.employee_code
  const [team, setTeam] = useState(employee.team ?? '')
  const second = employee.extra_teams?.[0]
  const [extra, setExtra] = useState({ team: second?.team ?? '', market: second?.market ?? '' })
  const [tab, setTab] = useState<'profile' | 'career'>('profile')
  const [temporaryPassword, setTemporaryPassword] = useState(employee.temporary_password ?? '')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  // Leader and CEO have no position (ADR-0084).
  const noPosition = ['leader', 'ceo'].includes(employee.rank ?? '')
  // Staff <-> Trưởng nhóm is edited here; Leader/CEO ranks follow the access bundle (ADR-0084).
  const rankEditable = ['staff', 'captain'].includes(employee.rank ?? 'staff')
  const rankField = rankEditable && <label className={field.label}>Cấp bậc<Select className={field.select} value={form.rank} onChange={(event) => setForm({ ...form, rank: event.target.value })}><option value="staff">{rankLabels.staff}</option><option value="captain">{rankLabels.captain}</option></Select></label>
  const positionField = !noPosition && <label className={field.label}>Vị trí<Select className={field.select} value={form.job_title} onChange={(event) => setForm({ ...form, job_title: event.target.value })}><option value="">Chưa xác định</option>{form.job_title && !employee.job_title_options?.includes(form.job_title) && <option value={form.job_title}>{form.job_title}</option>}{employee.job_title_options?.map((title) => <option key={title} value={title}>{title}</option>)}</Select></label>
  // ADR-0168: someone who runs Ads and Test at once. Only offered next to a first title that can be paired.
  const pairable = !noPosition && !!employee.job_title_options?.includes('Test')
  const seconds = !pairable ? [] : form.job_title === 'Test' ? (employee.job_title_options ?? []).filter((title) => title.startsWith('Ads ')) : form.job_title.startsWith('Ads ') ? ['Test'] : []
  const secondField = pairable && <label className={field.label}>Vị trí thứ hai<Select className={field.select} disabled={!seconds.length} value={seconds.includes(form.second_job_title) ? form.second_job_title : ''} onChange={(event) => setForm({ ...form, second_job_title: event.target.value })}><option value="">{seconds.length ? 'Không' : 'Chọn vị trí trước'}</option>{seconds.map((title) => <option key={title} value={title}>{title}</option>)}</Select></label>
  const secondTitle = seconds.includes(form.second_job_title) ? form.second_job_title : ''
  const marketField = !!employee.market_options?.length && <label className={field.label}>Thị trường<Select className={field.select} value={form.market} onChange={(event) => setForm({ ...form, market: event.target.value })}><option value="">Chưa chọn</option>{employee.market_options.map((code) => <option key={code} value={code}>{MARKET_LABELS[code] ?? code}</option>)}</Select></label>
  // ADR-0121 (user 02/12/2026): the code on forms and campaign names; CRM recognizes orders and costs by it.
  const adsField = <label className={field.label}>Mã Ads<input className={field.input} placeholder="VD: BHANH" maxLength={20} value={form.ads_code} onChange={(event) => setForm({ ...form, ads_code: event.target.value.toUpperCase() })} /><small className={field.hint}>Mã ghi trên form và tên chiến dịch; CRM dùng để nhận đơn.</small></label>
  const canSeeCareer = !!employee.can_view_career
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const drawer = drawerRef.current
    closeButtonRef.current?.focus()
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
      if (event.key !== 'Tab' || !drawer) return
      const focusable = Array.from(drawer.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => { document.removeEventListener('keydown', handleKeyDown); previousFocus?.focus() }
  }, [onClose])

  async function run(action: () => Promise<unknown>, success = 'Đã lưu thay đổi.') {
    setBusy(true); setError(''); setMessage(''); setTemporaryPassword('')
    try { await action(); await onChanged(); setMessage(success) }
    catch (reason) { await onChanged().catch(() => undefined); setError(reason instanceof Error ? reason.message : 'Không thể lưu thay đổi.') }
    finally { setBusy(false) }
  }

  async function runPassword(action: () => Promise<{ temporary_password?: string }>, success: string) {
    setBusy(true); setError(''); setMessage(''); setTemporaryPassword('')
    try { const result = await action(); await onChanged(); setTemporaryPassword(result.temporary_password ?? ''); setMessage(success) }
    catch (reason) { await onChanged().catch(() => undefined); setError(reason instanceof Error ? reason.message : 'Không thể xử lý account.') }
    finally { setBusy(false) }
  }

  function employmentAction(command: 'pause' | 'terminate' | 'reactivate', label: string) {
    if (command === 'terminate' && !window.confirm('Xác nhận cho nhân sự nghỉ việc? Tài khoản sẽ bị khóa, quyền truy cập bị thu hồi và hồ sơ vẫn được giữ lại.')) return
    void run(() => api.changeEmployment(employee.uuid, command, employmentNote), label)
  }

  const otherTeams = (market: string) => !market ? [] : teams.filter((item) => item.uuid !== team && item.code.toUpperCase() !== 'BACKOFFICE' && (!teamMarket[item.uuid] || teamMarket[item.uuid] === market || (item.uuid === second?.team && market === second.market)))

  const worksInTwo = canManageMembership && !!team && (!noPosition || !!employee.extra_teams?.length) && !!employee.market_options?.length
  const workChanged = form.job_title !== (employee.job_title ?? '') || secondTitle !== (employee.second_job_title ?? '') || form.market !== (employee.market ?? '') || form.ads_code !== (employee.ads_code ?? '') || form.rank !== (employee.rank ?? 'staff')
  const teamChanged = team !== (employee.team ?? '')
  const extraChanged = extra.team !== (second?.team ?? '') || extra.market !== (second?.market ?? '')
  async function saveWork() {
    if (workChanged) await api.updateEmployee(employee.uuid, { ...(noPosition ? {} : { job_title: form.job_title, second_job_title: secondTitle }), ...(employee.market_options?.length ? { market: form.market } : {}), ads_code: form.ads_code, ...(rankEditable ? { rank: form.rank } : {}), expected_version: employee.version })
    if (teamChanged) await api.assignTeam(employee.uuid, team || null)
    if (worksInTwo && (extraChanged || teamChanged)) await api.setExtraTeam(employee.uuid, extra.team || null, extra.market)
  }

  const L = field.label, I = field.input, T = field.textarea, H = field.hint
  const section = (title: string, note?: string) => <div className="-mx-4 -mt-4 mb-4 flex border-b border-line px-4 py-3 flex-wrap items-baseline justify-between gap-2"><h3 className="text-sm font-semibold text-ink">{title}</h3>{note && <small className="text-xs text-ink-3">{note}</small>}</div>
  const box = cx(card, 'p-4')
  const role = noPosition ? (rankLabels[employee.rank ?? ''] ?? employee.rank) : titleOf(employee) || 'Chưa có vị trí'
  const facts: [string, React.ReactNode][] = [
    ['Mã nhân sự', employee.employee_code],
    ['Trạng thái', <b className={badge(employee.employment_status ?? 'neutral')}>{employee.employment_status_label ?? 'Hồ sơ cơ bản'}</b>],
    ['Team', [employee.team_name || 'Chưa gán', ...(employee.extra_teams ?? []).map((item) => item.team_name)].join(' + ')],
    ['Cấp bậc', rankLabels[employee.rank ?? 'staff'] ?? employee.rank ?? 'Staff'],
    ...(!noPosition ? [['Vị trí', titleOf(employee) || 'Chưa chọn'] as [string, React.ReactNode]] : []),
    ...((employee.market || employee.market_options?.length) ? [['Thị trường', marketsOf(employee).map((code) => MARKET_LABELS[code] ?? code).join(' + ') || 'Chưa chọn'] as [string, React.ReactNode]] : []),
    ...(employee.ads_code ? [['Mã Ads', employee.ads_code] as [string, React.ReactNode]] : []),
  ]
  const tempPassword = (label: string, value: string, copy: string) => <div className="temporary-password flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/30 bg-warning-transparent p-3"><div className="grid gap-1"><strong className="text-[13px] font-semibold text-ink">{label}</strong><code className="font-mono text-base font-semibold text-ink">{value}</code></div><button className={btn.sm} onClick={() => navigator.clipboard.writeText(value)}>{copy}</button></div>

  // A right-hand sheet: sticky identity header, the facts card at the left and the editable sections at the right.
  return createPortal(<div className="tw fixed inset-0 z-[90] bg-ink/40" onMouseDown={() => { if (performance.now() - openedAt.current > 600) onClose() }}>
    <aside ref={drawerRef} role="dialog" aria-modal="true" aria-label="Hồ sơ nhân sự" onMouseDown={(event) => event.stopPropagation()} className="fixed inset-y-0 right-0 flex w-full max-w-[960px] animate-slide-in flex-col bg-canvas shadow-pop">
      <header className="relative shrink-0 overflow-hidden border-b border-line bg-surface">
        <div className="h-16 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_srgb,var(--color-primary)_22%,transparent),transparent_60%),radial-gradient(100%_140%_at_100%_0%,color-mix(in_srgb,var(--color-info)_16%,transparent),transparent_60%)]" aria-hidden="true"/>
        <div className="flex flex-wrap items-end gap-4 px-6 pb-4">
          <span className="-mt-9 grid rounded-full bg-surface p-1 shadow-card"><Avatar name={initials(employee)} seed={employee.employee_code} size={64}/></span>
          <div className="grid min-w-0 flex-1 gap-1">
            <nav aria-label="Đường dẫn" className="text-xs text-ink-3">Nhân sự <span aria-hidden="true">›</span> <span className="text-ink-2">{employee.display_name || 'Hồ sơ mới'}</span></nav>
            <h2 className="truncate text-xl leading-tight font-semibold text-ink">{employee.display_name || 'Chưa bổ sung họ tên'}</h2>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2"><span className="inline-flex items-center gap-1.5"><PlatformIcons platforms={platformsForTitle(employee.job_title)} size={15}/>{role}</span><span className="text-line-2">•</span><span>{[employee.team_name || 'Chưa vào Team', ...(employee.extra_teams ?? []).map((item) => item.team_name)].join(' + ')}</span><b className={badge(employee.employment_status ?? 'neutral')}>{employee.employment_status_label ?? 'Hồ sơ cơ bản'}</b></p>
          </div>
          {canSeeCareer && <div className="max-sm:w-full"><Segmented label="Các phần của hồ sơ" value={tab} onChange={setTab} options={[['profile', 'Hồ sơ', 'people'], ['career', 'Nhật ký sự nghiệp', 'progress']] as const}/></div>}
          <button ref={closeButtonRef} className={cx(btn.icon, 'absolute top-3 right-3 bg-surface/80 backdrop-blur')} aria-label="Đóng hồ sơ" onClick={onClose}><AppIcon name="close" size={16}/></button>
          {onOpenWall && <Button size="sm" icon="feed" onClick={onOpenWall}>Trang cá nhân</Button>}
          {contact && photo && photoReason === null && <Button size="sm" onClick={() => setPhotoReason('')}>Gỡ ảnh đại diện</Button>}
          {photoReason !== null && <form className="flex w-full flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); void run(async () => { await avatarApi.takeDown(employee.uuid, photoReason); setPhotoReason(null) }, 'Đã gỡ ảnh đại diện.') }}>
            <input autoFocus className={cx(I, 'min-w-0 flex-1')} aria-label="Lý do gỡ ảnh" placeholder="Lý do gỡ ảnh, nhân sự sẽ thấy" maxLength={200} value={photoReason} onChange={(event) => setPhotoReason(event.target.value)}/>
            <Button size="sm" onClick={() => setPhotoReason(null)}>Hủy</Button><Button size="sm" type="submit" variant="danger" busy={busy} disabled={photoReason.trim().length < 3}>Gỡ ảnh</Button></form>}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="grid content-start gap-3 lg:sticky lg:top-0 lg:col-span-4">
          <div className={cx(card, 'p-4')}>
            <h3 className="mb-3 text-xs font-semibold tracking-wide text-ink-3 uppercase">Thông tin</h3>
            <dl className="profile-facts grid gap-2.5 text-left text-sm">{facts.map(([label, value]) => <div key={label} className="flex items-center justify-between gap-3"><dt className="text-ink-3">{label}</dt><dd className="text-right font-medium text-ink">{value}</dd></div>)}</dl>
          </div>
          {employee.can_handover_account && !handoverOpen && <button className={cx(btn.light, 'w-full')} disabled={busy} onClick={() => setHandoverOpen(true)}>Bàn giao tên đăng nhập</button>}
        </div>

        {tab === 'career' && <div className="min-w-0 lg:col-span-8"><CareerLog uuid={employee.uuid} name={employee.display_name}/></div>}
        {tab === 'profile' && <div className="grid content-start gap-3 lg:col-span-8">
          {message && <div className={alert.success}>{message}</div>}
          {employee.identity_sync_state && employee.identity_sync_state !== 'ready' && <div className={cx(alert.error, 'flex flex-wrap items-center justify-between gap-2')} role="alert"><p>Tài khoản đang bị chặn vì đồng bộ đăng nhập chưa hoàn tất.</p>{employee.can_manage_account && <button className={btn.sm} disabled={busy} onClick={() => runPassword(() => api.retryIdentity(employee.uuid), 'Đã đồng bộ lại tài khoản.')}>Thử lại đồng bộ</button>}</div>}
          {temporaryPassword && tempPassword('Mật khẩu tạm — chỉ hiển thị lần này', temporaryPassword, 'Sao chép')}
          {error && <div className={alert.error}>{error}</div>}

          {canEdit && <section className={box}>{section('Vị trí, thị trường và Team', 'HR/CEO')}
            <div className="grid items-start gap-3 sm:grid-cols-2">
              {positionField}{secondField}
              {marketField}{worksInTwo && <label className={L}>Thị trường thứ hai<Select className={field.select} value={extra.market} onChange={(event) => { const market = event.target.value, fit = otherTeams(market); setExtra({ market, team: fit.length === 1 ? fit[0].uuid : '' }) }}><option value="">Không</option>{Object.entries(MARKET_LABELS).map(([code, text]) => <option key={code} value={code}>{text}</option>)}</Select></label>}
              {canManageMembership && <label className={L}>Team<Combobox
                aria-label="Team hiện tại"
                placeholder="Chưa vào Team"
                display={team ? (teams.find((item) => item.uuid === team)?.name ?? '') : ''}
                className={cx(field.select, 'pr-8 pl-9')}
                value={team || 'none'}
                groups={[{
                  label: 'Team',
                  options: [
                    { value: 'none', label: 'Chưa vào Team' },
                    ...teams.map((item) => ({ value: item.uuid, label: item.name, keywords: item.code })),
                  ],
                }]}
                onValueChange={(val) => {
                  const next = val === 'none' || !val ? '' : val
                  setTeam(next)
                  if (next === extra.team) setExtra({ ...extra, team: '' })
                }}
              /></label>}
              {worksInTwo && <label className={L}>Team thứ hai<Combobox
                aria-label="Team thứ hai"
                placeholder={extra.market ? 'Chọn Team' : 'Chọn thị trường trước'}
                display={extra.team ? (otherTeams(extra.market).find((item) => item.uuid === extra.team)?.name ?? '') : ''}
                disabled={!extra.market}
                className={cx(field.select, 'pr-8 pl-9')}
                value={extra.team || 'none'}
                groups={[{
                  label: 'Team',
                  options: [
                    { value: 'none', label: extra.market ? 'Chọn Team' : 'Chọn thị trường trước' },
                    ...otherTeams(extra.market).map((item) => ({ value: item.uuid, label: item.name, keywords: item.code })),
                  ],
                }]}
                onValueChange={(val) => setExtra({ ...extra, team: val === 'none' || !val ? '' : val })}
              /></label>}
              {rankField}{adsField}
            </div>
            <button className={cx(btn.primary, 'mt-3')} disabled={busy || !(workChanged || teamChanged || extraChanged) || (!!extra.market && !extra.team)} onClick={() => run(saveWork, 'Đã lưu vị trí, thị trường và Team.')}>{busy ? 'Đang lưu…' : 'Lưu'}</button>
          </section>}

          {canPromote && employee.employment_status === 'probation' && <section className={cx(box, 'border-primary/40')}>{section('Chuyển trạng thái công việc', 'Thử việc → Chính thức')}{employee.can_promote ? <div className="grid gap-2"><textarea className={T} aria-label="Ghi chú xác nhận chính thức" placeholder="Ghi chú xác nhận bắt buộc…" value={promotionNote} onChange={(event) => setPromotionNote(event.target.value)} /><button className={cx(btn.primary, 'justify-self-start')} disabled={busy || !promotionNote.trim()} onClick={() => run(() => api.promoteEmployee(employee.uuid, promotionNote), 'Đã chuyển nhân sự lên Chính thức.')}><AppIcon name="check" size={16}/>Chuyển lên Chính thức</button></div> : <div className="flex flex-wrap items-center gap-3 rounded-md bg-surface-2 p-3"><span className="text-ink-3"><AppIcon name="lock" size={18}/></span><p className="grid flex-1"><strong className="text-sm font-semibold text-ink">Chưa thể chuyển lên Chính thức</strong><small className="text-xs text-ink-3">Leader chỉ duyệt nhân sự thuộc Team mình lãnh đạo.</small></p><button className={btn.sm} disabled>Chuyển lên Chính thức</button></div>}</section>}

          {employee.can_change_employment && <section className={box}>{section('Trạng thái công việc', 'HR/CEO · Có audit')}<div className="mb-2 flex items-center gap-2 text-sm text-ink-2"><span>Hiện tại</span><b className={badge(employee.employment_status ?? 'neutral')}>{employee.employment_status_label}</b></div><textarea className={T} aria-label="Ghi chú thay đổi employment" placeholder="Nhập lý do thay đổi trạng thái…" value={employmentNote} onChange={(event) => setEmploymentNote(event.target.value)} /><div className="mt-2 flex flex-wrap gap-2">{['probation', 'official'].includes(employee.employment_status ?? '') && <button className={btn.light} disabled={busy || !employmentNote.trim()} onClick={() => employmentAction('pause', 'Đã chuyển sang Tạm nghỉ.')}>Chuyển sang Tạm nghỉ</button>}{employee.employment_status !== 'terminated' && <button className={btn.danger} disabled={busy || !employmentNote.trim()} onClick={() => employmentAction('terminate', 'Đã cho nhân sự nghỉ việc.')}>Cho nghỉ việc</button>}{['paused', 'terminated'].includes(employee.employment_status ?? '') && <button className={btn.primary} disabled={busy || !employmentNote.trim()} onClick={() => employmentAction('reactivate', 'Đã kích hoạt lại employment.')}>Kích hoạt lại</button>}</div><p className={cx(H, 'mt-2')}>Tạm nghỉ: khóa tài khoản nhưng giữ quyền. Nghỉ việc: khóa tài khoản và thu hồi quyền; hồ sơ, lịch sử vẫn được lưu.</p></section>}

          {(employee.has_account !== undefined || employee.can_provision_account) && <section className={box}>{section('Tài khoản đăng nhập')}<div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface-2 px-3 py-2"><span className="grid"><small className="text-xs text-ink-3">Tài khoản</small><strong className="text-sm font-semibold text-ink">{employee.username || (employee.has_account ? 'Đã cấp' : 'Chưa cấp')}</strong></span><b className={badge(employee.account_active ? 'active' : 'locked')}>{employee.has_account ? (employee.account_active ? 'Đang hoạt động' : 'Đã khóa') : 'Chưa có account'}</b></div>{!employee.has_account && employee.can_provision_account && <div className="mt-3 flex gap-2"><input className={I} aria-label="Username cấp mới" placeholder="Tên đăng nhập" value={username} readOnly /><button className={btn.primary} disabled={busy || !username.trim()} onClick={() => runPassword(() => api.provisionAccount(employee.uuid, username), 'Đã cấp account và tạo mật khẩu tạm.')}>Cấp account</button></div>}{employee.has_account && <div className="mt-3 flex flex-wrap gap-2">{employee.can_reset_password && <button className={btn.light} disabled={busy} onClick={() => runPassword(() => api.resetEmployeePassword(employee.uuid), 'Đã đặt lại mật khẩu.')}>Đặt lại mật khẩu</button>}{employee.can_manage_account && employee.account_active && <button className={btn.light} disabled={busy} onClick={() => run(() => api.lockEmployeeAccount(employee.uuid), 'Đã khóa account.')}>Khóa account</button>}{employee.can_manage_account && !employee.account_active && ['probation', 'official'].includes(employee.employment_status ?? '') && <button className={btn.light} disabled={busy} onClick={() => run(() => api.unlockEmployeeAccount(employee.uuid), 'Đã mở khóa account.')}>Mở khóa account</button>}</div>}</section>}

          {handoverOpen && <HandoverAccountForm employee={employee} teams={teams} onChanged={onChanged} onCancel={() => setHandoverOpen(false)} />}
          {canEdit && !!employee.account_handovers?.length && <section className={box}><h3 className="mb-3 text-sm font-semibold text-ink">Lịch sử bàn giao tên đăng nhập</h3><div className="grid gap-3">{employee.account_handovers.map(item => <article key={item.direction} className="grid gap-1 text-sm text-ink-2"><p><strong className="font-semibold text-ink">{item.direction === 'received' ? 'Nhận từ' : 'Đã bàn giao cho'} {item.display_name} · {item.employee_code}</strong></p><p>Tên đăng nhập: {item.username}. Ngày nghỉ người cũ: {item.ended_on}. Ngày gia nhập người mới: {item.joined_on}.</p><small className="text-xs text-ink-3">Thực hiện: {new Date(item.created_at).toLocaleString('vi-VN')}</small><p>{item.note}</p></article>)}</div></section>}
          {!canEdit && employee.can_edit && <section className={box}>{section('Hồ sơ trong Team', 'Leader sửa họ tên, cấp bậc, vị trí, thị trường, mã Ads')}<div className="grid items-start gap-3 sm:grid-cols-2"><label className={L}>Họ và tên<input className={I} value={form.display_name} onChange={(event) => setForm({ ...form, display_name: event.target.value })} /></label>{rankField}{positionField}{secondField}{marketField}{adsField}</div><button className={cx(btn.primary, 'mt-3')} disabled={busy} onClick={() => run(() => api.updateEmployee(employee.uuid, { display_name: form.display_name, ads_code: form.ads_code, ...(noPosition ? {} : { job_title: form.job_title, second_job_title: secondTitle }), ...(employee.market_options?.length ? { market: form.market } : {}), ...(rankEditable ? { rank: form.rank } : {}), expected_version: employee.version }), 'Đã lưu hồ sơ.')}>{busy ? 'Đang lưu…' : 'Lưu hồ sơ'}</button></section>}
          {!canEdit && employee.attendance_code !== undefined && <section className={box}><h3 className="mb-1 text-sm font-semibold text-ink">Mã chấm công</h3><p className="text-sm text-ink">{employee.attendance_code || "Chưa cấu hình"}</p></section>}
          {canEdit && <section className={box}>{section('Hồ sơ HR', 'Admin, HCNS và CEO')}<div className="grid gap-3 sm:grid-cols-2"><label className={L}>Mã nhân sự<input className={I} placeholder="MRE001" value={form.employee_code} onChange={(event) => setForm({ ...form, employee_code: event.target.value })} /><small className={H}>{employee.account_handovers?.length ? 'Hồ sơ có bàn giao: sửa mã không đổi tên đăng nhập.' : 'Tên đăng nhập đổi theo mã; mật khẩu giữ nguyên.'}</small></label>{employee.attendance_code !== undefined && <label className={L}>Mã chấm công<input className={I} placeholder="VD: 00075" maxLength={64} value={form.attendance_code} onChange={(event) => setForm({ ...form, attendance_code: event.target.value })} /><small className={H}>Khớp mã trong Excel; giữ nguyên số 0 đầu.</small></label>}<label className={L}>Họ và tên<input className={I} value={form.display_name} onChange={(event) => setForm({ ...form, display_name: event.target.value })} /></label><label className={L}>CCCD<input className={I} value={form.national_id} onChange={(event) => setForm({ ...form, national_id: event.target.value })} /></label><label className={L}>Ngày vào làm<input className={I} type="date" disabled={!!employee.account_handovers?.length} value={form.joined_on} onChange={(event) => setForm({ ...form, joined_on: event.target.value })} /><small className={H}>Báo cáo CRM chỉ hiện người này từ tháng vào làm.</small></label>{employee.hire_source_options && <label className={L}>Nguồn tuyển dụng<Select className={field.select} value={form.hire_source} onChange={(event) => setForm({ ...form, hire_source: event.target.value })}><option value="">Chưa chọn</option>{employee.hire_source_options.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</Select></label>}{employee.cv_url !== undefined && <label className={L}><span className="flex items-center justify-between gap-2">Link CV{/^https?:\/\//.test(employee.cv_url) && <a className="text-xs font-medium text-primary" href={employee.cv_url} target="_blank" rel="noreferrer noopener">Mở CV</a>}</span><input className={I} type="url" placeholder="https://…" maxLength={500} value={form.cv_url} onChange={(event) => setForm({ ...form, cv_url: event.target.value })} /></label>}<label className={L}>Ngày sinh<input className={I} type="date" value={form.date_of_birth} onChange={(event) => setForm({ ...form, date_of_birth: event.target.value })} /></label><label className={cx(L, 'sm:col-span-2')}>Địa chỉ<textarea className={T} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></label>{contact && <><label className={L}>Số điện thoại<input className={I} type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label><label className={L}>Email<input className={I} type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label><label className={L}>Ngân hàng<input className={I} value={form.bank_name} onChange={(event) => setForm({ ...form, bank_name: event.target.value })} /></label><label className={L}>Số tài khoản<input className={cx(I, 'font-mono')} inputMode="numeric" value={form.bank_account} onChange={(event) => setForm({ ...form, bank_account: event.target.value.replace(/[^0-9]/g, '') })} /></label><div className={cx(L, 'sm:col-span-2')}><span className="flex items-center justify-between gap-2">Mã QR ngân hàng<small className={employee.profile_confirmed_at ? 'text-xs font-medium text-primary' : 'text-xs font-medium text-ink-3'}>{employee.profile_confirmed_at ? `Đã xác nhận hồ sơ ${new Date(employee.profile_confirmed_at).toLocaleDateString('vi-VN')}` : 'Chưa xác nhận hồ sơ'}</small></span>{employee.bank_qr_url ? <a href={employee.bank_qr_url} target="_blank" rel="noreferrer noopener" className="w-fit"><img src={employee.bank_qr_url} alt="Mã QR ngân hàng" className="size-28 rounded-lg bg-white object-contain ring-1 ring-line" /></a> : <small className={H}>Nhân sự tự tải ảnh ở Hồ sơ của tôi.</small>}</div></>}</div><button className={cx(btn.primary, 'mt-3')} disabled={busy} onClick={() => run(() => api.updateEmployee(employee.uuid, { ...form, job_title: undefined, second_job_title: undefined, market: undefined, ads_code: undefined, ...(contact ? {} : { phone: undefined, email: undefined, bank_name: undefined, bank_account: undefined }), cv_url: employee.cv_url === undefined ? undefined : form.cv_url.trim(), hire_source: employee.hire_source_options ? form.hire_source : undefined, attendance_code: employee.attendance_code === undefined ? undefined : form.attendance_code, joined_on: employee.account_handovers?.length ? undefined : form.joined_on || null, employee_code: form.employee_code === employee.employee_code ? undefined : form.employee_code, date_of_birth: form.date_of_birth || null, rank: undefined, expected_version: employee.version }), 'Đã lưu hồ sơ chi tiết.')}>{busy ? 'Đang lưu…' : 'Lưu hồ sơ chi tiết'}</button></section>}
          {canManageMembership && !canEdit && <section className={box}>{section('Team hiện tại')}<div className="flex gap-2"><Combobox
            wrapperClassName="flex-1"
            className={cx(field.select, 'pr-8 pl-9')}
            aria-label="Team hiện tại"
            placeholder="Chưa vào Team"
            display={team ? (teams.find((item) => item.uuid === team)?.name ?? '') : ''}
            value={team || 'none'}
            groups={[{
              label: 'Team',
              options: [
                { value: 'none', label: 'Chưa vào Team' },
                ...teams.map((item) => ({ value: item.uuid, label: item.name, keywords: item.code })),
              ],
            }]}
            onValueChange={(val) => setTeam(val === 'none' || !val ? '' : val)}
          /><button className={btn.light} disabled={busy || team === (employee.team ?? '')} onClick={() => run(() => api.assignTeam(employee.uuid, team || null), 'Đã cập nhật Team.')}>Cập nhật Team</button></div></section>}
        </div>}
      </div>
      </div>
    </aside>
  </div>, document.body)
}
