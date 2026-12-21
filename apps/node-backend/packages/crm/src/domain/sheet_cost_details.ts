// Port of crm_domain/sheet_cost_details.py: separate Sheet cost detail snapshots. No recalculation of copied CPQC.
import { createHash } from 'node:crypto'
import { atomic, currentDb, permissionDenied } from '@mrerp/core'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { PyValueError, pyCsvRead, pyIsoUtc, validYmd, ymd } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { get_or_create } from './models.js'
import type { SheetCostSnapshot } from './models.js'

/** WriteLock.objects.select_for_update().get(pk=1) (DoesNotExist when the row is missing, as in Django). */
async function lock_writes(): Promise<void> {
  const r = await currentDb().query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
  if (!r.rows.length) throw new Error('WriteLock matching query does not exist.')
}

/** datetime.strptime(f'{day}/{year}', '%d/%m/%Y').date().isoformat() */
function strptime_dmy(text: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
  if (!m || !validYmd(+m[3], +m[2], +m[1])) throw new PyValueError(`time data '${text}' does not match format '%d/%m/%Y'`)
  return ymd(+m[3], +m[2], +m[1])
}

export async function import_details(tsv: string, { team, employees, year, source, observed_at }: {
  team: string; employees: any[]; year: number | string; source: string; observed_at: Date | string
}): Promise<SheetCostSnapshot> {
  const codes = new Map<string, any[]>()
  for (const person of employees) {
    if (person.team_uuid === team) {
      if (!codes.has(person.code)) codes.set(person.code, [])
      codes.get(person.code)!.push(person)
    }
  }
  const rows: any[] = []
  const lines = pyCsvRead(tsv, '\t')
  for (let i = 0; i < lines.length; i++) {
    const index = i + 1, cells = lines[i]
    if (!cells.some(c => c)) continue
    if (cells.length !== 8 || (codes.get(cells[2]) ?? []).length !== 1) {
      throw new PyValueError(`Invalid columns or ambiguous ERP code at row ${index}`)
    }
    const [day, product, code, note, amount, rate, spend, account] = cells
    const number = (value: string): string => {
      // Decimal(...) on junk raises decimal.InvalidOperation (not ValueError), like Python.
      const result = PyDecimal.of(value.trim().replace(/\./g, '').replace(/,/g, '.'))
      if (!result.isFinite() || result.lt(0)) throw new PyValueError(`Invalid amount at row ${index}`)
      return result.toString()
    }
    const employee = codes.get(code)![0]
    if (!product.trim()) throw new PyValueError(`Missing product at row ${index}`)
    rows.push({
      date: strptime_dmy(`${day}/${year}`),
      product, employee_uuid: employee.uuid, employee_code: code,
      employee_name: employee.name, note, ad_cost: number(amount),
      rate: number(rate), ads_spend: number(spend), account_name: account, currency: '', source_row: index,
    })
  }
  if (!rows.length) throw new PyValueError('No detail rows')
  const digest = createHash('sha256').update('sheet-cost-detail-v2\n' + tsv, 'utf8').digest('hex')
  return atomic(async () => {
    await lock_writes()
    const [snapshot] = await get_or_create('SheetCostSnapshot', { team_uuid: team, sha256: digest },
      { defaults: { source, observed_at: observed_at instanceof Date ? observed_at.toISOString() : observed_at, rows } })
    return snapshot as SheetCostSnapshot
  })
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** period: ISO dates; teams: Team uuids (any iterable of keys, e.g. Object.keys of the report teams). */
export async function report_details(period: string[], teams: Iterable<string> | Record<string, unknown>, employee: string | null | undefined, ctx: any,
  in_unit: (team: string, person: unknown) => boolean = () => true) {
  if (ctx.role === 'ads' && !ctx.team_read_access) {
    if (employee && employee !== ctx.employee_uuid) throw permissionDenied('Chỉ được xem chi tiết chi phí của mình.')
    employee = ctx.employee_uuid
  }
  const teamIds = Symbol.iterator in Object(teams) ? [...(teams as Iterable<string>)] : Object.keys(teams)
  const snapshots = teamIds.length ? (await currentDb().query<SheetCostSnapshot>(
    `SELECT * FROM crm_domain_sheetcostsnapshot WHERE team_uuid = ANY($1::uuid[]) ORDER BY observed_at DESC, created_at DESC`,
    [teamIds])).rows : []
  const latest = new Map<string, SheetCostSnapshot>()
  for (const snapshot of snapshots) if (!latest.has(String(snapshot.team_uuid))) latest.set(String(snapshot.team_uuid), snapshot)
  if (!latest.size) return null
  const dates = new Set(period.map(String))
  const details: any[] = []
  for (const snapshot of latest.values()) {
    for (const row of snapshot.rows) {
      if (dates.has(row.date) && (!employee || row.employee_uuid === employee) && in_unit(String(snapshot.team_uuid), row.employee_uuid)) details.push({ ...row, source_row: `${snapshot.uuid}/${row.source_row}` })
    }
  }
  details.sort((a, b) => cmp(a.date, b.date) || cmp(a.employee_code, b.employee_code) || cmp(a.product, b.product) || cmp(a.source_row, b.source_row))
  const products = new Map<string, PyDecimal>(), days = new Map<string, PyDecimal>()
  for (const row of details) {
    products.set(row.product, (products.get(row.product) ?? PyDecimal.of('0')).add(PyDecimal.of(row.ad_cost)))
    days.set(row.date, (days.get(row.date) ?? PyDecimal.of('0')).add(PyDecimal.of(row.ad_cost)))
  }
  let total = PyDecimal.of('0')
  for (const v of products.values()) total = total.add(v)
  const observed = [...latest.values()].map(s => s.observed_at).reduce((a, b) => (Date.parse(pgTs(b)) > Date.parse(pgTs(a)) || (Date.parse(pgTs(b)) === Date.parse(pgTs(a)) && micro(b) > micro(a)) ? b : a))
  // Observed rows do not certify absence of costs on other dates or people.
  return {
    details,
    rows: [...products.entries()].sort((a, b) => cmp(a[0], b[0])).map(([name, t]) => ({ name, ad_cost: t.toString(), days: [] })),
    days: period.map(d => ({ date: String(d), ad_cost: days.has(String(d)) ? days.get(String(d))!.toString() : null, complete: false })),
    ad_cost: details.length ? total.toString() : null, complete: false,
    source_label: 'CHI PHÍ · Giá trị hiển thị đã sao chép',
    observed_at: pyIsoUtc(observed),
  }
}

/** Postgres timestamptz text -> something Date.parse accepts. */
function pgTs(raw: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/.exec(String(raw).trim())
  if (!m) return String(raw)
  let tz = m[4] ?? 'Z'
  if (/^[+-]\d{2}$/.test(tz)) tz += ':00'
  return `${m[1]}T${m[2]}${tz}`
}
function micro(raw: string): string {
  return (/\.(\d{1,6})/.exec(String(raw))?.[1] ?? '').padEnd(6, '0')
}
