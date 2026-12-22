// crm_domain/cpqc.py — Versioned CPQC conversion over immutable campaign snapshots; never calls Meta.
//
// Shapes (Python objects -> TS):
// - account: CampaignAccount row + pk (= uuid) + connection {uuid, team_uuid, revision, source_revision, source_id};
// - cover: { pk, id, account_id, date, reset_id, reset } with reset { pk, uuid, ...RESET_FIELDS } (coverage_rows);
// - policy: CpqcPolicy row + pk (= uuid); a default policy (ADR-0108) has pk 'default:YYYY-MM:<key>' and default: true;
// - converted() answer: [result, issues, signature, traces] where result / traces are Maps keyed by
//   cell_key(employee_uuid, 'YYYY-MM-DD') (manual_ad_cost.cell_key), the Python (eid, day) tuple keys.
// Dates are ISO strings; money is PyDecimal (Python Decimal semantics) and is returned as format(x, 'f') strings.
import { deflateSync, inflateSync } from 'node:zlib'
import { type Ctx, atomic, currentCache, currentDb, defineView, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { pyCmp, pyDiv, pyJsonDumps, pyUuidOrNull, sha256hex } from '../../../core/src/extra/crm-cpqc-py.js'
import { addDays, createAudit, drfJsonDateTime, pyIsoUtc, tsKey, writeLock, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { PyDecimal, PyInvalidOperation, pyFloatStr } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { isDict } from '../../../core/src/extra/crm-webcake-a-py.js'
import { create } from './models.js'
import { remember } from './request_memo.js'
import { dates, report_sheet, summarize_report } from './sheet_metrics.js'
import { enabled as cacheEnabled } from './snapshot_cache.js'

export const UNASSIGNED = '__unassigned__'
export const UNRECOGNIZED = 'Chưa nhận diện' // ADR-0128: the Team's one row for what no ERP profile holds yet

/** Key of a (employee_uuid, day) cell, same as manual_ad_cost.cell_key. */
export const cell_key = (employee: string, day: string) => `${employee}|${day}`
/** (employee_uuid, day) of a cell key. */
export function split_key(key: string): [string, string] {
  const i = key.lastIndexOf('|')
  return [key.slice(0, i), key.slice(i + 1)]
}
/** costs.get((eid, day)) on a converted() result (Map or plain object). */
export function cell_of(costs: any, eid: string, day: string): any {
  const key = cell_key(eid, day)
  return costs instanceof Map ? costs.get(key) : costs?.[key]
}
const entriesOf = (m: any): [string, any][] => (m instanceof Map ? [...m.entries()] : Object.entries(m ?? {}))

const D0 = () => PyDecimal.of(0)
const dec = (v: unknown) => PyDecimal.of(v as any)
const fmt = (d: PyDecimal) => d.toFixedPy()
const textCmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const HCM = 'Asia/Ho_Chi_Minh'
const isoDay = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10))

async function campaigns(): Promise<{ allowed_team: (ctx: any, v: unknown) => any; identifier: (v: unknown) => any }> {
  return await import('./campaigns.js')
}

/** A complete fetched report-day is usable intraday in its source timezone. */
export function finalized_day(reset: any, account: any, day: string): boolean {
  void account
  return Boolean(reset.fetched_at && day <= zoneDate(now(), HCM))
}

const ACCOUNT_SQL = `SELECT a.*, c.uuid AS c_uuid, c.team_uuid AS c_team_uuid, c.revision AS c_revision,
    c.source_revision AS c_source_revision, c.source_id AS c_source_id
  FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id`

function accountRow(row: Record<string, any>): any {
  const out: Record<string, any> = {}
  const connection: Record<string, any> = {}
  for (const [k, v] of Object.entries(row)) {
    if (k.startsWith('c_')) connection[k.slice(2)] = v
    else out[k] = v
  }
  return { ...out, pk: out['uuid'], connection }
}

const HISTORICAL_WHERE = `c.team_uuid = $1 AND (a.available
    OR EXISTS (SELECT 1 FROM crm_domain_campaigncoverage cc JOIN crm_domain_campaignreset r ON r.uuid = cc.reset_id
               WHERE cc.account_id = a.uuid AND r.status = 'complete')
    OR EXISTS (SELECT 1 FROM crm_domain_employeecampaigncoverage ec JOIN crm_domain_campaignreset r ON r.uuid = ec.reset_id
               WHERE ec.account_id = a.uuid AND r.status = 'complete'))`

/** Availability governs new collection, not access to already published history. Ordered by account_id. */
export async function historical_accounts(team: string): Promise<any[]> {
  return (await currentDb().query(`${ACCOUNT_SQL} WHERE ${HISTORICAL_WHERE} ORDER BY a.account_id`, [String(team)])).rows.map(accountRow)
}

export const RESET_FIELDS = ['account_id', 'status', 'currency', 'fetched_at', 'finished_at', 'timezone', 'lead_query',
  'date_from', 'date_to', 'revision', 'source_revision', 'insights_only', 'error_code'] as const

/** Read-only coverage with its snapshot as light objects (same attributes the readers use).
 * A snapshot shared by several days is one object. */
export async function coverage_rows(accounts: any[], start: string, end: string): Promise<any[]> {
  const ids = accounts.map(a => String(typeof a === 'object' ? (a.pk ?? a.uuid) : a))
  if (!ids.length) return []
  const rows = (await currentDb().query(`SELECT cc.id, cc.account_id, cc.date, cc.reset_id, ${RESET_FIELDS.map(f => `r.${f} AS r_${f}`).join(', ')}
    FROM crm_domain_campaigncoverage cc JOIN crm_domain_campaignreset r ON r.uuid = cc.reset_id
    WHERE cc.account_id = ANY($1::uuid[]) AND cc.date BETWEEN $2 AND $3 ORDER BY cc.id`, [ids, String(start), String(end)])).rows
  const resets = new Map<string, any>()
  const covers: any[] = []
  for (const row of rows as any[]) {
    const reset_id = String(row.reset_id)
    let reset = resets.get(reset_id)
    if (reset === undefined) {
      reset = { pk: reset_id, uuid: reset_id }
      for (const f of RESET_FIELDS) reset[f] = row['r_' + f]
      resets.set(reset_id, reset)
    }
    covers.push({ pk: row.id, id: row.id, account_id: String(row.account_id), date: isoDay(row.date), reset_id, reset })
  }
  return covers
}

function policyRow(p: any): any {
  return { ...p, pk: p.uuid, date_from: isoDay(p.date_from), date_to: isoDay(p.date_to) }
}

/** committed policies of a Team (rows), the `committed` queryset of the Python code. */
async function committed_policies(team: string): Promise<any[]> {
  return (await currentDb().query('SELECT * FROM crm_domain_cpqcpolicy WHERE team_uuid = $1 AND committed_at IS NOT NULL', [String(team)])).rows.map(policyRow)
}

/** ADR-0108 (user 26/11: every Team the same, no hand setup): until a Team's first committed rule, its Facebook
 * cost follows the same default as Google (google_cost): VIT campaigns only, at the Team's month rate box for each
 * account's currency. One light policy per month; its key carries the rates, so a changed box re-publishes.
 * An account whose currency has no box yet is left out and the report says so (never a guessed rate). */
export async function default_policies(team: string, start: string, end: string, accounts: any[], committed: any[]): Promise<any[]> {
  const { rate_config } = await import('./sales_amount.js')
  const { month_bounds } = await import('./team_month.js')
  let first_rule: string | null = null
  for (const p of committed) if (first_rule === null || isoDay(p.date_from) < first_rule) first_rule = isoDay(p.date_from)
  const result: any[] = []
  let day = String(start).slice(0, 8) + '01'
  while (day <= String(end)) {
    const [first, last] = month_bounds(day)
    if (first_rule === null || first < first_rule) {
      const rates = (await rate_config(team, first.slice(0, 7), 'FB'))['rates']
      const configs = accounts.filter(a => a.account_id.startsWith('act_') && rates[a.currency])
        .map(a => ({ account_id: a.account_id, currency: a.currency, rate: rates[a.currency] }))
      const key = sha256hex(pyJsonDumps(configs, { sort_keys: true })).slice(0, 16)
      result.push({ pk: `default:${first.slice(0, 7)}:${key}`, uuid: null, date_from: first, date_to: last,
        committed_at: null, inventory_complete: true, default: true,
        rules: { mode: 'vit_only', campaigns: [], accounts: configs } })
    }
    day = addDays(last, 1)
  }
  return result
}

const sortTuples = <T extends unknown[]>(rows: T[]): T[] => rows.sort(pyCmp)

