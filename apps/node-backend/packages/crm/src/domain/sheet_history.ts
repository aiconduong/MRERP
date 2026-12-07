// Port of crm_domain/sheet_history.py: explicit historical report publications; never manufacture transactional orders.
import { createHash } from 'node:crypto'
import { atomic, currentDb, localDate, now, permissionDenied, validationError } from '@mrerp/core'
import { PyDecimal, PyInvalidOperation, pyFloatStr } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { pyIsoUtc, pyJsonDumps, pyStrip } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { create } from './models.js'
import { record_publication } from './report_publication.js'
import { baseline, conflict, dates, person_refs, summarize_report, truthy, update_or_create_day, writer } from './sheet_metrics.js'

export const POLICY = 'sheet-history-gross-v1'

const ZERO = () => PyDecimal.of('0')
/** Python str(value) of a JSON value, then Decimal(...). */
function pyStr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : pyFloatStr(value)
  return String(value)
}
const D = (v: unknown) => PyDecimal.of(pyStr(v))
const isInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v)
const upper = (s: unknown) => pyStrip(String(s)).toUpperCase()

export function amount(value: unknown): string {
  try {
    const n = PyDecimal.of(pyStr(value))
    if (!n.isFinite() || n.lt(0) || n.ge('1e18') || n.exp < -6) throw new Error()
    return n.toFixedPy()
  } catch (e) {
    if (e instanceof PyInvalidOperation || e instanceof Error) throw validationError('Số tiền lịch sử không hợp lệ.')
    throw e
  }
}

export async function prepare(payload: any, ctx: any): Promise<Record<string, any[]>> {
  writer(ctx)
  const team = payload.team_uuid
  if (!(ctx.teams ?? []).some((t: any) => t.uuid === team)) throw permissionDenied('Team ngoài phạm vi hiện tại.')
  const period = dates(payload.period[0], payload.period[1])
  if (period[period.length - 1] >= localDate(now())) throw validationError('Chỉ công bố lịch sử đã kết thúc ngày.')
  if (!truthy(payload.source) || payload.sheet_sales_factor !== '0.9') throw validationError('Thiếu nguồn và căn cứ doanh số trước hệ số.')
  const { source_references } = await import('./campaign_identity.js')
  const refs: any[] = await source_references((ctx.employees ?? []).filter((e: any) => e.team_uuid === team))
  const codes = new Map<string, Map<string, any>>()
  const codeMap = (c: string) => { let m = codes.get(c); if (!m) { m = new Map(); codes.set(c, m) } return m }
  for (const e of refs) codeMap(upper(e.code)).set(e.uuid, e)
  // An operational publication may carry an explicitly confirmed legacy code.
  // It never changes ERP identity or silently overrides an existing binding.
  const employees = new Map<string, any>()
  for (const e of ctx.employees ?? []) if (e.team_uuid === team) employees.set(e.uuid, e)
  for (const alias of payload.confirmed_employee_mappings ?? []) {
    const code = upper(pyStr(alias.code))
    const uid = alias.employee_uuid
    if (!code || !employees.has(uid) || !truthy(alias.reason)) throw validationError('Liên kết nhân sự lịch sử thiếu xác nhận hoặc ngoài Team.')
    const existing = codes.get(code)
    if (existing && existing.size && !(existing.size === 1 && existing.has(uid))) throw validationError('Liên kết lịch sử xung đột mã nhân sự hiện tại.')
    codeMap(code).set(uid, { ...employees.get(uid), code })
  }
  const days: Record<string, any[]> = {}
  for (const d of period) days[d] = []
  const seen = new Set<string>()
  for (const row of payload.cells) {
    const day = row.date, code = upper(row.employee_code)
    const matches = codes.get(code) ?? new Map()
    if (!(day in days) || matches.size !== 1) throw validationError(`Ngày hoặc mã nhân sự chưa khớp duy nhất: ${code}, ${pyStr(day)}.`)
    const ref = [...matches.values()][0]
    const key = `${day}\u0000${ref.uuid}`
    if (seen.has(key)) throw validationError('Trùng ô nhân sự/ngày.')
    seen.add(key)
    const count = row.count
    if (!isInt(count) || count < 0) throw validationError('Số đơn phải là số nguyên không âm.')
    const products: any[] = []
    for (const p of row.products) {
      if (!isInt(p.count) || p.count < 0) throw validationError('Số đơn sản phẩm không hợp lệ.')
      products.push({ name: pyStrip(pyStr(p.name)), count: p.count, value: amount(p.value) })
    }
    const value = amount(row.value), cost = amount(row.ad_cost)
    const productCount = products.reduce((s, p) => s + p.count, 0)
    const productValue = products.reduce((s: PyDecimal, p) => s.add(PyDecimal.of(p.value)), ZERO())
    if (productCount !== count || !productValue.eq(PyDecimal.of(value))) throw validationError('Tổng sản phẩm không khớp doanh số/số đơn nhân sự.')
    const details: any[] = []
    for (const d of payload.cost_details) {
      if (d.date === day && upper(d.employee_code) === code) {
        const picked: any = {}
        for (const k of ['product', 'account_name', 'rate', 'spend', 'note', 'source_row']) {
          if (!(k in d)) throw new Error(`KeyError: '${k}'`)
          picked[k] = d[k]
        }
        details.push({ ...picked, ad_cost: amount(d.ad_cost) })
      }
    }
    if (!details.reduce((s: PyDecimal, d) => s.add(PyDecimal.of(d.ad_cost)), ZERO()).eq(PyDecimal.of(cost))) throw validationError('Tổng chi phí chi tiết không khớp nhân sự.')
    days[day].push({
      employee_uuid: ref.uuid, employee_code: code, name: ref.name,
      count, value, ad_cost: cost, history_policy: POLICY,
      history_ad_cost: cost, history_value: value, history_count: count,
      history_products: products, history_costs: details,
    })
  }
  const owners = Object.values(days).map(ps => new Set(ps.map(p => p.employee_uuid)))
  const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(x => b.has(x))
  if (!owners.length || !owners[0].size || owners.some(s => !same(s, owners[0]))) throw validationError('Mỗi ngày phải có đầy đủ cùng danh sách nhân sự, kể cả số 0.')
  // Detail rows not represented by an aggregate must never disappear silently.
  const keys = new Set((payload.cells as any[]).map(r => `${upper(r.employee_code)}\u0000${r.date}`))
  if ((payload.cost_details as any[]).some(d => !keys.has(`${upper(d.employee_code)}\u0000${d.date}`))) throw validationError('Chi phí có dòng ngoài phạm vi tổng hợp.')
  return days
}

