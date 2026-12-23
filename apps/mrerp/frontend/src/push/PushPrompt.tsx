import { AppIcon } from '../components/AppIcon'
import { Button, surface } from '../ui/kit'
import { cx } from '../ui/tw'
import type { Push } from './push'

/** On a phone that can get notifications and has not been switched on yet; "Để sau" hides it for a week. */
export function PushPrompt({ push }: { push: Push }) {
  if (push.state !== 'off' || push.later) return null
  return <section aria-label="Bật thông báo" className={cx('tw', surface, 'mb-4 flex items-center gap-3 p-4')}>
    <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-transparent text-primary" aria-hidden="true"><AppIcon name="bell" size={18}/></span>
    <div className="grid min-w-0 flex-1 gap-2.5">
      <strong className="text-sm font-semibold text-ink">Nhận thông báo trên điện thoại này</strong>
      {push.error && <span role="alert" className="text-[13px] text-danger">{push.error}</span>}
      <div className="flex gap-2"><Button variant="primary" disabled={push.busy} onClick={() => void push.enable()}>Bật thông báo</Button><Button variant="ghost" disabled={push.busy} onClick={push.postpone}>Để sau</Button></div>
    </div>
  </section>
}
