import type { ReactNode } from 'react'
import { AppIcon } from '../components/AppIcon'
import type { ApprovalRequestDetail } from '../types'
import { cx } from '../ui/tw'
import { clock } from './format'

const ACTION = { approve: 'Đồng ý', reject: 'Từ chối', skip: 'Bỏ qua', resubmit: 'Bổ sung và trình lại', cancel: 'Huỷ yêu cầu', refuse: 'Không duyệt' }

/** How long ago, in plain words: "15 phút", "3 giờ", "2 ngày". */
function waited(since: string) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(since).getTime()) / 60000))
  if (minutes < 60) return `${Math.max(1, minutes)} phút`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} giờ`
  return `${Math.round(minutes / 1440)} ngày`
}

type State = 'done' | 'bad' | 'skip' | 'now' | 'later'
type Row = { step: number; label: string; state: State; who: string; when?: string; note?: string }

const MARK: Record<State, string> = {
  done: 'border-primary bg-primary text-white',
  bad: 'border-danger bg-danger text-white',
  now: 'border-primary bg-surface text-primary ring-4 ring-primary/15',
  skip: 'border-dashed border-line-2 bg-surface-2 text-ink-3',
  later: 'border-line-2 bg-surface text-ink-3',
}
const BAR: Record<string, string> = { done: 'bg-primary', now: 'bg-primary/40 animate-pulse', skip: 'bg-[repeating-linear-gradient(90deg,var(--color-line-2)_0_3px,transparent_3px_6px)]', '': 'bg-line' }

/** The approval path: where the request is now, then every step with who decided or who will. */
export function ApprovalChain({ item }: { item: ApprovalRequestDetail }) {
  const open = item.status === 'in_review'
  const total = item.step_labels.length
  const rounds = Array.from({ length: item.round }, (_, i) => i + 1)

  function rowsOf(round: number): Row[] {
    const logs = item.decisions.filter(d => d.round === round)
    const resend = logs.find(d => d.action === 'resubmit')
    const from = resend ? resend.step : 0
    const current = round === item.round
    const rows: Row[] = []
    item.step_labels.forEach((label, step) => {
      if (step < from) return
      const log = logs.find(d => d.step === step && d.action !== 'resubmit')
      if (log) {
        const how = log.via === 'assistant' ? ' · duyệt thay Thủ quỹ' : log.via === 'ceo_assistant' ? ' · Trợ lý duyệt thay CEO' : log.via === 'delegation' ? ' · theo uỷ quyền CEO' : log.via === 'stand_in' ? ' · duyệt thay' : ''
        if (log.action === 'skip') rows.push({ step, label, state: 'skip', who: log.note || 'Bỏ qua' })
        else rows.push({ step, label, state: log.action === 'approve' ? 'done' : 'bad', when: clock(log.created_at), note: log.note || undefined,
          who: `${log.action === 'approve' ? '' : `${log.action === 'reject' && item.kind === 'payment' ? 'Yêu cầu bổ sung' : ACTION[log.action]} · `}${log.actor?.name ?? ''}${how}` })
        return
      }
      if (!current || !open || step < item.current_step) return
      if (step === item.current_step) { rows.push({ step, label, state: 'now', who: item.actors.map(a => a.name).join(' hoặc ') || 'Chưa có người duyệt' }); return }
      const skip = item.step_skips?.[step]
      if (skip) rows.push({ step, label, state: 'skip', who: skip })
      else rows.push({ step, label, state: 'later', who: item.step_actors?.[step]?.map(a => a.name).join(' hoặc ') || 'Chưa có người duyệt' })
    })
    return rows
  }

  const latest = item.decisions.filter(d => d.round === item.round && d.action !== 'resubmit')
  const doneSteps = new Set(latest.map(d => d.step))
  const skipped = new Set([...latest.filter(d => d.action === 'skip').map(d => d.step), ...(item.step_skips ?? []).flatMap((s, i) => s ? [i] : [])])
  const segment = (step: number) => skipped.has(step) ? 'skip'
    : item.status === 'approved' ? 'done'
    : open && step === item.current_step ? 'now'
      : doneSteps.has(step) || (open && step < item.current_step) ? 'done' : ''

  return <div className="grid gap-3">
    <div className="grid gap-2">
      <div className="grid auto-cols-fr grid-flow-col gap-1" aria-hidden="true">{item.step_labels.map((_, step) => <span key={step} className={cx('h-1.5 rounded-full', BAR[segment(step)])}/>)}</div>
      <p className="flex items-baseline justify-between gap-3 text-xs text-ink-3">{open
        ? <><strong className="text-sm font-semibold text-ink tabular-nums">Bước {item.current_step + 1}/{total}</strong>{item.step_started_at && <span className="tabular-nums">đã chờ {waited(item.step_started_at)}</span>}</>
        : <><strong className="text-sm font-semibold text-ink">{item.status_label}</strong>{item.closed_at && <span className="tabular-nums">{clock(item.closed_at)}</span>}</>}</p>
    </div>
    {rounds.map(round => {
      const logs = item.decisions.filter(d => d.round === round)
      const resend = logs.find(d => d.action === 'resubmit')
      return <section key={round} aria-label={`Lần trình ${round}`}>
        {item.round > 1 && <h4 className="mt-1 mb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Lần trình {round}</h4>}
        <ol className="grid">
          {resend && <Step state="done" mark={<AppIcon name="returned" size={12}/>} label="Trình lại" who={resend.actor?.name ?? ''} note={resend.note || undefined} when={clock(resend.created_at)}/>}
          {rowsOf(round).map(row => <Step key={row.step} state={row.state} label={row.label} note={row.note} when={row.when}
            mark={row.state === 'done' ? <AppIcon name="check" size={12}/> : row.state === 'bad' ? <AppIcon name="close" size={12}/> : row.state === 'skip' ? '' : row.step + 1}
            who={row.state === 'skip' ? `Bỏ qua · ${row.who}` : row.who}/>)}
        </ol>
      </section>
    })}
  </div>
}

function Step({ state, mark, label, who, note, when }: { state: State; mark: ReactNode; label: string; who: string; note?: string; when?: string }) {
  return <li aria-current={state === 'now' ? 'step' : undefined} className={cx('group/step relative grid grid-cols-[22px_minmax(0,1fr)_auto] items-start gap-x-3 rounded-lg px-2 py-2', state === 'now' && 'bg-primary-transparent')}>
    <i aria-hidden="true" className={cx('absolute top-[30px] -bottom-2 left-[18px] w-px group-last/step:hidden', state === 'done' ? 'bg-primary/50' : 'bg-line')}/>
    <span className={cx('relative z-[1] grid size-[22px] place-items-center rounded-full border text-[11px] font-semibold tabular-nums', MARK[state])}>{mark}</span>
    <div className="min-w-0">
      <strong className={cx('block text-[13px] leading-snug', state === 'skip' ? 'font-medium text-ink-3' : 'font-semibold text-ink')}>{label}</strong>
      <small className={cx('mt-0.5 block text-xs leading-snug [overflow-wrap:anywhere]', state === 'now' ? 'font-medium text-ink-2' : 'text-ink-3')}>{who}</small>
      {note && <p className="mt-1.5 rounded-md bg-surface-2 px-2.5 py-1.5 text-xs whitespace-pre-wrap text-ink-2 ring-1 ring-line ring-inset [overflow-wrap:anywhere]">{note}</p>}
    </div>
    {when ? <time className="pt-0.5 text-[11px] whitespace-nowrap text-ink-3 tabular-nums">{when}</time> : state === 'now' ? <em className="pt-0.5 text-[11px] font-semibold whitespace-nowrap text-primary not-italic max-sm:hidden">Đang chờ</em> : null}
  </li>
}
