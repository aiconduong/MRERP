import type { ApprovalFormOptions, ApprovalKind, ApprovalPerson, ApprovalSigner } from '../types'
import { KINDS, money } from './format'

export type PlannedStep = { key: string; label: string; people: ApprovalPerson[]; skip: string | null }
export type Plan = { steps: PlannedStep[]; why: string; missing: string[] }

const SIGNER_STEP: Record<ApprovalSigner, string> = { ceo: 'ceo', director: 'boss' }
export const isMoneyKind = (kind: ApprovalKind) => KINDS.some(k => k.value === kind && k.group === 'money')

/** The path a request would take, from the routes and limits the server gives this creator (ADR-0205). */
export function planRoute(options: ApprovalFormOptions, { kind, amount, paid, signer }: { kind: ApprovalKind; amount: number; paid: boolean; signer: ApprovalSigner | null }): Plan {
  const buy = isMoneyKind(kind)
  const limit = options.limits?.[kind] ?? 0
  const within = buy && amount > 0 && amount <= limit
  // Thiết bị is paid by HCNS, except when Sếp duyệt or the CEO, who choose the fund, create it: then by its keeper (ADR-0203).
  const payer = kind === 'buy_device' && !options.create_fund_choices?.buy_device ? 'HCNS' : 'Người giữ quỹ'
  const steps = (options.routes[kind] ?? [])
    .filter(s => !s.skipped && (buy || (signer !== null && s.key === SIGNER_STEP[signer])))
    .map(s => ({
      key: s.key, people: s.people,
      label: s.key === 'hr_pay' && paid ? `${payer} trả lại tiền, up bill` : s.label,
      skip: s.key === 'boss' && within ? `Bỏ qua: trong mốc ${money(limit)}` : null,
    }))
  const live = new Set(steps.filter(s => !s.skip).map(s => s.key))
  const missing = [...new Set((options.missing_steps_by_kind?.[kind] ?? []).filter(s => live.has(s.key)).map(s => s.text))]
  return { steps, missing, why: why() }

  function why() {
    if (!buy) return 'Không có tiền đi ra nên chỉ một người duyệt.'
    // Whoever cannot pick Sếp duyệt as signer is Sếp duyệt; the CEO's own purchase is told to them too.
    if (steps.every(s => s.key === 'hr_pay')) return options.signer_options?.includes('director') ? 'Không cần duyệt. Sếp và kế toán được báo.' : 'Không cần duyệt. Kế toán được báo.'
    if (!steps.some(s => s.key === 'boss')) return ''
    if (!limit) return 'Loại này không xét mốc, luôn lên Sếp duyệt.'
    if (!amount) return `Mốc của bạn là ${money(limit)}.`
    return within ? `${money(amount)} trong mốc ${money(limit)}. Sếp và kế toán được báo.` : `${money(amount)} vượt mốc ${money(limit)} nên lên Sếp duyệt.`
  }
}
