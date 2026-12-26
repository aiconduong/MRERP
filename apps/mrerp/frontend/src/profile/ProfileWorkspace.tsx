import { useEffect, useState } from 'react'
import { api } from '../api'
import type { Employee, Session } from '../types'
import { initials, rankLabels } from '../people/presentation'
import { CareerLog } from '../people/CareerLog'
import { AppIcon } from '../components/AppIcon'
import { Avatar, Badge, Button, buttonClass, Card, control, Notice, Segmented, Select, Skeleton, surface, toast } from '../ui/kit'
import { cx } from '../ui/tw'
import { useAvatarRemovedReason } from '../ui/avatarPhotos'
import { ProfileFields, formOf, qrProblem, type ProfileForm } from './ProfileFields'
import { AvatarEditor } from './AvatarEditor'
import { Fact } from '../settings/ui'
import { startScreenOf, startScreens } from './startScreens'

const label = 'grid gap-1.5 text-[13px] font-medium text-ink'

/** User 22/12/2026: pick the screen the app opens on; saved at once, for this account on every device. */
function StartScreenPicker({ session, onSaved }: { session: Session; onSaved: (screen: string) => void }) {
  const [saving, setSaving] = useState(false)
  async function pick(screen: string) {
    setSaving(true)
    try { onSaved((await api.updateStartScreen(screen)).start_screen); toast('Đã lưu màn hình mở đầu.') }
    catch (reason) { toast(reason instanceof Error ? reason.message : 'Không lưu được.', 'danger') } finally { setSaving(false) }
  }
  return <label className={cx(surface, 'flex items-center gap-3 px-5 py-3 max-sm:px-4')}>
    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-transparent text-primary" aria-hidden="true"><AppIcon name="home" size={16}/></span>
    <span className="min-w-0 flex-1 text-sm font-medium text-ink">Màn hình khi mở app</span>
    <Select value={startScreenOf(session.start_screen)} disabled={saving} onChange={(event) => void pick(event.target.value)}>{startScreens.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select>
  </label>
}

export function ProfileWorkspace({ session, onProfileUpdated, onStartScreen }: { session: Session; onProfileUpdated: (employee: Employee) => void; onStartScreen: (screen: string) => void }) {
  const [employee, setEmployee] = useState<Employee | null>(null)
  const [form, setForm] = useState<ProfileForm>({ display_name: '', date_of_birth: '', phone: '', email: '', address: '', bank_name: '', bank_account: '' })
  const [editingAvatar, setEditingAvatar] = useState(false)
  const avatarRemoved = useAvatarRemovedReason()
  const [tab, setTab] = useState<'info' | 'career'>('info')
  /** Mã QR ngân hàng (18/12/2026): one PNG/JPG up to 2 MB, sent as its own upload. */
  async function pickQr(file?: File) {
    if (!file) return
    const problem = qrProblem(file)
    if (problem) { setError(problem); return }
    setError('')
    try { setEmployee(await api.uploadBankQr(file)) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Không tải được ảnh.') }
  }
  async function dropQr() {
    setError('')
    try { setEmployee(await api.removeBankQr()) } catch (reason) { setError(reason instanceof Error ? reason.message : 'Không xoá được ảnh.') }
  }
  const [password, setPassword] = useState({ current: '', next: '', confirm: '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    api.me().then((result) => {
      const r = result
      setEmployee(r)
      setForm(formOf(r))
    }).catch((reason) => setError(reason instanceof Error ? reason.message : 'Không tải được hồ sơ.')).finally(() => setLoading(false))
  }, [])

  async function saveProfile() {
    if (!employee?.version) return
    setSaving(true); setError(''); setMessage('')
    try {
      const updated = await api.updateMe({ ...form, date_of_birth: form.date_of_birth || null, expected_version: employee.version })
      setEmployee(updated)
      onProfileUpdated(updated)
      setMessage('Đã lưu thông tin cá nhân.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không lưu được hồ sơ.')
    } finally { setSaving(false) }
  }

  async function changePassword() {
    setError(''); setMessage('')
    if (password.next !== password.confirm) { setError('Xác nhận mật khẩu chưa khớp.'); return }
    setSaving(true)
    try {
      await api.changeOwnPassword(password.current, password.next)
      setPassword({ current: '', next: '', confirm: '' })
      setEmployee((current) => current ? { ...current, must_change_password: false } : current)
      setMessage('Đã đổi mật khẩu. Phiên đăng nhập hiện tại vẫn được giữ an toàn.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không đổi được mật khẩu.')
    } finally { setSaving(false) }
  }

  if (loading) return <div className="tw grid gap-5" role="status" aria-busy="true"><span className="sr-only">Đang tải hồ sơ của bạn…</span>
    <div className={cx(surface, 'flex items-center gap-4 p-5')}><Skeleton className="size-16 rounded-full!"/><div className="grid flex-1 gap-2"><Skeleton className="h-3 w-24"/><Skeleton className="h-6 w-56"/><Skeleton className="h-3 w-20"/></div></div>
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">{[0, 1].map((key) => <div key={key} className={cx(surface, 'grid gap-3 p-5')}><Skeleton className="h-4 w-48"/><Skeleton className="h-9 w-full"/><Skeleton className="h-9 w-full"/><Skeleton className="h-9 w-2/3"/></div>)}</div>
  </div>
  if (!employee) return <div className="tw"><Notice tone="danger">{error || 'Không tìm thấy hồ sơ gắn với account này.'}</Notice></div>

  const passwordReady = !!password.current && !!password.next && !!password.confirm
  return <div className="tw grid gap-5 pb-12">
    {employee.must_change_password && <div className="flex items-start gap-3 rounded-card border border-warning/25 bg-warning-transparent px-4 py-3.5" role="note">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-warning text-white" aria-hidden="true"><AppIcon name="lock" size={15}/></span>
      <div className="grid gap-0.5"><strong className="text-sm font-semibold text-ink">Đây là mật khẩu tạm</strong><small className="text-[13px] text-ink-2">Hãy đổi mật khẩu.</small></div>
    </div>}
    {error && <Notice tone="danger">{error}</Notice>}
    {message && <Notice tone="success">{message}</Notice>}
    {avatarRemoved && <Notice tone="warning">HCNS đã gỡ ảnh đại diện của bạn: {avatarRemoved}</Notice>}
    {editingAvatar && <AvatarEditor uuid={employee.uuid} initials={initials(employee)} onClose={() => setEditingAvatar(false)} onDone={(text) => { setEditingAvatar(false); setError(''); setMessage(text) }}/>}

    <section className={cx(surface, 'relative overflow-hidden')}>
      <div className="h-20 bg-[linear-gradient(120deg,var(--color-primary-transparent),var(--color-surface-2)_60%)] max-sm:h-14" aria-hidden="true"/>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4 px-6 pb-5 max-sm:px-4">
        <button type="button" aria-label="Đổi ảnh đại diện" title="Đổi ảnh đại diện" className="relative -mt-9 grid cursor-pointer rounded-full! ring-4 ring-surface outline-none focus-visible:shadow-ring" onClick={() => setEditingAvatar(true)}><Avatar name={initials(employee)} seed={employee.uuid ?? employee.employee_code} size={72}/>
          <span aria-hidden="true" className="absolute -right-0.5 -bottom-0.5 grid size-7 place-items-center rounded-full bg-primary text-white ring-2 ring-surface"><AppIcon name="edit" size={13}/></span></button>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-xs font-medium tracking-[0.04em] text-ink-3 uppercase">Hồ sơ của tôi</span>
          <h2 className="truncate text-xl leading-tight font-semibold tracking-[-0.01em] text-ink">{employee.display_name || 'Chưa bổ sung họ tên'}</h2>
          <p className="font-mono text-[13px] text-ink-3">{employee.employee_code}</p>
        </div>
        <dl className="grid grid-cols-3 gap-x-8 gap-y-2 max-sm:w-full max-sm:grid-cols-2 max-sm:gap-x-4">
          <Fact label="Team">{[employee.team_name || 'Chưa vào Team', ...(employee.extra_teams ?? []).map((item) => item.team_name)].join(' + ')}</Fact>
          <Fact label="Cấp bậc">{rankLabels[employee.rank ?? 'staff'] ?? employee.rank}</Fact>
          <div className="grid min-w-0 gap-1"><dt className="text-xs text-ink-3">Trạng thái</dt><dd className="m-0"><Badge tone={employee.employment_status}>{employee.employment_status_label}</Badge></dd></div>
        </dl>
      </div>
    </section>

    <StartScreenPicker session={session} onSaved={onStartScreen}/>

    <div><Segmented label="Các phần của hồ sơ" value={tab} onChange={setTab} options={[['info', 'Thông tin', 'people'], ['career', 'Nhật ký sự nghiệp', 'progress']] as const}/></div>

    {tab === 'career' ? <CareerLog uuid={employee.uuid}/> : <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Card title="Thông tin tôi có thể cập nhật" description="Thông tin cá nhân" bodyClassName="grid gap-4 sm:grid-cols-2">
        <ProfileFields employee={employee} form={form} onForm={setForm} onQr={(file) => void pickQr(file)} onDropQr={() => void dropQr()}/>
        <div className="flex justify-end border-t border-line pt-4 sm:col-span-2"><Button variant="primary" busy={saving} onClick={saveProfile}>{saving ? 'Đang lưu…' : 'Lưu hồ sơ của tôi'}</Button></div>
      </Card>

      <Card title="Đăng nhập của tôi" description="Tài khoản & bảo mật" actions={<Badge tone={employee.account_active ? 'active' : 'locked'}>{employee.account_active ? 'Đang hoạt động' : 'Đã khóa'}</Badge>} flush>
        <dl className="grid grid-cols-2 gap-4 border-b border-line bg-surface-2 px-5 py-4">
          <Fact label="Tài khoản"><span className="font-mono">{employee.username || session.username || 'Chưa cấp'}</span></Fact>
          <Fact label="Account được quản lý bởi">Identity adapter</Fact>
        </dl>
        {employee.has_account && session.auth_method === 'oidc' && <div className="grid gap-3 p-5"><p className="text-sm text-ink-2">Mật khẩu được quản lý tại dịch vụ đăng nhập công ty.</p><a className={cx(buttonClass('secondary'), 'w-max')} href="/api/v1/auth/oidc/password/">Đổi mật khẩu</a></div>}
        {employee.has_account && session.auth_method !== 'oidc' && <div className="grid gap-4 p-5">
          <label className={label}>Mật khẩu hiện tại<input className={control} type="password" autoComplete="current-password" value={password.current} onChange={(event) => setPassword({ ...password, current: event.target.value })} /></label>
          <label className={label}>Mật khẩu mới<input className={control} type="password" autoComplete="new-password" value={password.next} onChange={(event) => setPassword({ ...password, next: event.target.value })} /></label>
          <label className={label}>Xác nhận mật khẩu<input className={control} type="password" autoComplete="new-password" value={password.confirm} onChange={(event) => setPassword({ ...password, confirm: event.target.value })} /></label>
          <small className="flex items-start gap-1.5 text-xs text-ink-3"><AppIcon name="shield" size={14}/>Tối thiểu 8 ký tự, không toàn số.</small>
          <Button className="justify-self-start" disabled={saving || !passwordReady} onClick={changePassword}>Đổi mật khẩu</Button>
        </div>}
      </Card>
    </div>}
  </div>
}