export async function sources(team: string, start: string, end: string): Promise<[any[], any[], any[], string]> {
  team = String(team); start = isoDay(start); end = isoDay(end)
  const accounts = await historical_accounts(team)
  const covers = await coverage_rows(accounts, start, end)
  const committed = await committed_policies(team)
  const byCommit = (a: any, b: any) => pyCmp([tsKey(a.committed_at), a.uuid], [tsKey(b.committed_at), b.uuid])
  let policies = committed.filter(p => p.date_from <= end && p.date_to >= start).sort(byCommit)
  // Rules are the same every month: the latest earlier policy carries forward
  // until the CEO commits a new one (no blank CPQC on the 1st of a month).
  const previous = committed.filter(p => p.date_to < start)
    .sort((a, b) => -pyCmp([a.date_to, tsKey(a.committed_at), a.uuid], [b.date_to, tsKey(b.committed_at), b.uuid]))[0]
  if (previous) policies.unshift(previous)
  // Lowest priority, first in the list: only days before the Team's first rule use the default.
  policies = [...await default_policies(team, start, end, accounts, committed), ...policies]
  const sheet = (await currentDb().query('SELECT date, batch_id FROM crm_domain_sheetday WHERE team_uuid = $1 AND date BETWEEN $2 AND $3', [team, start, end])).rows
  const basis: Record<string, unknown> = {
    accounts: accounts.map(a => [String(a.pk), a.account_id, a.currency, a.timezone, a.connection.revision, a.connection.source_revision]),
    coverage: sortTuples(covers.map(c => [String(c.account_id), String(c.date), String(c.reset_id)])),
    policies: policies.map(p => String(p.pk)),
    sheet: sortTuples(sheet.map((r: any) => [isoDay(r.date), String(r.batch_id)])),
  }
  const { overlays } = await import('./employee_cpqc.js')
  basis['employee_coverage'] = sortTuples((await overlays(accounts, start, end, covers)).map((c: any) =>
    [String(c.account_id), String(c.date), String(c.employee_uuid), String(c.reset_id)]))
  const signature = sha256hex(pyJsonDumps(basis, { sort_keys: true }))
  return [accounts, covers, policies, signature]
}

/** str() of a JSON value as Python would print it (rates arrive as JSON). */
function pyStrJson(v: unknown): string {
  if (typeof v === 'string') return v
  if (v === null || v === undefined) return 'None'
  if (typeof v === 'boolean') return v ? 'True' : 'False'
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 1e16 ? String(v) : pyFloatStr(v)
  return JSON.stringify(v)
}

const sameKeys = (v: Record<string, any>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => k in v)

export function rules_input(data: any, accounts: any[]): { accounts: any[]; mode: string; campaigns: string[] } {
  if (!isDict(data) || !sameKeys(data, ['accounts', 'mode', 'campaigns']) || typeof data['mode'] !== 'string'
    || !['all_recognized', 'selected', 'vit_only'].includes(data['mode'])) {
    throw validationError('Chọn rõ quy tắc campaign, không tự suy từ VIT/TEST.')
  }
  const known = new Map(accounts.map(a => [a.account_id, a]))
  const entries = data['accounts']
  if (!Array.isArray(entries) || !(entries.length >= 1 && entries.length <= 1000)) throw validationError('Chọn tài khoản và tỷ giá có bằng chứng.')
  const seen = new Set<string>(), normalized: any[] = []
  for (const entry of entries) {
    if (!isDict(entry) || !sameKeys(entry, ['account_id', 'currency', 'rate'])) throw validationError('Mỗi tài khoản cần account_id, currency, rate.')
    const aid = entry['account_id']
    if (typeof aid !== 'string' || seen.has(aid) || !known.has(aid) || entry['currency'] !== known.get(aid).currency) {
      throw validationError('Tài khoản trùng, ngoài Team hoặc sai tiền tệ.')
    }
    let rate: PyDecimal
    try {
      rate = PyDecimal.of(pyStrJson(entry['rate']))
      if (!rate.isFinite() || !(rate.gt(0) && rate.lt('1e9')) || rate.exp < -6 || (entry['currency'] === 'VND' && !rate.eq(1))) throw new PyInvalidOperation()
    } catch (e) {
      if (e instanceof PyInvalidOperation) throw validationError('Tỷ giá phải là số dương, VND dùng 1.')
      throw e
    }
    seen.add(aid)
    normalized.push({ account_id: aid, currency: entry['currency'], rate: fmt(rate) })
  }
  const ids = data['campaigns']
  if (!Array.isArray(ids) || ids.length > 10000 || ids.some(v => typeof v !== 'string' || !/^act_\p{Nd}{1,40}\/\p{Nd}{1,80}$/u.test(v) || !seen.has(v.split('/')[0]))) {
    throw validationError('Campaign dùng khóa account_id/campaign_id thuộc nguồn đã chọn.')
  }
  if (data['mode'] === 'selected' && !ids.length) throw validationError('Danh sách campaign hợp lệ chưa có.')
  if (['all_recognized', 'vit_only'].includes(data['mode']) && ids.length) throw validationError('Chế độ này không nhận danh sách lọc.')
  return { accounts: normalized, mode: data['mode'], campaigns: [...new Set<string>(ids)].sort(textCmp) }
}

/** Same rule as the accounting Apps Script: the second '-' segment of the campaign name is exactly VIT. */
export function is_vit(name: unknown): boolean {
  const parts = String(name || '').split('-')
  return parts.length >= 2 && parts[1].trim().toUpperCase() === 'VIT'
}

export async function report_accounts(ctx: Record<string, any>, team: string, value: unknown = null): Promise<[any[], string | null]> {
  const params: unknown[] = [String(team)]
  let where = HISTORICAL_WHERE
  if (ctx['role'] === 'ads' && !ctx['team_read_access']) {
    params.push(ctx['employee_uuid'])
    where += ` AND (a.uuid IN (SELECT r.account_id FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
        JOIN crm_domain_campaigncoverage cc ON cc.reset_id = r.uuid
        WHERE d.team_uuid = $1 AND d.employee_uuid = $2 AND r.status = 'complete' AND cc.date = d.date AND cc.account_id = r.account_id)
      OR a.uuid IN (SELECT ec.account_id FROM crm_domain_employeecampaigncoverage ec JOIN crm_domain_campaignaccount a2 ON a2.uuid = ec.account_id
        JOIN crm_domain_campaignconnection c2 ON c2.uuid = a2.connection_id JOIN crm_domain_campaignreset r2 ON r2.uuid = ec.reset_id
        WHERE ec.employee_uuid = $2 AND c2.team_uuid = $1 AND r2.status = 'complete'))`
  }
  const accounts = (await currentDb().query(`${ACCOUNT_SQL} WHERE ${where} ORDER BY a.name, a.account_id`, params)).rows.map(accountRow)
  const selected: string | null = value ? await (await campaigns()).identifier(value) : null
  if (selected && !accounts.some(a => String(a.pk) === selected)) throw permissionDenied('Tài khoản quảng cáo ngoài phạm vi được xem.')
  return [accounts, selected]
}

const commitKey = (p: any) => (p.committed_at ? tsKey(p.committed_at) : -1n)

/** Committed policy covering the day; otherwise the latest earlier one carries forward. */
export function policy_for(policies: any[], day: string): any | null {
  for (let i = policies.length - 1; i >= 0; i--) {
    const p = policies[i]
    if (p.date_from <= day && day <= p.date_to) return p
  }
  const earlier = policies.filter(p => p.date_to < day && p.committed_at)
  let best: any = null
  for (const p of earlier) {
    if (best === null || pyCmp([p.date_to, commitKey(p), String(p.pk)], [best.date_to, commitKey(best), String(best.pk)]) > 0) best = p
  }
  return best
}

/** Fingerprint only this day's immutable inputs; never today's other publications. */
export function day_sources(accounts: any[], covers: any[], policies: any[], extra: any[], day: string): [any[], any[], any[], string, any[]] {
  covers = covers.filter(c => c.date === day)
  extra = extra.filter(c => c.date === day)
  const chosen = policy_for(policies, day)
  policies = policies.filter(p => p === chosen || (p.date_from <= day && day <= p.date_to))
  const basis = [day, accounts.map(a => [String(a.pk), a.account_id, a.currency, a.timezone, a.connection.revision, a.connection.source_revision]),
    sortTuples(covers.map(c => [String(c.account_id), String(c.reset_id)])),
    sortTuples(extra.map(c => [String(c.account_id), String(c.employee_uuid), String(c.reset_id)])),
    policies.map(p => String(p.pk))]
  return [accounts, covers, policies, sha256hex(pyJsonDumps(basis)), extra]
}

export type Answer = [Map<string, any>, string[], string, Map<string, any[]>]

// Python cached zlib(pickle(answer)); Node caches 'node-json-z:' + base64(zlib(JSON)). Each side treats the other's
// entries as unreadable (a miss), like any cache error.
const PREFIX = 'node-json-z:'
function pack(answer: Answer): string {
  return JSON.stringify([[...answer[0].entries()], answer[1], answer[2], [...answer[3].entries()]])
}
function unpack(value: unknown): Answer {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) throw new Error('unreadable cache entry')
  const [r, i, s, t] = JSON.parse(inflateSync(Buffer.from(value.slice(PREFIX.length), 'base64')).toString('utf8'))
  return [new Map(r), i, s, new Map(t)]
}