/** Operational import with optimistic baseline, immutable evidence and repeat safety. */
export async function publish(payload: any, ctx: any, { expected_baseline, reason }: { expected_baseline: Record<string, string>; reason: string }) {
  const days = await prepare(payload, ctx)
  const team = payload.team_uuid
  const period = dates(payload.period[0], payload.period[1])
  const digest = createHash('sha256').update(pyJsonDumps([POLICY, team, days, payload.source], { sort_keys: true }), 'utf8').digest('hex')
  if (!reason || reason.length > 2000) throw validationError('Cần lý do công bố lịch sử.')
  return atomic(async () => {
    const db = currentDb()
    const lock = await db.query('SELECT id FROM crm_domain_writelock WHERE id = 1 FOR UPDATE')
    if (!lock.rows.length) throw new Error('WriteLock matching query does not exist.')
    const old: any = (await db.query(
      `SELECT * FROM crm_domain_importbatch WHERE kind = 'sheet_metrics' AND sha256 = $1 AND committed_at IS NOT NULL ORDER BY uuid ASC LIMIT 1`, [digest])).rows[0]
    if (old) {
      let all = true
      for (const d of period) {
        const r = await db.query('SELECT 1 FROM crm_domain_sheetday WHERE team_uuid = $1 AND date = $2 AND batch_id = $3 LIMIT 1', [team, d, old.uuid])
        if (!r.rows.length) { all = false; break }
      }
      if (all) return old
      throw conflict('Bản cũ đã được thay thế; không phát hành lại ngầm.')
    }
    const current = await baseline(team, period)
    const sameBaseline = Object.keys(current).length === Object.keys(expected_baseline ?? {}).length
      && Object.entries(current).every(([k, v]) => (expected_baseline as any)?.[k] === v)
    if (!sameBaseline) throw conflict('Lịch sử đã thay đổi; kiểm tra lại trước khi ghi.')
    const pm = await import('./product_mapping.js')
    let catalog = await pm.load_catalog(team)
    const names = new Set<string>()
    for (const rows of Object.values(days)) for (const r of rows) for (const p of r.history_products) names.add(p.name)
    for (const rows of Object.values(days)) for (const r of rows) for (const d of r.history_costs) names.add(d.product)
    for (const name of [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      if (!truthy(name)) continue
      const ref = await pm.lookup(name, catalog)
      if (ref.reason === 'ambiguous_alias') throw validationError('Sản phẩm Sheet có tên ghép mơ hồ: ' + name)
      if (ref.product_uuid) continue
      if (name.length > 200 || pm.key(name).length > 200) throw validationError('Tên sản phẩm lịch sử vượt giới hạn.')
      const name_key = pm.key(name)
      const found = (await db.query('SELECT * FROM crm_domain_productreference WHERE team_uuid = $1 AND name_key = $2 LIMIT 1', [team, name_key])).rows[0]
      if (!found) {
        const product = await create('ProductReference', { team_uuid: team, name_key, name, evidence: { source: payload.source, purpose: POLICY } })
        await create('Audit', {
          actor_uuid: ctx.employee_uuid, action: 'product.history.reference',
          kind: 'product_reference', object_uuid: product.uuid, after: { name, source: payload.source }, reason,
        })
      }
      catalog = await pm.load_catalog(team)
    }
    const previous = (await db.query<{ date: string; batch_id: string; people: any }>(
      'SELECT date, batch_id, people FROM crm_domain_sheetday WHERE date = ANY($1::date[]) AND team_uuid = $2', [period, team])).rows
      .map(r => ({ date: String(r.date), batch_id: String(r.batch_id), people: r.people }))
    const stamp = now()
    const fields = {
      kind: 'sheet_metrics', actor_uuid: ctx.employee_uuid,
      filename: 'Historical Sheet publication', storage_key: '', sha256: digest,
      expires_at: new Date(stamp.getTime() + 90 * 86400000), team_uuids: [team], baseline: current,
      committed_at: stamp, result: {
        history_policy: POLICY, from: period[0], to: period[period.length - 1],
        source: payload.source, sales_basis: 'gross-before-90-percent', reason,
        confirmed_employee_mappings: payload.confirmed_employee_mappings ?? [],
        days, previous,
      },
    }
    const saved = await create('ImportBatch', fields)
    const batch: any = { ...saved, ...fields, rows: [], errors: [], purged_at: null, version: 1 }
    for (const [day, people] of Object.entries(days)) {
      for (const person of people) {
        person.sources = Object.fromEntries(['orders', 'costs'].map(s => [s, { batch_uuid: String(batch.uuid), published_at: pyIsoUtc(stamp) }]))
      }
      await update_or_create_day(team, day, batch.uuid, people)
    }
    await create('Audit', {
      actor_uuid: ctx.employee_uuid, action: 'sheet.history.publish', kind: 'sheet_metrics',
      object_uuid: batch.uuid, before: current, after: { sha256: digest, from: period[0], to: period[period.length - 1], policy: POLICY }, reason,
    })
    await record_publication('sheet', batch.uuid, period[0], period[period.length - 1])
    return batch
  })
}

/** Replace only explicitly published historical days; later live values remain live. */
export async function apply(base: any, sheet: any, params: Record<string, any>, team: string, period: string[]) {
  const covRows = (await currentDb().query<{ date: string }>(
    `SELECT d.date FROM crm_domain_sheetday d INNER JOIN crm_domain_importbatch b ON (d.batch_id = b.uuid)
      WHERE d.date = ANY($1::date[]) AND (b.result -> 'history_policy') = $2::jsonb AND d.team_uuid = $3`,
    [period, JSON.stringify(POLICY), team])).rows
  const covered = new Set(covRows.map(r => String(r.date)))
  if (!covered.size) return base
  const historical = new Map<string, any>()
  for (const r of sheet.groups.employee_date) {
    if (r.history_policy === POLICY && covered.has(r.date)) historical.set(`${r.employee_uuid}\u0000${r.date}`, r)
  }
  // Rows below only get top-level keys set or removed: a shallow copy per row keeps `base`
  // untouched without a deepcopy of every nested list (~0.14 s on EDU, 23/11/2026).
  // A row object listed twice keeps the old deepcopy behaviour.
  const rows: any[] = base.groups.employee_date
  const daily: any[] = new Set(rows).size === rows.length ? rows.map(r => ({ ...r })) : structuredClone(rows)
  const account = (base.accounts ?? []).find((a: any) => a.uuid === (params?.account ?? null))?.name ?? null
  for (const r of daily) {
    if (!covered.has(r.date)) continue
    const h = historical.get(`${r.employee_uuid}\u0000${r.date}`)
    for (const key of ['sales_overlap_pending', 'sales_partial', 'history_products', 'history_costs']) delete r[key]
    Object.assign(r, {
      count: null, value: null, ad_cost: null, sales_origin: 'sheet_history',
      ratio_applicable: false, sales_scope_partial: false, sales_reconciled: false,
      sales_confirmed_zero: false, cost_complete: false, cost_sources_complete: false,
    })
    if (h) {
      const details = h.history_costs.filter((d: any) => account === null || d.account_name === account)
      Object.assign(r, {
        count: h.history_count, value: h.history_value,
        ad_cost: details.reduce((s: PyDecimal, d: any) => s.add(D(d.ad_cost)), ZERO()).toFixedPy(),
        history_products: h.history_products, history_costs: details,
        version: h.version, published_at: h.published_at,
        history_policy: POLICY, sales_reconciled: true, sales_partial: false,
        sales_confirmed_zero: D(h.history_value).eq(0),
        cost_complete: true, cost_sources_complete: true, cost_window_complete: true,
        ratio_applicable: account === null, ratio_scope: 'configured_sources',
        reconciliation_reason: [], reconciliation_run: null, reconciliation_checked_at: h.published_at,
      })
    }
  }
  const people = person_refs(base.groups.employee_uuid)
  const result: any = { ...base, ...summarize_report(daily, people, period, { [team]: true }, base.source) }
  result.historical_periods = [...covered].sort()
  result.definitions = 'Ngày lịch sử đã xác nhận dùng số Sheet trước hệ số; ngày ngoài phạm vi tiếp tục dùng nguồn đồng bộ.'
  if (truthy(result.webcake_sales)) {
    result.webcake_sales = { ...result.webcake_sales, overlap_pending: (result.webcake_sales.overlap_pending ?? []).filter((r: any) => !covered.has(r.date)) }
  }
  result.unassigned_ad_cost = daily.filter(r => !truthy(r.employee_uuid) && r.ad_cost !== null && r.ad_cost !== undefined)
    .reduce((s: PyDecimal, r) => s.add(D(r.ad_cost)), ZERO()).toFixedPy()
  if ('product_costs' in base) result.product_costs = await cost_projection(base.product_costs, daily, covered, team, period)
  return result
}

export async function cost_projection(old: any, daily: any[], covered: Set<string> | Iterable<string>, team: string, period: string[]) {
  const cov = covered instanceof Set ? covered : new Set(covered)
  const pm = await import('./product_mapping.js')
  const catalog = await pm.load_catalog(team)
  const details: any[] = old.details.filter((d: any) => !cov.has(d.date)).map((d: any) => structuredClone(d))
  for (const r of daily) {
    for (const d of r.history_costs ?? []) {
      const ref = await pm.lookup(d.product, catalog)
      details.push({
        date: r.date, product: ref.name, product_uuid: ref.product_uuid,
        employee_uuid: r.employee_uuid, employee_code: r.employee_code, employee_name: r.name,
        ad_cost: d.ad_cost, rate: d.rate, currency: null, note: 'AGENCY', ads_spend: d.spend, account_name: d.account_name,
        source: 'sheet_history', source_row: d.source_row, version: r.version,
      })
    }
  }
  const sums = new Map<string, PyDecimal>()
  const pairs = new Map<string, [string | null, string]>()
  for (const d of details) {
    const k = JSON.stringify([d.product_uuid, d.product, d.date])
    sums.set(k, (sums.get(k) ?? ZERO()).add(D(d.ad_cost)))
    const pk = JSON.stringify([d.product_uuid, d.product])
    if (!pairs.has(pk)) pairs.set(pk, [d.product_uuid, d.product])
  }
  const days: any[] = []
  for (const day of period) {
    const cells = daily.filter(r => r.date === day && truthy(r.employee_uuid))
    const known = cells.filter(r => r.ad_cost !== null && r.ad_cost !== undefined).map(r => D(r.ad_cost))
    days.push({
      date: day, ad_cost: known.length ? known.reduce((s, x) => s.add(x), ZERO()).toFixedPy() : null,
      complete: known.length > 0 && cells.filter(r => r.ad_cost !== null && r.ad_cost !== undefined).every(r => truthy(r.cost_complete)),
    })
  }
  const rows: any[] = []
  const ordered = [...pairs.values()].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
  for (const [pid, name] of ordered) {
    const cells = days.map(d => {
      const k = JSON.stringify([pid, name, d.date])
      return { date: d.date, ad_cost: sums.has(k) || d.complete ? (sums.get(k) ?? ZERO()).toFixedPy() : null }
    })
    rows.push({
      product_uuid: pid, name, days: cells,
      ad_cost: cells.filter(c => c.ad_cost !== null).reduce((s: PyDecimal, c) => s.add(D(c.ad_cost)), ZERO()).toFixedPy(),
    })
  }
  return {
    rows, days, details,
    ad_cost: days.filter(d => d.ad_cost !== null).reduce((s: PyDecimal, d) => s.add(D(d.ad_cost)), ZERO()).toFixedPy(),
    complete: days.every(d => d.complete),
  }
}
