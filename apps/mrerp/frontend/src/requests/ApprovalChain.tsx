import { AppIcon } from '../components/AppIcon'
import type { ApprovalRequestDetail } from '../types'
import { clock } from './format'

const ACTION = { approve: 'Đồng ý', reject: 'Từ chối', skip: 'Bỏ qua', resubmit: 'Bổ sung và trình lại', cancel: 'Huỷ yêu cầu', refuse: 'Không duyệt' }

/** How long ago, in plain words: "15 phút", "3 giờ", "2 ngày". */
function waited(since: string) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(since).getTime()) / 60000))
  if (minutes < 60) return `${Math.max(1, minutes)} phút`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} giờ`
  return `${Math.round(minutes / 1440)} ngày`
}

type Row = { step: number; label: string; state: 'done' | 'bad' | 'skip' | 'now' | 'later'; who: string; when?: string; note?: string }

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
        const how = log.via === 'assistant' ? ' · duyệt thay Thủ quỹ' : log.via === 'ceo_assistant' ? ' · Trợ lý duyệt thay CEO' : log.via === 'delegation' ? ' · theo uỷ quyền CEO' : ''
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

  return <div className="rq-flow">
    <div className="rq-flow-head">
      <div className="rq-flow-bar" aria-hidden="true">{item.step_labels.map((_, step) => <span key={step} className={segment(step)}/>)}</div>
      <p>{open
        ? <><strong>Bước {item.current_step + 1}/{total}</strong>{item.step_started_at && <span>đã chờ {waited(item.step_started_at)}</span>}</>
        : <><strong>{item.status_label}</strong>{item.closed_at && <span>{clock(item.closed_at)}</span>}</>}</p>
    </div>
    {rounds.map(round => {
      const logs = item.decisions.filter(d => d.round === round)
      const resend = logs.find(d => d.action === 'resubmit')
      return <section key={round} aria-label={`Lần trình ${round}`}>
        {item.round > 1 && <h4>Lần trình {round}</h4>}
        <ol>
          {resend && <li className="rq-flow-row done"><span className="rq-flow-mk"><AppIcon name="returned" size={12}/></span>
            <div><strong>Trình lại</strong><small>{resend.actor?.name}</small>{resend.note && <p>{resend.note}</p>}</div><time>{clock(resend.created_at)}</time></li>}
          {rowsOf(round).map(row => <li key={row.step} className={`rq-flow-row ${row.state}`} aria-current={row.state === 'now' ? 'step' : undefined}>
            <span className="rq-flow-mk">{row.state === 'done' ? <AppIcon name="check" size={12}/> : row.state === 'bad' ? <AppIcon name="close" size={12}/> : row.state === 'skip' ? '' : row.step + 1}</span>
            <div><strong>{row.label}</strong><small>{row.state === 'skip' ? `Bỏ qua · ${row.who}` : row.who}</small>{row.note && <p>{row.note}</p>}</div>
            {row.when ? <time>{row.when}</time> : row.state === 'now' ? <em>Đang chờ</em> : null}
          </li>)}
        </ol>
      </section>
    })}
  </div>
}
