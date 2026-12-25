// Port of rewards_domain/serializers.py: output serializers as row -> JSON functions (same keys, same order) and
// input serializers as validate(data) helpers raising the DRF ValidationError shape.
import { type Errors, MSG, charField, currentDb, drfDateTime, intField, listField, uuidField, validationError } from '@mrerp/core'
import type { Recognition, StarLedgerEntry } from './models.js'
import { StarLedgerEntry_EntryType, choice_display } from './models.js'

/** type(x).__name__ for JSON values. */
export function py_type_name(v: unknown): string {
  if (v === null || v === undefined) return 'NoneType'
  if (Array.isArray(v)) return 'list'
  if (typeof v === 'string') return 'str'
  if (typeof v === 'boolean') return 'bool'
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float'
  return 'dict'
}

/** Serializer.to_internal_value: the payload must be a mapping. */
export function ensure_mapping(data: unknown): Record<string, any> {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw validationError({ non_field_errors: [MSG['Serializer.invalid'].replace('{datatype}', py_type_name(data))] })
  }
  return data as Record<string, any>
}

const raiseIf = (errors: Errors) => { if (Object.keys(errors).length) throw validationError(errors as Record<string, unknown>) }

// ---------------------------------------------------------------- RecognitionSerializer

/** Recognition row joined with the sender (sender_name / sender_code). */
export type RecognitionRow = Recognition & { sender_name?: string; sender_code?: string }

/** RecognitionSerializer(many=True): recipients / recipient_names follow Employee.Meta.ordering (employee_code). */
export async function RecognitionSerializer(rows: Recognition[]): Promise<Record<string, unknown>[]> {
  if (!rows.length) return []
  const db = currentDb()
  const ids = rows.map(r => r.uuid)
  const senders = new Map((await db.query<{ uuid: string; display_name: string; employee_code: string }>(
    'SELECT uuid, display_name, employee_code FROM people_domain_employee WHERE uuid = ANY($1::uuid[])', [[...new Set(rows.map(r => r.sender_id))]])).rows.map(e => [e.uuid, e]))
  const recipients = (await db.query<{ recognition_id: string; uuid: string; display_name: string }>(
    `SELECT rr.recognition_id, e.uuid, e.display_name FROM rewards_domain_recognition_recipients rr
     JOIN people_domain_employee e ON e.uuid = rr.employee_id WHERE rr.recognition_id = ANY($1::uuid[]) ORDER BY e.employee_code`, [ids])).rows
  return rows.map(r => {
    const mine = recipients.filter(x => x.recognition_id === r.uuid)
    const sender = senders.get(r.sender_id)
    return {
      uuid: r.uuid,
      sender: r.sender_id,
      sender_name: sender?.display_name ?? null,
      sender_code: sender?.employee_code ?? null,
      recipients: mine.map(x => x.uuid),
      recipient_names: mine.map(x => x.display_name),
      category: r.category,
      message: r.message,
      created_at: drfDateTime(r.created_at),
    }
  })
}

/** RecognitionCreateSerializer */
export const RecognitionCreateSerializer = {
  validate(raw: unknown): { recipient_uuids: string[]; category: string; message: string } {
    const data = ensure_mapping(raw)
    const errors: Errors = {}
    const recipient_uuids = listField(data, 'recipient_uuids', errors, (v, i, errs) => uuidField({ [i]: v }, String(i), errs) ?? undefined)
    if (recipient_uuids && !errors.recipient_uuids) {
      if (recipient_uuids.length < 1) errors.recipient_uuids = [MSG['ListField.min_length'].replace('{min_length}', '1')]
      else if (recipient_uuids.length > 20) errors.recipient_uuids = [MSG['ListField.max_length'].replace('{max_length}', '20')]
    }
    const category = charField(data, 'category', errors, { minLength: 1, maxLength: 80 })
    const message = charField(data, 'message', errors, { minLength: 1, maxLength: 3000 })
    raiseIf(errors)
    return { recipient_uuids: recipient_uuids!, category: category!, message: message! }
  },
}

// ---------------------------------------------------------------- StarEntrySerializer

/** StarLedgerEntry joined with employee.display_name (employee_name) and actor.employee_profile.display_name (actor_name). */
export type StarEntryRow = StarLedgerEntry & { employee_name: string; actor_name: string | null; gift_message: string | null }

export const STAR_ENTRY_SELECT = `SELECT s.*, e.display_name AS employee_name, ae.display_name AS actor_name, g.message AS gift_message
  FROM rewards_domain_starledgerentry s
  JOIN people_domain_employee e ON e.uuid = s.employee_id
  LEFT JOIN people_domain_employee ae ON ae.identity_user_id = s.actor_id
  LEFT JOIN rewards_domain_stargift g ON g.ledger_id = s.uuid`

export async function star_entry_row(uuid: string): Promise<StarEntryRow> {
  return (await currentDb().query<StarEntryRow>(`${STAR_ENTRY_SELECT} WHERE s.uuid = $1`, [uuid])).rows[0]
}

export function StarEntrySerializer(row: StarEntryRow): Record<string, unknown> {
  // Stars from a colleague: the stored reason and actor name the giver, so neither leaves the server (user 25/12/2026).
  const gift = row.entry_type === 'gift'
  return {
    uuid: row.uuid,
    employee: row.employee_id,
    employee_name: row.employee_name,
    amount: row.amount,
    entry_type: row.entry_type,
    entry_type_label: choice_display(StarLedgerEntry_EntryType, row.entry_type),
    reason: gift ? row.gift_message || 'Được tặng sao' : row.reason,
    actor_name: gift ? null : row.actor_name ?? null,
    created_at: drfDateTime(row.created_at),
  }
}

/** StarEntryCreateSerializer */
export const StarEntryCreateSerializer = {
  validate(raw: unknown): { employee_uuid: string; amount: number; reason: string; idempotency_key?: string } {
    const data = ensure_mapping(raw)
    const errors: Errors = {}
    const employee_uuid = uuidField(data, 'employee_uuid', errors)
    const amount = intField(data, 'amount', errors, { min: -1_000_000, max: 1_000_000 })
    if (!errors.amount && amount === 0) errors.amount = ['Số sao phải khác 0.']
    const reason = charField(data, 'reason', errors, { minLength: 1, maxLength: 500 })
    const idempotency_key = charField(data, 'idempotency_key', errors, { required: false, allowBlank: true, maxLength: 120 })
    raiseIf(errors)
    const out: { employee_uuid: string; amount: number; reason: string; idempotency_key?: string } = { employee_uuid: employee_uuid!, amount: amount!, reason: reason! }
    if (idempotency_key !== undefined && idempotency_key !== null) out.idempotency_key = idempotency_key
    return out
  },
}

// BalanceSerializer {held, balance, ledger}, StarHistoryPageSerializer {count, next, previous, results},
// LeaderboardRowSerializer {rank, employee_uuid, display_name, employee_code, team_name, stars} and
// RewardAudienceMemberSerializer {uuid, employee_code, display_name, team_name} only document the OpenAPI schema;
// the views build those dicts directly.