export async function _cache_conversion(key: string | null, answer: Answer): Promise<void> {
  if (!key) return
  try {
    const packed = Buffer.from(pack(answer), 'utf8')
    if (packed.length <= 16 * 1024 * 1024) {
      const compressed = deflateSync(packed, { level: 1 })
      if (compressed.length <= 512 * 1024) {
        await currentCache().set(key, PREFIX + compressed.toString('base64'), key.startsWith('cpqc-day:') ? 600 : 60)
      }
    }
  } catch {
    // never fail a report on the cache
  }
}

export async function unknown_code(name: unknown): Promise<string> {
  const { unknown_code: code } = await import('./google_cost.js')
  return code(name)
}

/** The Team's Ads code table (Kết nối Google → Mã Ads) as sorted [code, employee] pairs, read once per request. */
/** ADR-0128 (user 09/12/2026, ADR-0148): a Sheet row published under an Ads code nobody held then ("Chưa nhận diện ·
 * HUNGTHAID") counts for the ERP person who holds the code now. Its numbers join that person's row, day by day. */
export async function sheet_codes_to_people(sheet: any, ctx: any, team: string): Promise<void> {
  const groups = sheet?.['groups']
  if (!groups?.['employee_uuid']?.length) return
  const owners = new Map((await team_code_owners(team)).map(([code, owner]) => [String(code).toUpperCase(), owner]))
  if (!owners.size) return
  const erp = new Map<string, any>()
  for (const e of [...(ctx?.employees ?? []), ...(ctx?.former_employees ?? []), ...(ctx?.performance_employees ?? [])]) erp.set(String(e['uuid']), e)
  const moved = new Map<string, string>() // stand-in uuid -> owner uuid
  for (const p of groups['employee_uuid']) {
    const id = String(p['employee_uuid'] ?? '')
    const owner = owners.get(String(p['employee_code'] ?? '').trim().toUpperCase())
    if (id && owner && owner !== id && !erp.has(id) && pyStrTeam(p['team_uuid'], team)) moved.set(id, owner)
  }
  if (!moved.size) return
  const prefix = (uuid: string) => `${team}/${uuid}`
  const person_of = new Map<string, any>(groups['employee_uuid'].map((p: any) => [String(p['employee_uuid']), p]))
  const cells = new Map<string, any>(groups['employee_date'].map((r: any) => [`${r['employee_uuid']}\u0000${r['date']}`, r]))
  const add = (a: unknown, b: unknown) => (a === null || a === undefined ? b
    : b === null || b === undefined ? a : PyDecimal.of(String(a)).add(PyDecimal.of(String(b))).toString())
  const keep: any[] = []
  for (const r of groups['employee_date']) {
    const owner = moved.get(String(r['employee_uuid']))
    if (!owner) { keep.push(r); continue }
    const target = cells.get(`${owner}\u0000${r['date']}`)
    if (target) {
      target['count'] = r['count'] === null || r['count'] === undefined ? target['count'] : Number(target['count'] ?? 0) + Number(r['count'])
      target['value'] = add(target['value'], r['value'])
      continue
    }
    const who = erp.get(owner) ?? {}
    const cell = { ...r, employee_uuid: owner, key: prefix(owner), name: who['name'] ?? r['name'], employee_code: who['code'] ?? r['employee_code'] }
    cells.set(`${owner}\u0000${r['date']}`, cell)
    keep.push(cell)
  }
  groups['employee_date'] = keep
  const people: any[] = []
  const seen = new Set<string>()
  for (const p of groups['employee_uuid']) {
    const id = String(p['employee_uuid'])
    const owner = moved.get(id) ?? id
    if (seen.has(owner)) continue
    seen.add(owner)
    if (owner === id) { people.push(p); continue }
    const existing = person_of.get(owner)
    const who = erp.get(owner) ?? {}
    people.push(existing ?? { ...p, employee_uuid: owner, key: prefix(owner), name: who['name'] ?? p['name'], employee_code: who['code'] ?? p['employee_code'] })
  }
  groups['employee_uuid'] = people
}

const pyStrTeam = (a: unknown, team: string) => a === null || a === undefined || String(a) === String(team)

export async function team_code_owners(team: unknown): Promise<[string, string][]> {
  const id = pyUuidOrNull(team)
  if (id === null) return [] // not a Team UUID: no code table
  const pairs = await remember(['team-code-owners', id], async () => {
    const table = new Map<string, string>()
    for (const r of (await currentDb().query('SELECT code, employee_uuid FROM crm_domain_adscodealias WHERE team_uuid = $1', [id])).rows as any[]) {
      table.set(r.code, String(r.employee_uuid))
    }
    // ADR-0118: a fixed typo belongs to whoever owns the right code (and to nobody while the right code has none).
    const { fixes } = await import('./ads_code_fix.js')
    const add: [string, string][] = []
    for (const [wrong, right] of Object.entries(await fixes(id))) if (table.has(right) && !table.has(wrong)) add.push([wrong, table.get(right)!])
    for (const [k, v] of add) table.set(k, v)
    return [...table.entries()].sort(pyCmp) as [string, string][]
  })
  return pairs.map(p => [p[0], p[1]] as [string, string])
}

/** ADR-0118: a fixed typo changes the conversion even when the right code has no person yet. */
export async function code_fixes_key(team: unknown): Promise<[string, string][]> {
  const { fixes } = await import('./ads_code_fix.js')
  return Object.entries(await fixes(team)).sort(pyCmp) as [string, string][]
}

const OPTION_KEYS = ['override', 'include_traces', 'nonzero_only', 'account_uuid', 'include_unassigned']
export interface ConvertOptions { override?: any; include_traces?: boolean; nonzero_only?: boolean; account_uuid?: string | null; include_unassigned?: boolean }

/** converted(team, start, end, refs, override=None, include_traces=True, nonzero_only=False, account_uuid=None,
 * include_unassigned=False). Python callers pass the last ones by keyword: the 5th argument may also be an options
 * object with those names (an override policy always has `rules`). */
export async function converted(team: string, start: string, end: string, refs: any[], override: any = null, include_traces = true,
  nonzero_only = false, account_uuid: string | null = null, include_unassigned = false): Promise<Answer> {
  if (isDict(override) && !('rules' in override) && Object.keys(override).every(k => OPTION_KEYS.includes(k))) {
    const o = override as ConvertOptions
    return converted(team, start, end, refs, o.override ?? null, o.include_traces ?? true, o.nonzero_only ?? false, o.account_uuid ?? null, o.include_unassigned ?? false)
  }
  // ADR-0112: typed costs are added after the conversion cache, so an add/edit/delete shows at once.
  const { apply } = await import('./manual_ad_cost.js')
  const answer = await _converted(team, start, end, refs, override, include_traces, nonzero_only, account_uuid, include_unassigned)
  return await apply(team, isoDay(start), isoDay(end), refs, answer, include_traces, account_uuid) as Answer
}

