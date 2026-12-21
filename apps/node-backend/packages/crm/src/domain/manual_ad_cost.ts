// crm_domain/manual_ad_cost.py — ADR-0112 (user 28/11/2026): ad costs typed on the Quảng cáo table, counted in the
// person's CPQC.
//
// Leader (and CEO) of the Team: add for anyone in the Team, edit/delete every typed row of the Team.
// Ads staff of the Team: add only for themselves, edit/delete only rows they created. Everyone else reads only.
import { own_teams } from './people_teams.js'
import { randomUUID } from 'node:crypto'
import { type Ctx, atomic, currentDb, defineView, localDate, noContent, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { PyDecimal, PyInvalidOperation, pyFloatStr } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { createAudit, fromIsoDate, pyLen, pyOr, pyStr, pyStrUtc, pyTruthy } from '../../../core/src/extra/crm-facebook-helpers.js'
import { window } from './history_access.js'
import { ManualAdCost_NOTES } from './models.js'

/** 100 tỷ in any currency: a typing slip, not a cost */
export const MAX_AMOUNT = PyDecimal.of('100000000000')

/** A ManualAdCost row; Decimal fields are DB text or PyDecimal (values just validated, as Python keeps them in memory). */
export type ManualRow = Record<string, any>

const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** str() of a JSON number/value as Python would print the parsed value. */
function pyValueStr(v: unknown): string {
  if (typeof v === 'number' && !Number.isInteger(v)) return pyFloatStr(v)
  if (v instanceof PyDecimal) return v.toString()
  return pyStr(v)
}

/** format(Decimal, 'f') */
const fmt = (v: unknown): string => (v instanceof PyDecimal ? v : PyDecimal.of(String(v))).toFixedPy()

/** ' '.join(str(x).split())  */
const squash = (s: string) => s.split(/\s+/u).filter(Boolean).join(' ')

export function _team_ids(ctx: any, key: string): Set<string> {
  return new Set<string>((ctx?.[key] || []).map((t: any) => String(t['uuid'])))
}

/** 'manage' (Leader/CEO), 'own' (Ads staff of the Team) or null (read only). */
export function access(ctx: any, team: unknown): 'manage' | 'own' | null {
  const t = String(team)
  if (!_team_ids(ctx, 'teams').has(t) || !_team_ids(ctx, 'write_teams').has(t)) return null
  if (['ceo', 'leader'].includes(ctx?.role)) return 'manage'
  if (ctx?.role === 'ads' && own_teams(ctx).includes(t)) return 'own'
  return null
}

export function team_people(ctx: any, team: unknown): Map<string, any> {
  const staff: any[] = [...('performance_employees' in ctx ? ctx.performance_employees : (ctx.employees ?? []))]
  const out = new Map<string, any>()
  for (const e of staff) if (pyStr(e?.team_uuid) === String(team)) out.set(String(e['uuid']), e)
  return out
}

export function can_change(ctx: any, row: ManualRow): boolean {
  const level = access(ctx, row.team_uuid)
  if (level === 'manage') return true
  return level === 'own' && String(row.created_by) === String(ctx['employee_uuid'])
}

/** ManualAdCost.objects.filter(team_uuid=team, date__range=(start, end), deleted_at__isnull=True) as SQL + params. */
export function rows_for(team: string, start: string, end: string): { sql: string; params: unknown[] } {
  return { sql: 'SELECT * FROM crm_domain_manualadcost WHERE team_uuid = $1 AND date BETWEEN $2 AND $3 AND deleted_at IS NULL', params: [team, start, end] }
}

/** Cache/freshness basis: any add, edit or delete (also of a deleted row) changes it. [[pk, version, deleted_at], ...] */
export async function fingerprint(teams: Iterable<string>, start: string | null = null, end: string | null = null): Promise<[string, number, string | null][]> {
  const ids = [...teams].map(String)
  const params: unknown[] = [ids]
  let sql = 'SELECT uuid, version, deleted_at FROM crm_domain_manualadcost WHERE team_uuid = ANY($1::uuid[])'
  if (start && end) { sql += ' AND date BETWEEN $2 AND $3'; params.push(start, end) }
  const rows = (await currentDb().query(sql + ' ORDER BY uuid', params)).rows
  return rows.map((r: any) => [r.uuid, r.version, pyStrUtc(r.deleted_at)])
}

/** uuid.UUID(str(x)) normalised, or null on ValueError. */
function pyUuid(v: unknown): string | null {
  let s = String(v).replace('urn:', '').replace('uuid:', '')
  s = s.replace(/^[{}]+|[{}]+$/g, '').replace(/-/g, '')
  if (!/^[0-9a-fA-F]{32}$/.test(s)) return null
  s = s.toLowerCase()
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`
}

/** Key of a (employee_uuid, 'YYYY-MM-DD') cell in cpqc.converted() maps. */
export const cell_key = (employee: string, day: string) => `${employee}|${day}`

/** Add typed costs to a cpqc.converted() answer [result, issues, signature, traces]. Runs after the conversion cache,
 * so a change shows at once. `result`/`traces` are Maps (or plain objects) keyed by cell_key(employee, day). */
export async function apply(team: unknown, start: string, end: string, refs: any[], answer: [any, any, any, any], include_traces: boolean, account_uuid: unknown): Promise<[any, any, any, any]> {
  if (account_uuid) return answer // a typed row belongs to no Facebook account
  const teamId = pyUuid(team)
  if (teamId === null) return answer // not a Team UUID: no typed rows
  const people: string[] = []
  for (const e of refs) {
    if (!isDict(e) || !('uuid' in e)) continue
    const p = pyUuid(e['uuid'])
    if (p !== null) people.push(p)
  }
  const q = rows_for(teamId, start, end)
  const rows = people.length ? (await currentDb().query(q.sql + ' AND employee_uuid = ANY($4::uuid[])', [...q.params, people])).rows : []
  if (!rows.length) return answer
  const [result0, issues, signature, traces0] = answer
  const asMap = (m: any): Map<string, any> => (m instanceof Map ? new Map(m) : new Map(Object.entries(m ?? {})))
  const result = asMap(result0), traces = asMap(traces0)
  for (const r of rows as any[]) {
    const key = cell_key(String(r.employee_uuid), String(r.date))
    const cell = { ...(pyOr(result.get(key), { ad_cost: null, cost_complete: false, cost_sources_complete: false, policy_uuid: null, snapshots: [], cost_window_complete: false }) as any) }
    cell['ad_cost'] = PyDecimal.of(pyTruthy(cell['ad_cost']) ? pyValueStr(cell['ad_cost']) : '0').add(PyDecimal.of(r.amount_vnd), 50).toFixedPy()
    cell['manual_ad_cost'] = PyDecimal.of(pyTruthy(cell['manual_ad_cost']) ? pyValueStr(cell['manual_ad_cost']) : '0').add(PyDecimal.of(r.amount_vnd)).toFixedPy()
    result.set(key, cell)
    if (include_traces) {
      traces.set(key, [...(traces.get(key) || []), {
        // Campaign-shaped keys so the day breakdown (TraceView) lists it; campaign readers skip 'manual'.
        manual: true, manual_uuid: String(r.uuid), product: r.product, name: `Nhập tay · ${r.product}`,
        campaign_id: '', snapshot: '', basis: 'manual',
        amount: fmt(r.amount_vnd), spend: fmt(r.amount), currency: r.currency,
        rate: fmt(r.rate), account_id: '', account_label: r.account_label, note: r.note,
        created_by: String(r.created_by), version: r.version,
      }])
    }
  }
  const back = (orig: any, m: Map<string, any>) => (orig instanceof Map ? m : Object.fromEntries(m))
  return [back(result0, result), issues, signature, back(traces0, traces)]
}

export function _amount(value: unknown): PyDecimal {
  let n: PyDecimal
  try {
    n = PyDecimal.of(pyValueStr(value).replace(/ /g, ''))
  } catch (e) {
    if (e instanceof PyInvalidOperation) throw validationError({ amount: 'Nhập số tiền.' })
    throw e
  }
  if (!n.isFinite() || n.le(0) || n.ge(MAX_AMOUNT) || !n.eq(n.quantize('.01'))) {
    throw validationError({ amount: 'Số tiền phải lớn hơn 0, tối đa 2 số lẻ.' })
  }
  return n
}

/** Validated fields for a create (row=null) or an edit. */
export async function clean(ctx: any, team: unknown, data: Record<string, any>, row: ManualRow | null = null): Promise<Record<string, any>> {
  const level = access(ctx, team)
  if (level === null) throw permissionDenied('Bạn chỉ được xem chi phí của Team này.')
  const people = team_people(ctx, team)
  const employee = pyValueStr(pyOr(data['employee_uuid'], row ? row.employee_uuid : ''))
  if (!people.has(employee)) throw validationError({ employee_uuid: 'Chọn nhân sự đang làm việc trong Team.' })
  if (level === 'own' && employee !== String(ctx['employee_uuid'])) throw permissionDenied('Bạn chỉ thêm chi phí cho chính mình.')
  const day = fromIsoDate(pyValueStr(pyOr(data['date'], row ? row.date : '')))
  if (day === null) throw validationError({ date: 'Chọn ngày.' })
  if (day > localDate(now())) throw validationError({ date: 'Không nhập chi phí cho ngày chưa tới.' })
  const first = (window(ctx) || {} as any).min
  if (first && day < String(first)) throw validationError({ date: 'Ngày ngoài kỳ được xem.' })
  const product = squash(pyValueStr('product' in data ? data['product'] : (row ? row.product : '')))
  if (!product || pyLen(product) > 200) throw validationError({ product: 'Nhập sản phẩm.' })
  const amount = _amount('amount' in data ? data['amount'] : (row ? row.amount : null))
  const currency = pyValueStr(pyOr(data['currency'], row ? row.currency : 'VND')).toUpperCase()
  let rate: PyDecimal
  if (currency === 'VND') {
    rate = PyDecimal.of(1)
  } else if (row && currency === row.currency && day.slice(0, 7) === String(row.date).slice(0, 7) && !('rate' in data)) {
    rate = PyDecimal.of(String(row.rate)) // an edit keeps the rate the row was saved with
  } else {
    const { rate_config } = await import('./sales_amount.js')
    const config: any = await rate_config(String(team), day.slice(0, 7))
    const value = (config?.rates ?? {})[currency]
    if (!pyTruthy(value)) throw validationError({ currency: `Chưa có tỷ giá ${currency} tháng ${day.slice(5, 7)}/${day.slice(0, 4)}. CEO/Kế toán nhập ở ô tỷ giá tháng.` })
    rate = PyDecimal.of(pyValueStr(value))
  }
  const vnd = amount.mul(rate, 50).quantize('1', 'ROUND_HALF_EVEN', 50)
  const note = pyValueStr(pyOr(data['note'], row ? row.note : 'AGENCY')).toUpperCase()
  if (!(ManualAdCost_NOTES as readonly string[]).includes(note)) throw validationError({ note: 'Chọn ghi chú.' })
  const label = Array.from(squash(pyValueStr('account_label' in data ? data['account_label'] : (row ? row.account_label : '')))).slice(0, 120).join('')
  return { employee_uuid: employee, date: day, product, amount, currency, rate, amount_vnd: vnd, note, account_label: label }
}

export function publicRow(row: ManualRow) {
  return {
    uuid: String(row.uuid), team_uuid: String(row.team_uuid), employee_uuid: String(row.employee_uuid),
    date: String(row.date), product: row.product, amount: fmt(row.amount), currency: row.currency,
    rate: fmt(row.rate), amount_vnd: fmt(row.amount_vnd), note: row.note,
    account_label: row.account_label, created_by: String(row.created_by), version: row.version,
  }
}
/** Python name `public` (a reserved word in TS strict mode as an identifier). */
export { publicRow as public }

export async function _audit(ctx: any, action: string, row: ManualRow, before: unknown): Promise<void> {
  await createAudit({
    actor_uuid: ctx['employee_uuid'], action, kind: 'manual_ad_cost', object_uuid: row.uuid,
    before, after: action !== 'manual_ad_cost.deleted' ? publicRow(row) : { deleted: true },
  })
}

const dbValue = (v: unknown) => (v instanceof PyDecimal ? v.toString() : v)

export const ManualAdCostsView = defineView({
  /** What the current viewer may do on a Team (drives the + Thêm dòng button and the person picker). */
  async get(request: Ctx) {
    const { allowed_team } = await import('./campaigns.js')
    const team = await allowed_team(request.auth, request.query.team ?? null)
    const level = access(request.auth, team)
    let people = team_people(request.auth, team)
    if (level === 'own') people = new Map([...people].filter(([k]) => k === String(request.auth['employee_uuid'])))
    const { rate_config } = await import('./sales_amount.js')
    const month = localDate(now()).slice(0, 7)
    const config: any = await rate_config(team, month)
    const currencies = [...new Set([...Object.keys(config?.rates ?? {}), 'VND'])].sort()
    const sorted = [...people].sort((a, b) => { const x = a[1].code || '', y = b[1].code || ''; return x < y ? -1 : x > y ? 1 : 0 })
    return {
      can_add: level !== null, level, notes: [...ManualAdCost_NOTES],
      currencies,
      people: level ? sorted.map(([k, v]) => ({ uuid: k, code: v.code ?? '', name: v.name ?? '' })) : [],
    }
  },

  async post(request: Ctx) {
    const { allowed_team } = await import('./campaigns.js')
    const team = await allowed_team(request.auth, request.data?.team ?? null)
    const fields = await clean(request.auth, team, request.data)
    const row = await atomic(async () => {
      const at = now()
      const row: ManualRow = { uuid: randomUUID(), team_uuid: team, ...fields, created_by: request.auth['employee_uuid'], created_at: at, updated_by: null, updated_at: at, deleted_at: null, version: 1 }
      const cols = ['uuid', 'team_uuid', 'employee_uuid', 'date', 'product', 'amount', 'currency', 'rate', 'amount_vnd', 'account_label', 'note', 'created_by', 'created_at', 'updated_by', 'updated_at', 'deleted_at', 'version']
      await currentDb().query(`INSERT INTO crm_domain_manualadcost (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, cols.map(c => dbValue(row[c])))
      await _audit(request.auth, 'manual_ad_cost.created', row, {})
      return row
    })
    return respond(201, publicRow(row))
  },
})

