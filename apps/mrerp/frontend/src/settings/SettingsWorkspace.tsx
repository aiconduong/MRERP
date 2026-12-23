import { useEffect, useState } from 'react'
import { api } from '../api'
import type { Push } from '../push/push'
import { PushSettings } from '../push/PushSettings'
import type { PersonalPreferences } from '../types'
import { Badge, Card, EmptyState, Notice, Skeleton, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import { SwitchTrack, switchInput } from './ui'

export function SettingsWorkspace({ push }: { push: Push }) {
  const [preferences, setPreferences] = useState<PersonalPreferences | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.preferences().then(setPreferences).catch((reason) => setError(reason instanceof Error ? reason.message : 'Không tải được cài đặt.')).finally(() => setLoading(false))
  }, [])

  async function updateSocial(enabled: boolean) {
    if (!preferences) return
    const previous = preferences
    setSaving(true)
    setError('')
    setPreferences({ ...preferences, social_notifications_enabled: enabled })
    try {
      setPreferences(await api.updatePreferences(enabled))
    } catch (reason) {
      setPreferences(previous)
      setError(reason instanceof Error ? reason.message : 'Không lưu được cài đặt.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div className="tw grid gap-5" role="status" aria-busy="true"><span className="sr-only">Đang tải Cài đặt…</span>
    <div className="grid gap-5 lg:grid-cols-2">{[0, 1].map((key) => <div key={key} className={cx(surface, 'grid gap-3 p-5')}><Skeleton className="h-4 w-40"/><Skeleton className="h-3 w-64 max-w-full"/><Skeleton className="mt-2 h-14 w-full"/><Skeleton className="h-14 w-full"/></div>)}</div>
  </div>
  if (!preferences) return <div className="tw"><div className={surface}><EmptyState icon="settings" title="Chưa tải được cài đặt" description={<span role="alert">{error}</span>}/></div></div>

  const security: [string, string, string][] = [
    ['Đăng nhập', preferences.account_active ? 'Đang hoạt động' : 'Đã khóa', preferences.account_active ? 'active' : 'locked'],
    ['Trạng thái công việc', preferences.employment_status_label, 'neutral'],
    ['Mật khẩu', preferences.must_change_password ? 'Cần đổi mật khẩu' : 'Bình thường', preferences.must_change_password ? 'probation' : 'active'],
  ]

  return <section className="tw grid gap-5 pb-12" aria-busy={saving}>
    {error && <Notice tone="danger">{error}</Notice>}
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <PushSettings push={push}/>
      <Card title="Thông báo trong ERP" flush>
        <label className="relative flex items-center justify-between gap-4 px-5 py-3.5">
          <span className="text-sm text-ink">Bảng tin, tặng sao</span>
          <input className={switchInput} aria-label="Bảng tin, tặng sao trong ERP" type="checkbox" checked={preferences.social_notifications_enabled} disabled={saving} onChange={(event) => void updateSocial(event.target.checked)} />
          <SwitchTrack/>
        </label>
      </Card>
      <Card title="Tài khoản" flush>
        <dl className="divide-y divide-line">
          {security.map(([label, value, tone]) => <div key={label} className="flex items-center justify-between gap-4 px-5 py-3.5"><dt className="text-[13px] text-ink-2">{label}</dt><dd className="m-0">{tone === 'neutral' ? <span className="text-sm font-medium text-ink">{value}</span> : <Badge tone={tone}>{value}</Badge>}</dd></div>)}
        </dl>
      </Card>
    </div>
  </section>
}