export async function _converted(team: string, start: string, end: string, refs: any[], override: any = null, include_traces = true,
  nonzero_only = false, account_uuid: string | null = null, include_unassigned = false,
  { _captured = null, _rows = null, _skip_lookup = false }: { _captured?: any[] | null; _rows?: any[] | null; _skip_lookup?: boolean } = {}): Promise<Answer> {
  team = String(team); start = isoDay(start); end = isoDay(end)
  let accounts: any[], covers: any[], policies: any[], signature: string
  if (_captured !== null) {
    [accounts, covers, policies, signature] = _captured as [any[], any[], any[], string]
    accounts = [...accounts]; covers = [...covers]; policies = [...policies]
  } else {
    // Same consistent snapshot within one report request: read the sources once.
    const got = await remember(['cpqc-sources', team, start, end], () => sources(team, start, end))
    accounts = [...got[0]]; covers = [...got[1]]; policies = [...got[2]]; signature = got[3]
  }
  if (account_uuid) {
    accounts = accounts.filter(a => String(a.pk) === account_uuid)
    covers = covers.filter(c => String(c.account_id) === account_uuid)
  }
  // Immutable publication signature includes employee overlays. Cache only the
  // conversion, not authorization or mutable order/revenue data.
  let cache_key: string | null = null
  const refKeys = () => refs.map(e => [String(e['uuid']), e['code'] || ''])
  if ((override === null || override === undefined) && cacheEnabled()) {
    const basis = [signature, start, end, refKeys(), include_traces, nonzero_only,
      account_uuid ?? null, include_unassigned, await team_code_owners(team), await code_fixes_key(team)]
    const prefix = _captured !== null ? 'cpqc-day:v6:' : 'cpqc-conversion:v8:'
    cache_key = prefix + sha256hex(pyJsonDumps(basis, { sort_keys: true }))
    try {
      const cached = _skip_lookup ? null : await currentCache().get(cache_key)
      if (cached !== null && cached !== undefined) return unpack(cached)
    } catch {
      // a miss
    }
  }
  const { overlays, scoped_rows } = await import('./employee_cpqc.js')
  const extra: any[] = _captured !== null ? _captured[4] : await overlays(accounts, start, end, covers)
  const period = dates(start, end)
  if (cache_key && period.length > 1) {
    const result = new Map<string, any>(), issues = new Set<string>(), traces = new Map<string, any[]>()
    const captured = new Map(period.map(day => [day, day_sources(accounts, covers, policies, extra, day)]))
    // Same per-day keys as a single-day call (cpqc-day:v6).
    const owners = await team_code_owners(team), fixKey = await code_fixes_key(team)
    const keys = new Map(period.map(day => [day, 'cpqc-day:v6:' + sha256hex(pyJsonDumps(
      [captured.get(day)![3], day, day, refKeys(), include_traces, nonzero_only, account_uuid ?? null, include_unassigned, owners, fixKey], { sort_keys: true }))]))
    const answers = new Map<string, Answer>()
    for (const day of period) {
      try {
        const found = await currentCache().get(keys.get(day)!)
        if (found !== null && found !== undefined) answers.set(day, unpack(found))
      } catch {
        // a miss
      }
    }
    // Days not in the cache read their snapshot rows in one query instead of one per day.
    const missing = period.filter(day => !answers.has(day))
    const by_day = new Map<string, any[]>(missing.map(day => [day, []]))
    if (missing.length) {
      // The Team and the employee tab of one request read the same snapshot rows.
      const nonzero = !include_traces || nonzero_only
      const lo = missing.reduce((a, b) => (a < b ? a : b)), hi = missing.reduce((a, b) => (a > b ? a : b))
      const snapshot_rows: any[] = await remember(['cpqc-rows', team, lo, hi, account_uuid ?? null, nonzero, signature],
        () => scoped_rows(covers, extra, lo, hi, nonzero))
      for (const row of snapshot_rows) by_day.get(String(row.date))?.push(row)
    }
    for (const day of period) {
      const got = answers.get(day) ?? await _converted(team, day, day, refs, null, include_traces, nonzero_only, account_uuid, include_unassigned,
        { _captured: captured.get(day)!, _rows: by_day.get(day)!, _skip_lookup: true })
      const [values, warnings, , details] = got
      for (const [k, v] of values) result.set(k, v)
      for (const w of warnings) issues.add(w)
      for (const [k, v] of details) traces.set(k, v)
    }
    const answer: Answer = [result, [...issues].sort(), signature, traces]
    await _cache_conversion(cache_key, answer)
    return answer
  }
  if (override) policies.push(override)
  const cover = new Map<string, any>()
  for (const c of covers) cover.set(`${c.account_id}|${c.date}`, c)
  // Immutable snapshot rows are read only after coverage IDs have been captured.
  const raw = new Map<string, any[]>()
  const rows: any[] = _rows !== null ? _rows : await scoped_rows(covers, extra, start, end, !include_traces || nonzero_only)
  for (const row of rows) {
    if ((!include_traces || nonzero_only) && row.spend.isZero()) continue
    const k = `${row.reset.account_id}|${row.date}`
    if (!raw.has(k)) raw.set(k, [])
    raw.get(k)!.push(row)
  }
  const account_map = new Map<string, any>(accounts.map(a => [a.account_id, a]))
  const owners_of_codes = new Map(await team_code_owners(team))
  // User 26/11/2026: a row read before HR created the profile never had a person; when its name starts with the ERP
  // code HR gave later (MRE…), it belongs to that person now, like Google. A row held for review (its owner changed,
  // basis review_required) is never re-assigned by name. The Ads code table wins on a clash.
  const erpSets = new Map<string, Set<string>>()
  for (const e of refs) {
    const erp_code = String(e['code'] || '').toUpperCase().split(/\s+/).filter(Boolean).join(' ')
    if (erp_code) {
      if (!erpSets.has(erp_code)) erpSets.set(erp_code, new Set())
      erpSets.get(erp_code)!.add(String(e['uuid']))
    }
  }
  const erp_owners = new Map<string, string>()
  for (const [c, u] of erpSets) if (u.size === 1) erp_owners.set(c, [...u][0])
  const { canonical_code } = await import('./ads_code_fix.js')
  const result = new Map<string, any>(), issues = new Set<string>(), traces = new Map<string, any[]>()
  // finalized_day(), evaluated once per conversion instead of once per campaign row.
  const today = zoneDate(now(), HCM)
  for (const day of period) {
    const policy = policy_for(policies, day)
    if (!policy) {
      issues.add('Chưa xác nhận quy tắc CPQC cho một số ngày.')
      continue
    }
    if (policy.default) {
      // ADR-0108: name the currencies still waiting for a rate box instead of a silent gap.
      const have = new Set(policy.rules['accounts'].map((c: any) => c['currency']))
      const want = [...new Set(accounts.filter(a => a.account_id.startsWith('act_')).map(a => a.currency as string))].filter(c => !have.has(c)).sort(textCmp)
      for (const currency of want) {
        issues.add(`Có tài khoản Facebook tính tiền bằng ${currency} chưa có tỷ giá; chi phí của tài khoản đó chưa được tính. CEO/Kế toán nhập tỷ giá ${currency} ở ô tỷ giá tháng.`)
      }
    }
    const configs: any[] = policy.rules['accounts'].filter((c: any) => !account_uuid || account_map.has(c['account_id']))
    const sums = new Map<string, PyDecimal>()
    for (const e of refs) sums.set(String(e['uuid']), D0())
    let valid_sources = 0
    let complete: boolean = policy.inventory_complete
    if (include_unassigned) sums.set(UNASSIGNED, D0())
    const day_trace = new Map<string, any[]>([...sums.keys()].map(k => [k, []]))
    const snap: string[] = [], seen = new Set<string>(), new_codes = new Map<string, PyDecimal>()
    let window_complete = true
    for (const config of configs) {
      const account = account_map.get(config['account_id'])
      const c = account ? cover.get(`${account.pk}|${day}`) : undefined
      if (!c || c.reset.status !== 'complete' || c.reset.currency !== config['currency']) {
        window_complete = false
        complete = false
        if (!account || !extra.some(v => v.account_id === account.pk && v.date === day && v.reset.currency === config['currency'])) continue
      } else {
        valid_sources += 1
        snap.push(String(c.reset_id))
        window_complete = window_complete && Boolean(c.reset.fetched_at && day <= today)
      }
      for (const r of raw.get(`${account.pk}|${day}`) ?? []) {
        window_complete = window_complete && Boolean(r.reset.fetched_at && day <= today)
        if (r.reset.currency !== config['currency']) {
          complete = false
          continue
        }
        snap.push(String(r.reset_id))
        if (policy.rules['mode'] === 'selected' && !policy.rules['campaigns'].includes(account.account_id + '/' + r.campaign_id)) continue
        // vit_only: like the accounting Sheet, TEST and mis-named campaigns are not CPQC.
        if (policy.rules['mode'] === 'vit_only' && !is_vit(r.name)) continue
        let eid = r.employee_uuid === null ? 'None' : String(r.employee_uuid)
        let code = ''
        if (r.employee_uuid === null) {
          // User 26/11/2026: a Facebook campaign the fetch could not name follows the Team's Ads code
          // table (same table as Google), so a new person needs no manual step besides mapping the code.
          code = await canonical_code(team, await unknown_code(r.name)) // ADR-0118
          const owner = owners_of_codes.get(code) || (r.basis !== 'review_required' ? erp_owners.get(code) : undefined)
          if (owner && sums.has(owner)) {
            eid = owner
          } else {
            if (!r.spend.isZero()) complete = false
            if (!include_unassigned) continue
            eid = UNASSIGNED
          }
        } else if (String(r.team_uuid) !== team || !sums.has(eid)) {
          continue
        }
        const key = JSON.stringify([account.account_id, r.campaign_id, day])
        if (seen.has(key)) continue
        seen.add(key)
        const amount = r.spend.mul(dec(config['rate']), 50)
        sums.set(eid, sums.get(eid)!.add(amount, 50))
        if (eid === UNASSIGNED && !amount.isZero()) new_codes.set(code, (new_codes.get(code) ?? D0()).add(amount, 50))
        // Aggregate only: never expose unknown campaign names through a report.
        if (include_traces && eid !== UNASSIGNED) {
          const cpa = r.website_leads !== null && !r.website_leads.isZero() ? fmt(pyDiv(r.spend, r.website_leads, 50)) : null
          day_trace.get(eid)!.push({
            account_id: account.account_id, campaign_id: r.campaign_id, name: r.name, spend: r.spend.toString(),
            currency: r.reset.currency, rate: config['rate'], amount: fmt(amount), snapshot: String(r.reset_id),
            fetched_at: r.reset.fetched_at ? pyIsoUtc(r.reset.fetched_at) : null, basis: r.basis,
            website_leads: r.website_leads !== null ? fmt(r.website_leads) : null, leads_available: r.website_leads !== null,
            cpa, lead_query: r.reset.lead_query,
          })
        }
      }
    }
    const configured = new Set(configs.map(c => c['account_id']))
    const sameSet = account_map.size === configured.size && [...account_map.keys()].every(k => configured.has(k))
    if (!sameSet) complete = false
    const source_complete = configs.length > 0 && valid_sources === configs.length && sameSet
    if (!source_complete) issues.add('CPQC tạm tính từ nguồn đã lấy thành công; còn thiếu tài khoản hoặc ngày. Không phải tổng đầy đủ; chưa dùng để chốt %CPQC hoặc xếp hạng.')
    else if (!complete) issues.add('Đã có dữ liệu các tài khoản cấu hình; danh mục nguồn hoặc nhận diện nhân sự chưa được xác nhận đầy đủ.')
    const snapshots = [...new Set(snap)].sort(textCmp)
    for (const [eid, amount] of sums) {
      const observed = valid_sources > 0 || extra.some(v => String(v.employee_uuid) === eid && v.date === day)
      result.set(cell_key(eid, day), {
        ad_cost: observed && (!amount.isZero() || (source_complete && complete)) ? fmt(amount) : null,
        cost_complete: complete && source_complete, cost_sources_complete: source_complete,
        policy_uuid: policy.default ? null : String(policy.pk), snapshots: [...snapshots],
        cost_window_complete: source_complete && window_complete,
      })
      traces.set(cell_key(eid, day), day_trace.get(eid)!)
    }
    // Unassigned cost per Ads code ('' = a name without one), for the "Nhân sự mới" rows. Code prefix and
    // amount only, never the campaign names; the keys are not people so every per-person reader skips them.
    for (const [code, amount] of new_codes) traces.set(cell_key(`${UNASSIGNED}:${code}`, day), [{ amount: fmt(amount) }])
  }
  const answer: Answer = [result, [...issues].sort(), signature, traces]
  await _cache_conversion(cache_key, answer)
  return answer
}

