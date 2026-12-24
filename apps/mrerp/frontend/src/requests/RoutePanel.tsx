import type { ApprovalPerson } from '../types'
import { surface } from '../ui/kit'
import { cx } from '../ui/tw'
import type { Plan } from './route'

const names = (people: ApprovalPerson[]) => people.slice(0, 2).map(p => p.name).join(', ') + (people.length > 2 ? ` +${people.length - 2}` : '')

/** "Đơn này sẽ đi": the steps ahead of the request being written, redrawn as the form changes. */
export function RoutePanel({ plan }: { plan: Plan }) {
  let n = 0
  return <aside aria-labelledby="rq-route-title" aria-live="polite" className={cx(surface, 'grid min-w-0 content-start gap-3.5 px-5 py-[18px] lg:sticky lg:top-20')}>
    <h2 id="rq-route-title" className="text-[15px] font-semibold text-ink">Đơn này sẽ đi</h2>
    {plan.steps.length ? <ol className="grid">
      {plan.steps.map(step => <li key={step.key} className="group/step relative grid grid-cols-[24px_minmax(0,1fr)] gap-2.5 pb-4 last:pb-0">
        <i aria-hidden="true" className="absolute top-6 bottom-0 left-[11px] w-0.5 bg-line group-last/step:hidden"/>
        <span aria-hidden="true" className={cx('grid size-6 place-items-center rounded-full text-xs font-semibold tabular-nums', step.skip ? 'border-2 border-dashed border-line-2 bg-surface' : 'bg-primary text-white')}>{step.skip ? '' : ++n}</span>
        <div className="min-w-0">
          <strong className={cx('block text-sm leading-6', step.skip ? 'font-medium text-ink-3' : 'font-semibold text-ink')}>{step.label}</strong>
          {(step.skip || step.people.length > 0) && <small className="block text-xs text-ink-3 [overflow-wrap:anywhere]">{step.skip ?? names(step.people)}</small>}
        </div>
      </li>)}
    </ol> : <p className="text-[13px] text-ink-3">Chọn người duyệt</p>}
    {plan.why && <p className="border-t border-line pt-3 text-[13px] text-ink-2 tabular-nums">{plan.why}</p>}
  </aside>
}
