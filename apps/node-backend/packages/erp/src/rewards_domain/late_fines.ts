// ADR-0171 (user 19/12/2026): the late fines of a month go straight into "Quỹ trà sữa" (the one fund marked
// takes_late_fines), and only that fund, on the 1st of the next month. Late 1 and 2 of a month are free, late 3 costs
// 80.000đ and each next one doubles up to late 10; from late 11 on each one costs what late 10 costs. Every late day
// counts, with or without an approved "Đến muộn" request. The list of a month is frozen when it is added, so a day
// corrected later never changes money already in the fund. Nothing here touches pay.
import { randomUUID } from 'node:crypto'
import { atomic, currentDb, defineView, drfDateTime, validationError } from '@mrerp/core'
import { LADDER, LATE_FINE_START, fine_for } from '../clock_domain/late_fine.js'
import { lateCounts, vnParts } from '../clock_domain/views.js'
import { post_fund_entry } from './fund_ledger.js'
import { fund_manager } from './funds.js'

export { LADDER, LATE_FINE_START, fine_for }
const FUND_MAX = 999_999_999_999

type Fined = { uuid: string; employee_code: string; display_name: string; team_name: string | null; late: number; fine: number }
const next_month = (m: string) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}` }
const num = (code: string) => Number(/(\d+)$/.exec(code)?.[1] ?? Number.MAX_SAFE_INTEGER)

async function fined(month: string, today: string): Promise<Fined[]> {
  return (await lateCounts(month, today)).map(p => ({ ...p, fine: fine_for(p.late) })).filter(p => p.fine > 0)
    .sort((a, b) => b.fine - a.fine || num(a.employee_code) - num(b.employee_code))
}
const FUND = 'SELECT uuid, name, amount FROM rewards_domain_fund WHERE takes_late_fines AND deleted_at IS NULL'

/** Adds every finished month not added yet, oldest first. Safe to call any number of times, from any process. */
export async function post_due_late_fines(today: string = vnParts(new Date()).date): Promise<void> {
  const current = today.slice(0, 7)
  if (current <= LATE_FINE_START) return
  const done = new Set((await currentDb().query<{ month: string }>('SELECT month FROM rewards_domain_latefinepost')).rows.map(r => r.month))
  for (let month = LATE_FINE_START; month < current; month = next_month(month)) {
    if (done.has(month)) continue
    await atomic(async () => {
      const db = currentDb()
      const fund = (await db.query<{ uuid: string; name: string; amount: string | number }>(`${FUND} FOR UPDATE`)).rows[0]
      if (!fund) return // no Quỹ trà sữa right now: the month waits
      const people = await fined(month, today), total = people.reduce((sum, p) => sum + p.fine, 0)
      const put = await db.query('INSERT INTO rewards_domain_latefinepost (month, fund_id, total, people, posted_at) VALUES ($1, $2, $3, $4, now()) ON CONFLICT (month) DO NOTHING RETURNING month',
        [month, fund.uuid, total, JSON.stringify(people)])
      if (!put.rows.length) return
      const delta = Math.min(total, FUND_MAX - Number(fund.amount))
      if (delta > 0) {
        const [y, m] = month.split('-')
        await post_fund_entry({ fund_uuid: fund.uuid, delta, kind: 'late_fines', note: `Phạt đi muộn tháng ${m}/${y}`, actor_id: null })
      }
      await db.query(`INSERT INTO people_domain_auditevent (uuid, actor_id, action, target_type, target_uuid, changes, correlation_id, created_at)
        VALUES ($1, NULL, 'rewards.fund.late_fines_added', 'RewardFund', $2, $3, $4, now())`,
        [randomUUID(), fund.uuid, JSON.stringify({ month, total, people: people.length }), randomUUID()])
    })
  }
}

export const LateFinesView = defineView({
  async get(request) {
    await fund_manager(request, 'rewards')
    const today = vnParts(new Date()).date, month = String(request.query.month ?? today.slice(0, 7))
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < LATE_FINE_START || month > today.slice(0, 7)) throw validationError({ month: 'Tháng không hợp lệ.' })
    await post_due_late_fines(today)
    const db = currentDb(), base = { month, start: LATE_FINE_START, post_on: `${next_month(month)}-01`, ladder: LADDER }
    const post = (await db.query<{ fund_id: string; name: string; total: string; people: Fined[]; posted_at: string }>(
      'SELECT p.fund_id, f.name, p.total, p.people, p.posted_at FROM rewards_domain_latefinepost p JOIN rewards_domain_fund f ON f.uuid = p.fund_id WHERE p.month = $1', [month])).rows[0]
    if (post) return { ...base, fund_uuid: post.fund_id, fund_name: post.name, posted_at: drfDateTime(post.posted_at), total: Number(post.total), people: post.people }
    const fund = (await db.query<{ uuid: string; name: string }>(FUND)).rows[0], people = await fined(month, today)
    return { ...base, fund_uuid: fund?.uuid ?? null, fund_name: fund?.name ?? null, posted_at: null, total: people.reduce((sum, p) => sum + p.fine, 0), people }
  },
})