export async function report_cpqc(params: Record<string, any>, ctx: Record<string, any>, override: any = null): Promise<any> {
  const { report_snapshot } = await import('./report_snapshot.js')
  return report_snapshot(() => _report_cpqc(params, ctx, override))
}

const decOr0 = (v: unknown) => dec(v || '0')

export async function _report_cpqc(params: Record<string, any>, ctx: Record<string, any>, override: any = null): Promise<any> {
  const db = currentDb()
  const team: string = await (await campaigns()).allowed_team(ctx, params['team'] ?? null)
  const { selected_unit, unit_people } = await import('./ads_units.js')
  // ADR-0096: the GG unit reads the Team's Google Ads costs; the whole Team and FB stay Facebook only.
  const unit = await selected_unit(ctx, team, params['unit'] ?? null)
  const google = unit === 'GG'
  let accounts: any[], selected_account: string | null
  let google_cost: any = null
  if (google) {
    google_cost = await import('./google_cost.js')
    accounts = await google_cost.team_accounts(team)
    selected_account = params['account'] ? await (await campaigns()).identifier(params['account']) : null
    if (selected_account && !accounts.some(a => String(a.uuid ?? a.pk) === selected_account)) throw permissionDenied('Tài khoản quảng cáo ngoài phạm vi được xem.')
  } else {
    [accounts, selected_account] = await report_accounts(ctx, team, params['account'] ?? null)
  }
  const pkOf = (a: any) => String(a.pk ?? a.uuid)
  const period = dates(params['from'] ?? null, params['to'] ?? null)
  const start = period[0], end = period[period.length - 1]
  // Sheet CHI PHÍ details are never used by the CPQC report (it builds its own product costs).
  const sheet = await report_sheet(params, ctx, false)
  await sheet_codes_to_people(sheet, ctx, team)
  // ADR-0094: FB = the Team's whole Facebook source (null: no narrowing); ADR-0096: GG = the Team's whole Google source.
  const unit_members: Set<string> | null = google ? null : await unit_people(ctx, team, params['unit'] ?? null)
  const readsTeam = Boolean(ctx['team_read_access']) || ['ceo', 'leader', 'rewards_reader'].includes(ctx['role'])
  // A changed roster must not remove already published costs from a Team.
  // Retain the recorded identity; never reassign money to today's employee.
  if (readsTeam && !params['employee'] && unit_members === null && !google) {
    const present = new Set(sheet['groups']['employee_uuid'].map((p: any) => p['employee_uuid']))
    // Same rows as joining the coverage table, but as EXISTS limited to the period.
    const historical = (await db.query(`SELECT DISTINCT d.employee_uuid, d.employee_name, d.employee_code
      FROM crm_domain_campaignday d JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id
        JOIN crm_domain_campaignaccount a ON a.uuid = r.account_id JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
      WHERE d.team_uuid = $1 AND d.employee_uuid IS NOT NULL AND d.date BETWEEN $2 AND $3 AND r.status = 'complete' AND c.team_uuid = $1
        AND EXISTS (SELECT 1 FROM crm_domain_campaigncoverage cc WHERE cc.reset_id = d.reset_id AND cc.account_id = r.account_id
                    AND cc.date = d.date AND cc.date BETWEEN $2 AND $3)
        AND NOT (d.spend = 0)`, [team, start, end])).rows
    for (const row of historical as any[]) {
      const eid = String(row.employee_uuid)
      if (present.has(eid)) continue
      present.add(eid)
      const person = { key: `${team}/${eid}`, employee_uuid: eid, team_uuid: team,
        name: row.employee_name || 'Nhân sự trong lịch sử', employee_code: row.employee_code }
      sheet['groups']['employee_uuid'].push(person)
      sheet['groups']['employee_date'].push(...period.map(day => ({ ...person, date: day, value: null, count: null, ad_cost: null })))
    }
  }
  const everyone: any[] = ctx['performance_employees'] ?? ctx['employees']
  let refs: any[] = everyone.filter(e => e['team_uuid'] === team)
  if (unit_members !== null) {
    for (const key of ['employee_uuid', 'employee_date']) {
      sheet['groups'][key] = sheet['groups'][key].filter((r: any) => unit_members.has(String(r['employee_uuid'] ?? 'None')))
    }
    refs = refs.filter(e => unit_members.has(String(e['uuid'])))
  }
  const former = new Map<string, any>()
  for (const e of ctx['former_employees'] ?? []) if (e['team_uuid'] === team) former.set(String(e['uuid']), e)
  if (google) {
    const have = new Set(refs.map(r => r['uuid']))
    refs = [...refs, ...[...former.values()].filter(e => !have.has(e['uuid']))]
  }
  const known = new Set(refs.map(e => e['uuid']))
  refs = [...refs, ...sheet['groups']['employee_uuid'].filter((p: any) => !known.has(p['employee_uuid'])).map((p: any) => ({ uuid: p['employee_uuid'] }))]
  const product_view = params['view'] === 'product_day'
  // Product costs need spending traces, not the zero-spend campaign inventory.
  // Coverage still determines confirmed zero versus missing data independently.
  const show_unassigned = readsTeam && !params['employee'] && unit_members === null
  let costs: any, issues: string[], signature: string, traces: any
  if (google) {
    [costs, issues, signature, traces] = await google_cost.converted(ctx, team, start, end, refs, { include_traces: product_view, nonzero_only: product_view, account_uuid: selected_account, include_unassigned: show_unassigned })
  } else {
    [costs, issues, signature, traces] = await converted(team, start, end, refs, override, product_view, product_view, selected_account, show_unassigned)
  }
  // Owners found by campaign code (GG), or for FB by the Team's Ads code table (26/11/2026), but missing from the
  // Sheet roster still get their row. FB adds only code-table owners and only in the whole-Team view, so a person
  // hidden on purpose (own-row viewers, employee filter) stays hidden.
  const present = new Set<string>(sheet['groups']['employee_uuid'].map((p: any) => p['employee_uuid']))
  const named = new Map<string, any>()
  for (const e of [...everyone, ...former.values()]) named.set(String(e['uuid']), e)
  const spendersOf = () => {
    const out = new Set<string>()
    for (const [k, data] of entriesOf(costs)) {
      const [eid] = split_key(k)
      if (eid !== UNASSIGNED && !decOr0(data['ad_cost']).isZero()) out.add(eid)
    }
    return out
  }
  let spenders = spendersOf()
  if (!google) {
    // 26/11/2026: also the Team's ERP people named by their MRE code (a late join day hides them from the roster).
    const allowed = show_unassigned
      ? new Set([...(await team_code_owners(team)).map(([, owner]) => owner), ...refs.filter(e => e['code']).map(e => String(e['uuid']))])
      : new Set<string>()
    spenders = new Set([...spenders].filter(e => allowed.has(e)))
  }
  for (const eid of [...spenders].filter(e => !present.has(e)).sort(textCmp)) {
    const who = named.get(eid) ?? {}
    const person = { key: `${team}/${eid}`, employee_uuid: eid, team_uuid: team,
      name: who['name'] || 'Nhân sự trong lịch sử', employee_code: who['code'] ?? '' }
    sheet['groups']['employee_uuid'].push(person)
    sheet['groups']['employee_date'].push(...period.map(day => ({ ...person, date: day, value: null, count: null, ad_cost: null })))
  }
  if (unit) {
    // User 19/11/2026 (third reminder): GG people go to the GG table, FB people to the FB table; a split
    // Team's two tables never list each other's staff. Someone with cost in this unit always stays.
    // User 01/12/2026 (ADR-0094): so does someone with an order of this platform.
    const { title_people, unit_sellers } = await import('./ads_units.js')
    const google_staff: Set<string> = await title_people(ctx, team, 'GG')
    const kept = spendersOf()
    for (const e of await unit_sellers(ctx, team, unit, period)) kept.add(String(e))
    const keep = google ? (eid: string) => google_staff.has(eid) || kept.has(eid) : (eid: string) => !google_staff.has(eid) || kept.has(eid)
    for (const key of ['employee_uuid', 'employee_date']) {
      sheet['groups'][key] = sheet['groups'][key].filter((r: any) => keep(String(r['employee_uuid'] ?? 'None')))
    }
    // User 09/12/2026: a Sheet number has no platform, so it belongs to the person's own table only (GG staff by
    // title in GG, everyone else in FB). Kept in the other table for its costs or orders, the row shows no Sheet sales.
    const { sheet_covered_days } = await import('./webcake_reporting.js')
    const sheet_days = await sheet_covered_days(team, period)
    for (const r of sheet['groups']['employee_date']) {
      const own = google_staff.has(String(r['employee_uuid'] ?? 'None'))
      if (own !== google && sheet_days.has(String(r['date']).slice(0, 10))) {
        r['count'] = null
        r['value'] = null
      }
    }
  }
  const { daily_ratio_available } = await import('./report_ratios.js')
  const daily: any[] = []
  for (const row of sheet['groups']['employee_date']) {
    const data = cell_of(costs, row['employee_uuid'], row['date']) ?? { ad_cost: null, cost_complete: false }
    const cell: Record<string, any> = { ...row, ...data, ratio_scope: 'configured_sources', ratio_scope_mismatch: Boolean(selected_account) }
    cell['ratio_applicable'] = daily_ratio_available(cell)
    daily.push(cell)
  }
  const people: any[] = sheet['groups']['employee_uuid'].map((p: any) => ({
    key: p['key'], team_uuid: p['team_uuid'], employee_uuid: p['employee_uuid'], name: p['name'], employee_code: p['employee_code'],
  }))
  for (const p of people) { // plan approved 20/11/2026: a former person keeps their row, labelled
    const gone = former.get(String(p['employee_uuid'] ?? 'None'))
    if (gone) {
      const day = gone['left_on']
      p['name'] = `${gone['name'] || p['name']} · đã nghỉ${day ? ' ' + day.slice(8, 10) + '/' + day.slice(5, 7) : ''}`
      p['former'] = true
    }
  }
  const unassigned = period.map(day => cell_of(costs, UNASSIGNED, day) ?? {})
  // ADR-0128 (user 03/12/2026): a person is recognised only by the Ads code on their ERP profile. Everything no
  // profile holds yet is one "Chưa nhận diện" row of the Team; filling the code in ERP later moves the past days.
  let unowned_sales = false
  if (show_unassigned) {
    const { unowned_code_sales } = await import('./ads_code_fix.js')
    unowned_sales = (await unowned_code_sales(team, period)).length > 0
  }
  if (show_unassigned && (unowned_sales || unassigned.some(r => !decOr0(r['ad_cost']).isZero()))) {
    const person = { key: `${team}/${UNASSIGNED}`, team_uuid: team, employee_uuid: null, name: UNRECOGNIZED, employee_code: '' }
    people.push(person)
    period.forEach((day, i) => {
      const data = unassigned[i]
      daily.push({ ...person, ...data, date: day, count: null, value: null,
        ad_cost: !decOr0(data['ad_cost']).isZero() ? data['ad_cost'] : null, cost_complete: false, ratio_applicable: false })
    })
  }
  let result: any = summarize_report(daily, people, period, { [team]: true }, 'facebook_sheet')
  result['issues'] = issues
  result['source_signature'] = signature
  const account_ids = new Map<string, string>(accounts.map(a => [pkOf(a), google ? a.customer_id : a.account_id]))
  result['accounts'] = accounts.map(a => ({ uuid: pkOf(a), account_id: account_ids.get(pkOf(a)), name: a.name }))
  result['selected_account'] = selected_account
  if (show_unassigned) {
    let total = D0()
    for (const r of unassigned) total = total.add(decOr0(r['ad_cost']))
    result['unassigned_ad_cost'] = fmt(total)
  }
  result['definitions'] = google
    ? 'CPQC Google (khối GG) = chi phí campaign Google hợp lệ × tỷ giá đã xác nhận cho từng tài khoản; gán nhân sự theo mã đầu tên campaign. Chưa cộng vào tổng Team và xếp hạng.'
    : 'CPQC Facebook = chi phí campaign hợp lệ × tỷ giá đã xác nhận; số đơn/doanh số từ Sheet. Không cộng CPQC Sheet. Phạm vi Facebook, chưa gồm nguồn quảng cáo khác.'
  result['cost_source'] = google ? 'google' : 'facebook'
  if (product_view) {
    let visible_ids = new Set<string>(people.filter(p => p['employee_uuid']).map(p => p['employee_uuid']))
    if (google && show_unassigned) visible_ids.add(UNASSIGNED) // ADR-0096: unrecognised Google campaigns stay visible as "Chưa phân bổ"
    // Product labels are campaign-derived: Ads may inspect only their own labels.
    if (ctx['role'] === 'ads' && !ctx['team_read_access']) {
      if (params['employee'] && params['employee'] !== ctx['employee_uuid']) throw permissionDenied('Chỉ xem sản phẩm của chính mình.')
      visible_ids = new Set([...visible_ids].filter(e => e === ctx['employee_uuid']))
    }
    const names_by_account: Record<string, string> = {}
    for (const a of accounts) names_by_account[account_ids.get(pkOf(a))!] = a.name
    result['product_costs'] = await product_costs(period, costs, traces, visible_ids, team, names_by_account)
    if (show_unassigned) result['product_costs']['unassigned_ad_cost'] = result['unassigned_ad_cost']
    const names = new Map<string, any>(people.map(p => [p['employee_uuid'], p]))
    names.set(UNASSIGNED, { employee_code: '', name: UNRECOGNIZED })
    const unknown = new Set<string>()
    for (const row of result['product_costs']['details']) {
      if (row['employee_uuid'] === UNASSIGNED && 'unrecognized_code' in row) {
        // A campaign of someone not (yet) in ERP, or a name that breaks the CODE - … rule.
        const code = row['unrecognized_code']
        if (code) unknown.add(code)
        row['employee_code'] = ''
        row['employee_name'] = code ? `Chưa nhận diện · ${code}` : 'Chưa nhận diện · tên sai quy tắc'
        continue
      }
      const person = names.get(row['employee_uuid'])
      if (person === undefined) throw new Error(`KeyError: ${row['employee_uuid']}`)
      row['employee_code'] = person['employee_code']
      row['employee_name'] = person['name']
    }
    if (google) result['product_costs']['unrecognized_codes'] = [...unknown].sort(textCmp)
  }
  const { apply_report_sales } = await import('./webcake_reporting.js')
  result = await apply_report_sales(result, params, ctx, period, team)
  const { apply: apply_history } = await import('./sheet_history.js')
  result = await apply_history(result, sheet, params, team, period)
  // ADR-0176: Shopee Ads cost and Shopee orders of each shop holder count in this table (whole Team and FB unit),
  // hence in the Team total and the ranking. Not in the GG unit, nor when one Facebook account is selected.
  const { apply_shopee } = await import('./cpqc_shopee.js')
  const own = ctx['role'] === 'ads' && !ctx['team_read_access'] ? ctx['employee_uuid'] : params['employee']
  let exclude: Set<string> | undefined
  if (unit === 'FB') exclude = (await import('./ads_units.js')).title_people(ctx, team, 'GG')
  return apply_shopee(result, period, { team, unit, selected_account, show_unassigned, only_employee: own ? String(own) : null, named, exclude })
}

