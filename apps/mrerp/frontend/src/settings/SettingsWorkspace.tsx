import { useEffect, useState } from 'react'
import { api } from '../api'
import { AppIcon } from '../components/AppIcon'
import type { Push } from '../push/push'
import { PushSettings } from '../push/PushSettings'
import type { PersonalPreferences, Session } from '../types'
import { Badge, Card, EmptyState, Notice, Skeleton, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { ScreenHeader, SwitchTrack, switchInput } from './ui'

const mandatoryLabels: Record<string, string> = {
  account: 'Tài khoản', security: 'Bảo mật', task: 'Quản lý Task', leave: 'Nghỉ phép', recruitment: 'Tuyển dụng',
}

export function SettingsWorkspace({ session, push }: { session: Session; push: Push }) {
  const [preferences, setPreferences] = useState<PersonalPreferences | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    api.preferences().then(setPreferences).catch((reason) => setError(reason instanceof Error ? reason.message : 'Không tải được cài đặt.')).finally(() => setLoading(false))
  }, [])

  async function updateSocial(enabled: boolean) {
    if (!preferences) return
    const previous = preferences
    setSaving(true)
    setError('')
    setSaved(false)
    setPreferences({ ...preferences, social_notifications_enabled: enabled })
    try {
      setPreferences(await api.updatePreferences(enabled))
      setSaved(true)
    } catch (reason) {
      setPreferences(previous)
      setError(reason instanceof Error ? reason.message : 'Không lưu được cài đặt.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div className="tw grid gap-5" role="status" aria-busy="true"><span className="sr-only">Đang tải Cài đặt…</span>
    <div className="grid gap-2"><Skeleton className="h-3 w-28"/><Skeleton className="h-6 w-80 max-w-full"/><Skeleton className="h-4 w-96 max-w-full"/></div>
    <div className="grid gap-5 lg:grid-cols-2">{[0, 1].map((key) => <div key={key} className={cx(surface, 'grid gap-3 p-5')}><Skeleton className="h-4 w-40"/><Skeleton className="h-3 w-64 max-w-full"/><Skeleton className="mt-2 h-14 w-full"/><Skeleton className="h-14 w-full"/></div>)}</div>
  </div>
  if (!preferences) return <div className="tw"><div className={surface}><EmptyState icon="settings" title="Chưa tải được cài đặt" description={<span role="alert">{error}</span>}/></div></div>

  const security: [string, string, string][] = [
    ['Tài khoản', preferences.account_active ? 'Đang hoạt động' : 'Đã khóa', preferences.account_active ? 'active' : 'locked'],
    ['Trạng thái công việc', preferences.employment_status_label, 'neutral'],
    ['Mật khẩu', preferences.must_change_password ? 'Cần đổi mật khẩu' : 'Không có cảnh báo', preferences.must_change_password ? 'probation' : 'active'],
    ['Phiên hiện tại', session.mock_identity ? 'Mock Identity · Local only' : 'Identity session', 'neutral'],
  ]

  return <section className="tw grid gap-5 pb-12" aria-busy={saving}>
    <ScreenHeader eyebrow="Cài đặt cá nhân" title="Cài đặt của bạn, không ảnh hưởng người khác." description="Quản lý tín hiệu xã hội và kiểm tra nhanh trạng thái bảo mật của phiên hiện tại."/>
    {error && <Notice tone="danger">{error}</Notice>}
    {saved && <Notice tone="success">Đã lưu cài đặt thông báo.</Notice>}
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <PushSettings push={push}/>
      <Card title="Thông báo xã hội" description="Áp dụng cho tương tác Bảng tin và lời ghi nhận mới." actions={<span className="grid size-8 place-items-center rounded-lg bg-primary-transparent text-primary"><AppIcon name="bell" size={16}/></span>} bodyClassName="grid gap-4">
        <label className="relative flex cursor-pointer items-center justify-between gap-4 rounded-lg border border-line p-4 transition-colors hover:border-line-2 hover:bg-surface-2 has-[:focus-visible]:border-primary has-[:focus-visible]:shadow-ring">
          <span className="grid min-w-0 gap-1"><strong className="text-sm font-semibold text-ink">Nhận thông báo xã hội</strong><small className="text-[13px] text-ink-3">Tắt để giảm reaction, comment và Recognition trong Trung tâm thông báo.</small></span>
          <input className={switchInput} aria-label="Nhận thông báo xã hội" type="checkbox" checked={preferences.social_notifications_enabled} disabled={saving} onChange={(event) => void updateSocial(event.target.checked)} />
          <SwitchTrack/>
        </label>
        <div className="flex items-start gap-3 rounded-lg bg-surface-2 p-4 ring-1 ring-line ring-inset">
          <span className="mt-0.5 text-ink-3"><AppIcon name="lock" size={16}/></span>
          <div className="grid min-w-0 gap-2"><strong className="text-[13px] font-semibold text-ink">Thông báo bắt buộc luôn được giữ</strong>
            <p className="flex flex-wrap gap-1.5">{preferences.mandatory_notifications.map((item) => <Badge key={item} dot={false}>{mandatoryLabels[item] ?? item}</Badge>)}</p>
          </div>
        </div>
      </Card>
      <Card title="Trạng thái bảo mật" description="Dữ liệu từ account và employment gate của server." actions={<span className="grid size-8 place-items-center rounded-lg bg-surface-2 text-ink-2 ring-1 ring-line ring-inset"><AppIcon name="settings" size={16}/></span>} flush>
        <dl className="divide-y divide-line">
          {security.map(([label, value, tone]) => <div key={label} className="flex items-center justify-between gap-4 px-5 py-3.5"><dt className="text-[13px] text-ink-2">{label}</dt><dd className="m-0">{tone === 'neutral' ? <span className="text-sm font-medium text-ink">{value}</span> : <Badge tone={tone}>{value}</Badge>}</dd></div>)}
        </dl>
        <p className="flex items-start gap-2 border-t border-line bg-surface-2 px-5 py-3 text-xs text-ink-3"><AppIcon name="shield" size={14}/>Identity Provider production vẫn chưa được chọn. Trang này không tự tạo quản lý phiên SSO hoặc MFA.</p>
      </Card>
    </div>
  </section>
}
