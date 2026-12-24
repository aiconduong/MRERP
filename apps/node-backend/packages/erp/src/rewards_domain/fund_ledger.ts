// ADR-0186 (23/12/2026): fund income/expense ledger (rewards_domain_fundentry).
// Every change to rewards_domain_fund.amount goes through post_fund_entry, which writes a ledger row in the same transaction.
// ADR-0199 (24/12/2026): only the root fund may go below 0. A fund already below 0 still takes money in.
import { currentDb, defineView, drfDateTime, notFound, now, validationError } from '@mrerp/core'
import { OfficialRequest_code } from '../approval_domain/models.js'
import { FileNotFoundError, type StoredFile, protected_file_response } from '../config/file_storage.js'
import { fund_viewer } from './funds.js'

export type FundEntryKind = 'opening' | 'manual' | 'late_fines' | 'request_out' | 'advance_in' | 'advance_out'
  | 'transfer_out' | 'transfer_in' | 'adjust'

const AMOUNT_MAX = 999_999_999_999
const PAGE_SIZE = 50
const KIND_LABELS: Record<FundEntryKind, string> = {
  opening: 'Số dư đầu',
  manual: 'Sửa tay',
  late_fines: 'Phạt đi muộn',
  request_out: 'Chi theo yêu cầu',
  advance_in: 'Nhận tạm ứng',
  advance_out: 'Cấp tạm ứng',
  transfer_out: 'Chuyển đi',
  transfer_in: 'Nhận chuyển',
  adjust: 'Điều chỉnh',
}

/**
 * Locks the fund row, checks request idempotency, updates amount and appends a ledger entry.
 * Taking money out may not leave a fund below 0, except the root fund and late-fine corrections.
 * Must be called inside the caller's atomic().
 */
export async function post_fund_entry(o: {
  fund_uuid: string; delta: number; kind: FundEntryKind
  note?: string; actor_id?: string | null; request_id?: string | null; evidence?: StoredFile
}): Promise<{ balance_after: number } | null> {
  const db = currentDb()
  const fund = (await db.query<{ amount: string | number; role: string }>(
    'SELECT amount, role FROM rewards_domain_fund WHERE uuid = $1 AND deleted_at IS NULL FOR UPDATE',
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
  if (o.delta < 0 && balance_after < 0 && fund.role !== 'root' && o.kind !== 'late_fines') {
    throw validationError('Quỹ không đủ số dư.')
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
  await db.query(
    `INSERT INTO rewards_domain_fundentry (fund_id, delta, balance_after, kind, note, actor_id, request_id, evidence_storage_key, evidence_content_type)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [o.fund_uuid, o.delta, balance_after, o.kind, (o.note ?? '').slice(0, 300), o.actor_id ?? null, o.request_id ?? null,
      o.evidence?.storage_key ?? '', o.evidence?.content_type ?? ''],
  )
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
  has_evidence: boolean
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
      `SELECT e.id, e.created_at, e.delta, e.balance_after, e.kind, e.note, e.evidence_storage_key <> '' AS has_evidence,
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
      evidence_url: r.has_evidence ? `/api/v1/rewards/funds/${uuid}/entries/${r.id}/evidence/` : null,
    }))
    return {
      entries,
      next: hasMore ? entries[entries.length - 1].id : null,
    }
  },
})

/** GET /api/v1/rewards/funds/<uuid>/entries/<id>/evidence/: whoever reads the ledger reads its files. */
export const FundEntryEvidenceView = defineView({
  async get(request) {
    const { uuid, id } = request.params
    await fund_viewer(request, uuid)
    if (!Number.isSafeInteger(Number(id))) throw notFound()
    const row = (await currentDb().query<{ evidence_storage_key: string; evidence_content_type: string }>(
      `SELECT e.evidence_storage_key, e.evidence_content_type FROM rewards_domain_fundentry e
         JOIN rewards_domain_fund f ON f.uuid = e.fund_id AND f.deleted_at IS NULL
        WHERE e.id = $1 AND e.fund_id = $2 AND e.evidence_storage_key <> ''`, [id, uuid])).rows[0]
    if (!row) throw notFound()
    const key = row.evidence_storage_key
    try { return await protected_file_response(key, `chung-tu-${id}${key.slice(key.lastIndexOf('.'))}`, row.evidence_content_type) }
    catch (e) { if (e instanceof FileNotFoundError) throw notFound(); throw e }
  },
})