/** Conservative grouping, not a canonical Product mapping or spelling correction. */
export function campaign_product(name: string): string {
  const match = /^[^\s-]+\s*-\s*(?:VIT|TEST)\s*-\s*(.+)$/i.exec(name.trim())
  if (!match) return 'Chưa xác định sản phẩm'
  let body = match[1]
  const boundary = /\s*-\s*\[AD[^\]]+\]/i.exec(body)
  if (boundary) body = body.slice(0, boundary.index)
  else if (body.includes('-') || body.includes('[') || body.includes(']')) return 'Chưa xác định sản phẩm'
  return body.split(/\s+/).filter(Boolean).join(' ').toUpperCase() || 'Chưa xác định sản phẩm'
}

export async function product_costs(period: string[], costs: any, traces: any, visible_ids: Set<string>, team: string | null = null,
  account_names: Record<string, string> | null = null): Promise<Record<string, any>> {
  const { load_catalog, resolve_campaign } = await import('./product_mapping.js')
  const catalog: any[] = team ? await load_catalog(team) : []
  const amounts = new Map<string, PyDecimal>() // JSON [product, day]
  const details = new Map<string, [unknown[], PyDecimal, PyDecimal]>()
  const references = new Map<string, string | null>()
  const resolved_names = new Map<string, any>()
  const manual = new Map<string, [unknown[], any]>()
  const addAmount = (product: string, day: string, value: PyDecimal) => {
    const key = JSON.stringify([product, day])
    amounts.set(key, (amounts.get(key) ?? D0()).add(value, 50))
  }
  for (const [k, rows] of entriesOf(traces)) {
    const [eid, day] = split_key(k)
    if (!visible_ids.has(eid)) continue
    for (const row of rows as any[]) {
      if (row['manual']) {
        // ADR-0112: a typed row names its product; one detail row per typed row (editable on its own).
        const product = row['product']
        addAmount(product, day, dec(row['amount']))
        const mk = [day, product, eid, row['manual_uuid']]
        manual.set(JSON.stringify(mk), [mk, row])
        continue
      }
      const isGoogle = row['platform'] === 'google'
      const rk = JSON.stringify([isGoogle, row['name']])
      if (!resolved_names.has(rk)) {
        if (isGoogle) {
          const { product_reference } = await import('./google_cost.js')
          resolved_names.set(rk, await product_reference(row['name'], catalog))
        } else {
          resolved_names.set(rk, resolve_campaign(row['name'], catalog as any))
        }
      }
      const reference = resolved_names.get(rk)
      const product: string = catalog.length || isGoogle ? reference['name'] : campaign_product(row['name'])
      references.set(product, reference['product_uuid'])
      addAmount(product, day, dec(row['amount']))
      // Preserve different source currencies/rates rather than invent a blended rate.
      if (!dec(row['amount']).isZero()) {
        // ADR-0096: unrecognised Google rows keep the code their campaign name starts with.
        const detail_key: unknown[] = [day, product, eid, row['currency'], row['rate'], row['account_id'], ...('unknown_code' in row ? [row['unknown_code']] : [])]
        const dk = JSON.stringify(detail_key)
        const [, amount, spend] = details.get(dk) ?? [detail_key, D0(), D0()]
        details.set(dk, [detail_key, amount.add(dec(row['amount']), 50), spend.add(dec(row['spend']), 50)])
      }
    }
  }
  const sum50 = (values: PyDecimal[]) => values.reduce((a, b) => a.add(b, 50), D0())
  const days: any[] = []
  for (const day of period.map(String)) {
    const cells = [...visible_ids].map(eid => cell_of(costs, eid, day) ?? {})
    const known = cells.filter(c => c['ad_cost'] !== null && c['ad_cost'] !== undefined).map(c => dec(c['ad_cost']))
    days.push({ date: day, ad_cost: known.length ? fmt(sum50(known)) : null,
      complete: cells.length > 0 && cells.every(c => c['cost_complete'] ?? false) })
  }
  const rows: any[] = []
  const productNames = [...new Set([...amounts.keys()].map(k => JSON.parse(k)[0] as string))].sort(textCmp)
  for (const name of productNames) {
    const dailyRows: any[] = []
    for (const day of days) {
      let value: PyDecimal | null = amounts.get(JSON.stringify([name, day['date']])) ?? null
      if (value === null && day['complete']) value = D0()
      // A zero observed in incomplete sources does not prove a zero total.
      if (value !== null && value.isZero() && !day['complete']) value = null
      dailyRows.push({ date: day['date'], ad_cost: value !== null ? fmt(value) : null })
    }
    const known = dailyRows.filter(d => d['ad_cost'] !== null).map(d => dec(d['ad_cost']))
    rows.push({ name, product_uuid: references.get(name) ?? null, ad_cost: known.length ? fmt(sum50(known)) : null, days: dailyRows })
  }
  const knownDays = days.filter(d => d['ad_cost'] !== null).map(d => dec(d['ad_cost']))
  const total = knownDays.length ? fmt(sum50(knownDays)) : null
  const detail_rows: any[] = [...details.values()].sort((a, b) => pyCmp(a[0], b[0])).map(([key, amount, spend]) => ({
    date: key[0], product: key[1], product_uuid: references.get(key[1] as string) ?? null, employee_uuid: key[2],
    currency: key[3], rate: key[4], ad_cost: fmt(amount), note: 'AGENCY',
    ads_spend: fmt(spend), account_name: (account_names || {})[key[5] as string] ?? '',
    ...(key.length > 6 ? { unrecognized_code: key[6] } : {}),
    source_row: sha256hex(pyJsonDumps(key)).slice(0, 24),
  }))
  for (const [[day, product, eid, uuid], r] of [...manual.values()].sort((a, b) => pyCmp(a[0], b[0])) as [[string, string, string, string], any][]) {
    detail_rows.push({ date: day, product, product_uuid: references.get(product) ?? null, employee_uuid: eid,
      currency: r['currency'], rate: r['rate'], ad_cost: r['amount'], note: r['note'],
      ads_spend: r['spend'], account_name: r['account_label'], manual: true, manual_uuid: uuid,
      created_by: r['created_by'], version: r['version'], source_row: 'manual:' + uuid })
  }
  detail_rows.sort((a, b) => pyCmp([a['date'], a['product'], String(a['employee_uuid'])], [b['date'], b['product'], String(b['employee_uuid'])]))
  return { rows, days, ad_cost: total, details: detail_rows, complete: days.length > 0 && days.every(d => d['complete']) }
}

