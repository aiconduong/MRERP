import { isIos } from '../clock/api'
import { SwitchTrack, switchInput } from '../settings/ui'
import { Card } from '../ui/kit'
import { cx } from '../ui/tw'
import type { Push } from './push'

/** What a person may be told about on the phone; the bell in the ERP always keeps everything. */
export const pushGroups = [
  ['requests', 'Nghỉ phép, yêu cầu'], ['clock', 'Chấm công'], ['work', 'Task, lịch, báo cáo'], ['feed', 'Bảng tin, tặng sao'], ['docs', 'Tài liệu, ghi chú'],
] as const
export type PushGroup = typeof pushGroups[number][0]

function Row({ label, hint, checked, disabled, strong, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; strong?: boolean; onChange: (on: boolean) => void }) {
  return <label className={cx('relative flex items-center justify-between gap-4 px-5 py-3.5', disabled && !hint && 'opacity-50')}>
    <span className="grid min-w-0 gap-0.5"><span className={cx('text-sm text-ink', strong && 'font-semibold')}>{label}</span>{hint && <small className="text-[13px] text-ink-2">{hint}</small>}</span>
    <input className={switchInput} type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)}/>
    <SwitchTrack/>
  </label>
}

export function PushSettings({ push }: { push: Push }) {
  if (push.state === 'loading') return null
  const why = push.state === 'blocked' ? (isIos() ? 'Đang bị chặn. Mở Cài đặt iPhone → Thông báo → MR ECOM' : 'Đang bị chặn. Mở Cài đặt điện thoại → Thông báo → MR ECOM hoặc Chrome')
    : push.state === 'homescreen' ? 'Mở ERP từ biểu tượng ngoài màn hình chính để bật'
      : push.state === 'unsupported' ? (isIos() ? 'Cần iOS 16.4 trở lên' : 'Mở ERP bằng Chrome để bật') : undefined
  return <Card title="Thông báo trên điện thoại" flush>
    <div className="divide-y divide-line">
      <Row label="Điện thoại này" strong hint={push.error || why} checked={push.state === 'on'} disabled={push.busy || !!why} onChange={(on) => void (on ? push.enable() : push.disable())}/>
      {pushGroups.map(([key, label]) => <Row key={key} label={label} checked={push.groups.includes(key)} disabled={push.busy || push.state !== 'on'} onChange={(on) => void push.setGroup(key, on)}/>)}
    </div>
  </Card>
}
