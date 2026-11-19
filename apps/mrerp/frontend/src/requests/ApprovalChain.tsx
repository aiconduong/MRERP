import { AppIcon } from '../components/AppIcon'
import type { ApprovalRequestDetail } from '../types'
import { STEP_LABELS, clock } from './format'

const ACTION = { approve: 'Đồng ý', reject: 'Từ chối', skip: 'Bỏ qua', resubmit: 'Bổ sung và trình lại', cancel: 'Huỷ yêu cầu' }

/** The approval path, grouped by submission round, with who decided what and when. */
export function ApprovalChain({ item }: { item: ApprovalRequestDetail }) {
  const rounds = Array.from({ length: item.round }, (_, i) => i + 1)
  return <div className="rq-chain">
    {rounds.map(round => {
      const logs = item.decisions.filter(d => d.round === round)
      const resend = logs.find(d => d.action === 'resubmit')
      const from = resend ? resend.step : 0
      const current = round === item.round
      return <section key={round}>
        <h4>Lần trình {round}{round === 1 ? ` · ${clock(item.sent_at)}` : ''}</h4>
        <ol>
          {resend && <li><span className="rq-mk ok"><AppIcon name="returned" size={12}/></span><div><strong>{resend.actor?.name} bổ sung và trình lại</strong><small>{clock(resend.created_at)}</small>{resend.note && <p>{resend.note}</p>}</div></li>}
          {STEP_LABELS.map((label, step) => {
            if (step < from) return null
            const log = logs.find(d => d.step === step && d.action !== 'resubmit')
            const now = current && item.status === 'in_review' && item.current_step === step
            const later = current && item.status === 'in_review' && step > item.current_step
            if (!log && !now && !later) return null
            const tone = log ? ({ approve: 'ok', reject: 'bad', skip: 'skip', cancel: 'bad' } as Record<string, string>)[log.action] ?? '' : now ? 'now' : ''
            const how = log?.via === 'assistant' ? ' · Kế toán thanh toán duyệt thay Thủ quỹ' : log?.via === 'ceo_assistant' ? ' · Trợ lý duyệt thay CEO' : log?.via === 'delegation' ? ` · theo uỷ quyền CEO ${log.delegation_day?.slice(8, 10)}/${log.delegation_day?.slice(5, 7)}` : ''
            return <li key={step}>
              <span className={`rq-mk ${tone}`}>{log?.action === 'approve' ? <AppIcon name="check" size={12}/> : log?.action === 'reject' ? <AppIcon name="close" size={12}/> : log?.action === 'skip' ? '–' : step + 1}</span>
              <div>
                <strong>{label}</strong>
                <small>{log ? `${ACTION[log.action]} · ${log.actor?.name ?? ''}${log.actor ? ` (${log.actor.code})` : ''}${how} · ${clock(log.created_at)}`
                  : now ? `Đang chờ · ${item.actors.map(a => a.name).join(' hoặc ') || 'chưa có người duyệt'}` : 'Chờ'}</small>
                {log?.note && <p>{log.note}</p>}
              </div>
            </li>
          })}
        </ol>
      </section>
    })}
  </div>
}