async function lockedRow(request: Ctx, uuid: string): Promise<ManualRow> {
  const { allowed_team } = await import('./campaigns.js')
  const row = (await currentDb().query('SELECT * FROM crm_domain_manualadcost WHERE uuid = $1 AND deleted_at IS NULL ORDER BY uuid LIMIT 1 FOR UPDATE', [uuid])).rows[0]
  if (row === undefined || !_team_ids(request.auth, 'teams').has(String(row.team_uuid))) throw notFound()
  await allowed_team(request.auth, String(row.team_uuid))
  if (!can_change(request.auth, row)) throw permissionDenied('Bạn chỉ sửa, xóa dòng do mình tạo.')
  const expected = isDict(request.data) ? request.data['version'] : undefined
  if (expected !== undefined && expected !== null && pyValueStr(expected) !== String(row.version)) {
    throw validationError({ version: 'Dòng vừa được người khác sửa. Tải lại bảng.' })
  }
  return row
}

export const ManualAdCostView = defineView({
  async patch(request: Ctx) {
    const row = await atomic(async () => {
      const row = await lockedRow(request, request.params.uuid)
      const before = publicRow(row)
      Object.assign(row, await clean(request.auth, row.team_uuid, request.data, row))
      row.updated_by = request.auth['employee_uuid']
      row.version = row.version + 1
      row.updated_at = now()
      await currentDb().query(`UPDATE crm_domain_manualadcost SET team_uuid = $2, employee_uuid = $3, date = $4, product = $5, amount = $6, currency = $7,
        rate = $8, amount_vnd = $9, account_label = $10, note = $11, created_by = $12, created_at = $13, updated_by = $14, updated_at = $15,
        deleted_at = $16, version = $17 WHERE uuid = $1`,
      [row.uuid, row.team_uuid, row.employee_uuid, row.date, row.product, dbValue(row.amount), row.currency, dbValue(row.rate), dbValue(row.amount_vnd),
        row.account_label, row.note, row.created_by, row.created_at, row.updated_by, row.updated_at, row.deleted_at, row.version])
      await _audit(request.auth, 'manual_ad_cost.updated', row, before)
      return row
    })
    return publicRow(row)
  },

  async delete(request: Ctx) {
    await atomic(async () => {
      const row = await lockedRow(request, request.params.uuid)
      const before = publicRow(row)
      const at = now()
      row.deleted_at = at; row.updated_by = request.auth['employee_uuid']; row.version = row.version + 1; row.updated_at = at
      await currentDb().query('UPDATE crm_domain_manualadcost SET deleted_at = $2, updated_by = $3, version = $4, updated_at = $5 WHERE uuid = $1',
        [row.uuid, row.deleted_at, row.updated_by, row.version, row.updated_at])
      await _audit(request.auth, 'manual_ad_cost.deleted', row, before)
    })
    return noContent()
  },
})