const isCeo = (request: Ctx) => { if (request.auth['role'] !== 'ceo') throw permissionDenied() }

export const PolicyView = defineView({
  async get(request: Ctx) {
    isCeo(request)
    const team: string = await (await campaigns()).allowed_team(request.auth, request.query['team'] ?? null)
    const db = currentDb()
    const accounts = (await db.query(`SELECT a.* FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
      WHERE c.team_uuid = $1 AND a.available ORDER BY a.name`, [team])).rows
    const history = (await db.query(`SELECT * FROM crm_domain_cpqcpolicy WHERE team_uuid = $1 AND committed_at IS NOT NULL
      ORDER BY committed_at DESC LIMIT 30`, [team])).rows
    return {
      accounts: accounts.map((a: any) => ({ account_id: a.account_id, name: a.name, currency: a.currency, timezone: a.timezone })),
      history: history.map((p: any) => ({ uuid: String(p.uuid), from: isoDay(p.date_from), to: isoDay(p.date_to), rules: p.rules,
        evidence: p.evidence, committed_at: drfJsonDateTime(p.committed_at) })),
    }
  },

  async post(request: Ctx) {
    isCeo(request)
    const data = request.data
    if (!isDict(data) || Object.keys(data).some(k => !['team', 'from', 'to', 'rules', 'evidence', 'inventory_complete'].includes(k))) {
      throw validationError('Trường cấu hình không hợp lệ.')
    }
    const team: string = await (await campaigns()).allowed_team(request.auth, data['team'] ?? null)
    const period = dates(data['from'] ?? null, data['to'] ?? null)
    const evidence = 'evidence' in data ? data['evidence'] : ''
    if (typeof evidence !== 'string' || !(Array.from(evidence.trim()).length >= 10 && Array.from(evidence.trim()).length <= 2000)) {
      throw validationError('Ghi căn cứ tỷ giá, quy tắc lọc và phạm vi tài khoản (10–2000 ký tự).')
    }
    if (typeof data['inventory_complete'] !== 'boolean') throw validationError('Xác nhận rõ phạm vi nguồn.')
    const draft = await atomic(async () => {
      const q = currentDb()
      await writeLock()
      await q.query('SELECT uuid FROM crm_domain_campaignconnection WHERE team_uuid = $1 FOR UPDATE', [team])
      const [accounts, covers, , signature] = await sources(team, period[0], period[period.length - 1])
      const rules = rules_input('rules' in data ? data['rules'] : {}, accounts)
      if (rules.mode === 'selected') {
        const ids = covers.map(c => c.reset_id)
        const known = new Set((ids.length ? (await q.query(`SELECT DISTINCT a.account_id, d.campaign_id FROM crm_domain_campaignday d
            JOIN crm_domain_campaignreset r ON r.uuid = d.reset_id JOIN crm_domain_campaignaccount a ON a.uuid = r.account_id
          WHERE d.reset_id = ANY($1::uuid[]) AND d.date BETWEEN $2 AND $3`, [ids, period[0], period[period.length - 1]])).rows : [])
          .map((r: any) => JSON.stringify([r.account_id, r.campaign_id])))
        if (rules.campaigns.some(key => !known.has(JSON.stringify(key.split('/'))))) {
          throw validationError('Campaign chưa có trong snapshot của kỳ; lấy đủ nguồn và kiểm tra mã trước.')
        }
      }
      const { randomUUID } = await import('node:crypto')
      const uuid = randomUUID()
      const draft: any = { uuid, pk: uuid, team_uuid: team, actor_uuid: request.auth['employee_uuid'], date_from: period[0],
        date_to: period[period.length - 1], rules, evidence: evidence.trim(), inventory_complete: data['inventory_complete'],
        baseline: signature, committed_at: null }
      const before = await report_cpqc(data, request.auth)
      const after = await report_cpqc(data, request.auth, draft)
      const sheet = await report_sheet(data, request.auth)
      const preview: any = { before: before['metrics'], after: after['metrics'], sheet: sheet['metrics'], issues: after['issues'], people: after['groups']['employee_uuid'] }
      const original = new Map<string, any>(sheet['groups']['employee_uuid'].map((p: any) => [p['key'], p['ad_cost'] ?? null]))
      for (const person of preview['people']) {
        person['sheet_ad_cost'] = original.get(person['key']) ?? null
        person['difference'] = person['ad_cost'] !== null && person['ad_cost'] !== undefined && person['sheet_ad_cost'] !== null
          ? dec(person['ad_cost']).sub(dec(person['sheet_ad_cost']), 50).toString() : null
      }
      draft.preview = preview
      await create('CpqcPolicy', { uuid, team_uuid: team, actor_uuid: draft.actor_uuid, date_from: draft.date_from, date_to: draft.date_to,
        rules, evidence: draft.evidence, inventory_complete: draft.inventory_complete, baseline: signature, preview, created_at: now() })
      return draft
    })
    return respond(201, { uuid: draft.uuid, ...draft.preview })
  },
})

