// ADR-0186 (23/12/2026): fund income/expense ledger (rewards_domain_fundentry).
// Every change to rewards_domain_fund.amount writes a ledger row in the same transaction; negative balances are allowed.
import { currentDb, defineView, drfDateTime, notFound, now, validationError } from '@mrerp/core'
import { OfficialRequest_code } from '../approval_domain/models.js'
import { fund_viewer } from './funds.js'

export type FundEntryKind = 'opening' | 'manual' | 'late_fines' | 'request_out' | 'advance_in' | 'advance_out'

const AMOUNT_MAX = 999_999_999_999
const PAGE_SIZE = 50
const KIND_LABELS: Record<FundEntryKind, string> = {
  opening: 'Số dư đầu',
  manual: 'Sửa tay',
  late_fines: 'Phạt đi muộn',
  request_out: 'Chi theo yêu cầu',
  advance_in: 'Nhận tạm ứng',
  advance_out: 'Cấp tạm ứng',
}

/** Appends a ledger entry without modifying the fund balance. Call inside the caller's atomic(). */
export async function record_fund_entry(o: {
  fund_uuid: string; delta: number; balance_after: number; kind: FundEntryKind
  note?: string; actor_id?: string | null; request_id?: string | null
}): Promise<void> {
  await currentDb().query(
    `INSERT INTO rewards_domain_fundentry (fund_id, delta, balance_after, kind, note, actor_id, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [o.fund_uuid, o.delta, o.balance_after, o.kind, (o.note ?? '').slice(0, 300), o.actor_id ?? null, o.request_id ?? null],
  )
}

/**
 * Locks the fund row, checks request idempotency, updates amount (allowing negative balances),
 * and appends a ledger entry. Must be called inside the caller's atomic().
 */
export async function post_fund_entry(o: {
  fund_uuid: string; delta: number; kind: FundEntryKind
  note?: string; actor_id?: string | null; request_id?: string | null
}): Promise<{ balance_after: number } | null> {
  const db = currentDb()
  const fund = (await db.query<{ amount: string | number }>(
    'SELECT amount FROM rewards_domain_fund WHERE uuid = $1 AND deleted_at IS NULL FOR UPDATE',
    [o.fund_uuid],
  )).rows[0]
  if (!fund) throw notFound()
  if (o.delta === 0) return null
  if (o.request_id) {
    const dup = await db.query(
      'SELECT 1 FROM rewards_domain_fundentry WHERE request_id = $1 AND fund_id = $2 AND kind = $3 LIMIT 1',
      [o.request_id, o.fund_uuid, o.kind],
    )
    if (dup.rows.length) return null
  }
  const balance_after = Number(fund.amount) + o.delta
  if (!Number.isSafeInteger(balance_after) || balance_after < -AMOUNT_MAX || balance_after > AMOUNT_MAX) {
    throw validationError('Số dư quỹ vượt quá giới hạn cho phép.')
  }
  if (o.actor_id) {
    await db.query(
      'UPDATE rewards_domain_fund SET amount = $2, updated_at = $3, updated_by_id = $4 WHERE uuid = $1',
      [o.fund_uuid, balance_after, now(), o.actor_id],
    )
  } else {
    await db.query(
      'UPDATE rewards_domain_fund SET amount = $2, updated_at = $3 WHERE uuid = $1',
      [o.fund_uuid, balance_after, now()],
    )
  }
  await record_fund_entry({ ...o, balance_after })
  return { balance_after }
}

interface EntryRow {
  id: string | number
  created_at: string
  delta: string | number
  balance_after: string | number
  kind: FundEntryKind
  note: string
  actor_name: string | null
  request_number: number | null
}

/** GET /api/v1/rewards/funds/<uuid>/entries/?before=<id> */
export const FundEntriesView = defineView({
  async get(request) {
    const uuid = request.params.uuid
    await fund_viewer(request, uuid)
    const db = currentDb()
    const exists = (await db.query('SELECT 1 FROM rewards_domain_fund WHERE uuid = $1 AND deleted_at IS NULL', [uuid])).rows.length > 0
    if (!exists) throw notFound()

    let before: number | null = null
    if (request.query.before !== undefined && request.query.before !== '') {
      const raw = String(request.query.before)
      if (!/^[1-9]\d*$/.test(raw)) throw validationError({ before: 'Tham số before phải là số nguyên dương.' })
      before = Number(raw)
      if (!Number.isSafeInteger(before) || before <= 0) throw validationError({ before: 'Tham số before không hợp lệ.' })
    }

    const params: unknown[] = [uuid]
    const beforeClause = before !== null ? (params.push(before), ` AND e.id < $${params.length}`) : ''
    const rows = (await db.query<EntryRow>(
      `SELECT e.id, e.created_at, e.delta, e.balance_after, e.kind, e.note,
              a.display_name AS actor_name, r.number AS request_number
         FROM rewards_domain_fundentry e
         LEFT JOIN people_domain_employee a ON a.uuid = e.actor_id
         LEFT JOIN approval_domain_officialrequest r ON r.uuid = e.request_id
        WHERE e.fund_id = $1${beforeClause}
        ORDER BY e.id DESC
        LIMIT ${PAGE_SIZE + 1}`,
      params,
    )).rows

    const hasMore = rows.length > PAGE_SIZE
    const page = hasMore ? rows.slice(0, PAGE_SIZE) : rows
    const entries = page.map(r => ({
      id: Number(r.id),
      created_at: drfDateTime(r.created_at),
      delta: Number(r.delta),
      balance_after: Number(r.balance_after),
      kind: r.kind,
      kind_label: KIND_LABELS[r.kind] ?? r.kind,
      note: r.note,
      actor_name: r.actor_name ?? '',
      request_code: r.request_number != null ? OfficialRequest_code({ number: r.request_number }) : null,
    }))
    return {
      entries,
      next: hasMore ? entries[entries.length - 1].id : null,
    }
  },
})