export const PolicyCommitView = defineView({
  async post(request: Ctx) {
    isCeo(request)
    const uuid = request.params['uuid']
    return atomic(async () => {
      const q = currentDb()
      await writeLock()
      let p = (await q.query('SELECT * FROM crm_domain_cpqcpolicy WHERE uuid = $1', [uuid])).rows[0]
      if (!p) throw notFound()
      const team: string = await (await campaigns()).allowed_team(request.auth, String(p.team_uuid))
      if (String(p.actor_uuid) !== request.auth['employee_uuid']) throw permissionDenied()
      await q.query('SELECT uuid FROM crm_domain_campaignconnection WHERE team_uuid = $1 FOR UPDATE', [team])
      p = (await q.query('SELECT * FROM crm_domain_cpqcpolicy WHERE uuid = $1 FOR UPDATE', [uuid])).rows[0]
      if (p.committed_at) return { uuid: String(p.uuid), committed_at: drfJsonDateTime(p.committed_at) }
      const data = request.data
      if (!isDict(data) || Object.keys(data).length !== 1 || !('confirmed' in data) || data['confirmed'] !== true) {
        throw validationError('Cần xác nhận căn cứ tính và chênh lệch.')
      }
      if ((await sources(team, isoDay(p.date_from), isoDay(p.date_to)))[3] !== p.baseline) {
        return respond(409, { detail: 'Nguồn hoặc quy tắc đã thay đổi. Xem trước lại.' })
      }
      const at = now()
      await q.query('UPDATE crm_domain_cpqcpolicy SET committed_at = $2 WHERE uuid = $1', [uuid, at])
      const { record_publication } = await import('./report_publication.js')
      await record_publication('policy', p.uuid, isoDay(p.date_from), isoDay(p.date_to))
      await createAudit({ actor_uuid: request.auth['employee_uuid'], action: 'cpqc.policy.publish', kind: 'cpqc', object_uuid: p.uuid,
        before: {}, after: { policy_uuid: String(p.uuid) } })
      return { uuid: String(p.uuid), committed_at: drfJsonDateTime(at) }
    })
  },
})

/** int(text) for a query parameter (ValueError -> null). */
function pyInt(text: unknown): number | null {
  const s = String(text).trim()
  if (!/^[+-]?\d+(?:_\d+)*$/.test(s)) return null
  return Number(s.replace(/_/g, ''))
}

export const TraceView = defineView({
  async get(request: Ctx) {
    const ctx = request.auth
    if (ctx['role'] === 'accountant' && !ctx['team_read_access']) throw permissionDenied()
    const { allowed_team, identifier } = await campaigns()
    const team: string = await allowed_team(ctx, request.query['team'] ?? null)
    const eid: string = await identifier(request.query['employee'] ?? null)
    let refs: any[] = (ctx['performance_employees'] ?? ctx['employees']).filter((e: any) => e['team_uuid'] === team)
    const { selected_unit } = await import('./ads_units.js')
    // ADR-0096: a GG unit cell is Google spend; its detail lists the stored Google campaigns.
    const google = (await selected_unit(ctx, team, request.query['unit'] ?? null)) === 'GG'
    if (google) { // people who left keep the Google costs of the days they ran, as in the GG table
      const have = new Set(refs.map(r => r['uuid']))
      refs = [...refs, ...(ctx['former_employees'] ?? []).filter((e: any) => e['team_uuid'] === team && !have.has(e['uuid']))]
    }
    if (!refs.some(e => e['uuid'] === eid) || (ctx['role'] === 'ads' && !ctx['team_read_access'] && eid !== ctx['employee_uuid'])) throw permissionDenied()
    const day = request.query['date'] ?? null
    const period = dates(day, day)
    const pageOf = () => {
      const page = pyInt(request.query['page'] ?? '1')
      if (page === null || !(page > 0)) throw validationError('Trang không hợp lệ.')
      return page
    }
    if (google) {
      const { trace } = await import('./google_trace.js')
      const page = pageOf()
      const account = request.query['account'] ? await identifier(request.query['account']) : null
      return trace(ctx, team, eid, period[0], refs, account, page)
    }
    const [readable_accounts, selected_account] = await report_accounts(ctx, team, request.query['account'] ?? null)
    const { POLICY: HISTORY_POLICY } = await import('./sheet_history.js')
    const history = (await currentDb().query(`SELECT 1 FROM crm_domain_sheetday s JOIN crm_domain_importbatch b ON b.uuid = s.batch_id
      WHERE s.team_uuid = $1 AND s.date = $2 AND b.result -> 'history_policy' = to_jsonb($3::text) LIMIT 1`, [team, period[0], HISTORY_POLICY])).rows.length
    if (history) {
      const historical = await report_cpqc({ team, employee: eid, from: day, to: day, ...(selected_account ? { account: selected_account } : {}) }, ctx)
      const cell = historical['groups']['employee_date'].find((r: any) => r['employee_uuid'] === eid) ?? {}
      return {
        can_refresh: false, refresh_unavailable_reason: 'Ngày này dùng nguồn lịch sử đã chốt.', source_status: null, date: day, employee_uuid: eid,
        calculation: { ad_cost: cell['ad_cost'] ?? null, cost_complete: cell['cost_complete'] ?? false, policy_uuid: cell['version'] ?? null },
        source: 'sheet_history', rows: [], count: 0, page: 1, currencies: [],
        issues: ['Số lịch sử đã đối chiếu từ Sheet; không phải tổng campaign Facebook của ngày này.'],
      }
    }
    const { report_snapshot } = await import('./report_snapshot.js')
    const { source_status, refresh_permission } = await import('./cpqc_trace_status.js')
    const [result, issues, traces, provenance] = await report_snapshot(async () => {
      const [r, i, , t] = await converted(team, period[0], period[0], refs, null, true, true, selected_account)
      const s = await source_status(team, eid, period[0], readable_accounts, selected_account)
      return [r, i, t, s] as const
    })
    const page = pageOf()
    const rows = ((cell_of(traces, eid, day) ?? []) as any[]).filter(row => dec(row['spend']).gt(0))
    rows.sort((a, b) => -dec(a['amount']).cmp(dec(b['amount'])) || textCmp(a['account_id'], b['account_id']) || textCmp(a['campaign_id'], b['campaign_id']))
    const [can_refresh, reason] = await refresh_permission(ctx, team, period[0])
    return {
      can_refresh, refresh_unavailable_reason: reason, source_status: provenance, date: day, employee_uuid: eid,
      calculation: cell_of(result, eid, day) ?? null, rows: rows.slice((page - 1) * 50, page * 50), count: rows.length, page, issues,
      currencies: [...new Set(rows.map(r => r['currency'] as string))].sort(textCmp),
    }
  },
})
