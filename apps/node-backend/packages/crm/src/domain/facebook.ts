// crm_domain/facebook.py: CEO-only views over the shared (`legacy`) Facebook reader source and the
// crm_domain.collect_facebook task. Facebook/BM is read-only: only reader GET operations are used.
import { randomUUID } from 'node:crypto'
import { type Ctx, atomic, currentCache, currentDb, defineView, enqueue, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { PyDecimal, PyInvalidOperation, pySum } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { addDays, daysBetween, drfJsonDateTime, fromIsoDate, monotonic, pyStr, tsParts, validZone, writeLock, zoneDate } from '../../../core/src/extra/crm-facebook-helpers.js'
import { MESSAGES, MetaClient, MetaError } from './facebook_client.js'
import { FACEBOOK_API_VERSION } from './reader_client.js'
import type { FacebookAccount, FacebookFetch } from './models.js'

async function current_month() { return import('./current_month.js') }

/** require_current(start, end) of crm_domain.current_month (raises the period_closed ValidationError). */
async function require_current(start: string, end: string): Promise<void> { await (await current_month()).require_current(start, end) }

export async function expire_fetches(): Promise<void> {
  const at = now()
  await currentDb().query(`UPDATE crm_domain_facebookfetch SET status = 'failed', error_code = 'timeout', finished_at = $1
    WHERE status IN ('queued', 'running') AND created_at <= $2`, [at, new Date(at.getTime() - 10 * 60_000)])
}

export function account_data(a: FacebookAccount) {
  const today = zoneDate(now(), a.timezone)
  return { id: a.id, name: a.name, currency: a.currency, timezone: a.timezone, today, default_from: addDays(today, -7), default_to: addDays(today, -1) }
}

export function fetch_data(f: FacebookFetch) {
  return {
    uuid: String(f.uuid), account_id: f.account_id, account_name: f.account_name, currency: f.currency, timezone: f.timezone,
    from: String(f.date_from), to: String(f.date_to), status: f.status, created_at: drfJsonDateTime(f.created_at), finished_at: drfJsonDateTime(f.finished_at),
    error_code: f.error_code, error: MESSAGES[f.error_code] ?? '', total: f.status === 'complete' ? PyDecimal.of(String(f.total)).toString() : null,
    row_count: f.status === 'complete' ? f.row_count : null, api_version: f.api_version,
  }
}

/** int(request.query_params.get("page", 1)) with Python int() syntax. */
function pyInt(raw: string): number | null {
  const s = raw.trim()
  if (!/^[+-]?\d(_?\d)*$/.test(s)) return null
  return Number(s.replace(/_/g, ''))
}

export async function paginated<T>(sql: string, params: unknown[], request: Ctx, serialize: (x: any) => T) {
  const page = request.query.page === undefined ? 1 : pyInt(request.query.page)
  if (page === null || page < 1) throw validationError('Trang không hợp lệ.')
  const db = currentDb()
  const count = Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${sql}) q`, params)).rows[0].n)
  const rows = (await db.query(`${sql} LIMIT 50 OFFSET ${(page - 1) * 50}`, params)).rows
  return { count, page, results: rows.map(serialize) }
}

/** CEOView.initial: after the bridge and the default permissions. */
function ceo(request: Ctx) {
  if (request.auth['role'] !== 'ceo') throw permissionDenied('Chỉ CEO có quyền xem dữ liệu nguồn Facebook.')
}

async function availableAccounts() {
  return (await currentDb().query<FacebookAccount>('SELECT * FROM crm_domain_facebookaccount WHERE available ORDER BY name, id')).rows.map(account_data)
}

export const FacebookStatusView = defineView({
  async get(request: Ctx) {
    ceo(request)
    // 17/12/2026: the reader paces every Meta call (5-10 s), so a good answer is kept for 5 minutes; failures are not kept.
    const KEY = 'crm:facebook-status:v1'
    const hit = await currentCache().get(KEY)
    let state: any = hit ? JSON.parse(hit) : null
    if (!state) {
      try {
        state = await new MetaClient(monotonic() + 30).verify_read_only()
      } catch (error) {
        if (error instanceof MetaError) return respond(503, { configured: false, detail: error.message })
        throw error
      }
      if (!('configured' in state)) throw new Error("KeyError: 'configured'")
      await currentCache().set(KEY, JSON.stringify({ configured: state['configured'], revision: state['revision'] }), 300)
    }
    const checked = (await currentDb().query('SELECT checked_at FROM crm_domain_facebookaccount ORDER BY checked_at DESC LIMIT 1')).rows[0]?.checked_at ?? null
    return { configured: state['configured'], source_id: 'legacy', revision: state['revision'], api_version: FACEBOOK_API_VERSION(), accounts_checked_at: drfJsonDateTime(checked) }
  },
})

export const FacebookTokenView = defineView({
  async post(request: Ctx) {
    ceo(request)
    return respond(410, { detail: 'Nhập token qua CRM đã tắt. Nguồn do dịch vụ đọc quản lý.' })
  },
})

export const FacebookAccountsView = defineView({
  async get(request: Ctx) {
    ceo(request)
    return { results: await availableAccounts() }
  },
})

export const FacebookRefreshView = defineView({
  async post(request: Ctx) {
    ceo(request)
    try {
      const client = new MetaClient(monotonic() + 45)
      const accounts = new Map<string, any>()
      for await (const row of client.pages('me/adaccounts', { fields: 'id,name,currency,timezone_name' })) {
        if (typeof row !== 'object' || row === null || Array.isArray(row) || !/^act_\p{Nd}+$/u.test(pyStr(row.id ?? '')) || !/^[A-Z]{3}$/.test(pyStr(row.currency ?? ''))
          || typeof row.name !== 'string' || Array.from(row.name).length > 255) {
          throw new MetaError('invalid_data')
        }
        if (!validZone(row.timezone_name)) throw new MetaError('invalid_data')
        accounts.set(row.id, row)
      }
      await atomic(async () => {
        const db = currentDb()
        await writeLock()
        await db.query('UPDATE crm_domain_facebookaccount SET available = false')
        for (const [key, row] of accounts) {
          await db.query(`INSERT INTO crm_domain_facebookaccount (id, name, currency, timezone, available, checked_at) VALUES ($1, $2, $3, $4, true, $5)
            ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, currency = EXCLUDED.currency, timezone = EXCLUDED.timezone, available = true, checked_at = EXCLUDED.checked_at`,
          [key, row.name, row.currency, row.timezone_name, now()])
        }
      })
      return { results: await availableAccounts() }
    } catch (exc) {
      if (exc instanceof MetaError) return respond(502, { detail: exc.message, code: exc.code })
      throw exc
    }
  },
})

export const FacebookFetchesView = defineView({
  async get(request: Ctx) {
    ceo(request)
    await expire_fetches()
    return paginated('SELECT * FROM crm_domain_facebookfetch ORDER BY created_at DESC', [], request, fetch_data)
  },

  async post(request: Ctx) {
    ceo(request)
    const data = request.data ?? {}
    const id = data.account_id
    const account = (typeof id === 'string' || typeof id === 'number')
      ? (await currentDb().query<FacebookAccount>('SELECT * FROM crm_domain_facebookaccount WHERE id = $1 AND available', [String(id)])).rows[0]
      : undefined
    if (!account) throw notFound()
    const invalid = () => validationError('Chọn khoảng ngày hợp lệ, tối đa 31 ngày và không vượt hôm nay của tài khoản.')
    const start = fromIsoDate(data['from']), end = fromIsoDate(data['to'])
    if (start === null || end === null) throw invalid()
    const days = daysBetween(start, end)
    if (!(days >= 0 && days <= 30) || end > zoneDate(now(), account.timezone)) throw invalid()
    await require_current(start, end)
    let source_revision: string
    try {
      source_revision = (await new MetaClient(monotonic() + 30).verify_read_only())['revision']
    } catch (error) {
      if (error instanceof MetaError) return respond(503, { detail: error.message })
      throw error
    }
    const outcome = await atomic(async () => {
      const db = currentDb()
      await db.query('SELECT id FROM crm_domain_facebookaccount WHERE id = $1 FOR UPDATE', [account.id])
      await expire_fetches()
      const running = (await db.query<FacebookFetch>(`SELECT * FROM crm_domain_facebookfetch WHERE account_id = $1 AND status IN ('queued', 'running') ORDER BY uuid LIMIT 1`, [account.id])).rows[0]
      if (running) return { existing: running }
      await require_current(start, end)
      const job = (await db.query<FacebookFetch>(`INSERT INTO crm_domain_facebookfetch (uuid, account_name, currency, timezone, date_from, date_to, actor_uuid, status,
          created_at, finished_at, error_code, total, row_count, api_version, account_id, source_revision)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'queued', $8, NULL, '', NULL, 0, $9, $10, $11) RETURNING *`,
      [randomUUID(), account.name, account.currency, account.timezone, start, end, request.auth['employee_uuid'], now(), FACEBOOK_API_VERSION(), account.id, source_revision])).rows[0]
      return { job }
    })
    if ('existing' in outcome) return respond(202, fetch_data(outcome.existing!))
    let job = outcome.job!
    try {
      await enqueue('crm_domain.collect_facebook', [String(job.uuid)])
    } catch {
      await currentDb().query(`UPDATE crm_domain_facebookfetch SET status = 'failed', error_code = 'queue', finished_at = $2 WHERE uuid = $1 AND status = 'queued'`, [job.uuid, now()])
      job = (await currentDb().query<FacebookFetch>('SELECT * FROM crm_domain_facebookfetch WHERE uuid = $1', [job.uuid])).rows[0]
    }
    return respond(202, fetch_data(job))
  },
})

async function fetchOr404(uuid: string): Promise<FacebookFetch> {
  const job = (await currentDb().query<FacebookFetch>('SELECT * FROM crm_domain_facebookfetch WHERE uuid = $1', [uuid])).rows[0]
  if (!job) throw notFound()
  return job
}

export const FacebookFetchView = defineView({
  async get(request: Ctx) {
    ceo(request)
    await expire_fetches()
    return fetch_data(await fetchOr404(request.params.uuid))
  },
})

export const FacebookRowsView = defineView({
  async get(request: Ctx) {
    ceo(request)
    await expire_fetches()
    const job = await fetchOr404(request.params.uuid)
    if (job.status !== 'complete') return respond(409, { detail: 'Lần lấy dữ liệu chưa hoàn tất.' })
    return paginated('SELECT * FROM crm_domain_facebookrow WHERE fetch_id = $1 ORDER BY date, campaign_id', [job.uuid], request,
      (r: any) => ({ campaign_id: r.campaign_id, campaign_name: r.campaign_name, date: String(r.date), spend: PyDecimal.of(String(r.spend)).toString() }))
  },
})

/** Decimal(row["spend"]) for a JSON value: str, int (bool is int) or float (exact binary value, as Python does). */
function spendDecimal(v: unknown): PyDecimal {
  if (typeof v === 'string') return PyDecimal.of(v)
  if (typeof v === 'boolean') return PyDecimal.of(v ? 1 : 0)
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return PyDecimal.of(BigInt(v))
    if (!Number.isFinite(v)) return PyDecimal.of(Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '-Infinity')
    // Decimal(float) is the exact binary value; only a dyadic value with <= 6 fraction bits can pass the
    // 6-decimal check below, and its shortest repr is exact. Others keep >6 decimals so they fail as in Python.
    if (Number.isInteger(v * 64)) return PyDecimal.of(String(v))
    return PyDecimal.of(v.toFixed(20)).add('0.0000000000000000000001', 60)
  }
  throw new TypeError('conversion from ' + typeof v + ' to Decimal is not supported')
}

const LIMIT = PyDecimal.of('1e18')

/** @shared_task(name="crm_domain.collect_facebook", soft_time_limit=590, time_limit=600) */
export async function collect_facebook(job_id: string): Promise<void> {
  const cm = await current_month()
  await cm.stop_closed()
  await expire_fetches()
  const db = currentDb()
  if (!(await db.query(`UPDATE crm_domain_facebookfetch SET status = 'running' WHERE uuid = $1 AND status = 'queued'`, [job_id])).rowCount) return
  const job = (await db.query<FacebookFetch>('SELECT * FROM crm_domain_facebookfetch WHERE uuid = $1', [job_id])).rows[0]
  const createdMs = tsParts(job.created_at).ms + Number(tsParts(job.created_at).micro) / 1000
  const remaining = 600 - (now().getTime() - createdMs) / 1000
  const timedOut = () => now().getTime() >= createdMs + 10 * 60_000
  try {
    const client = new MetaClient(monotonic() + remaining, job.api_version, 'legacy', job.source_revision || 'invalid')
    client.fetch_period = [String(job.date_from), String(job.date_to)]
    await require_current(String(job.date_from), String(job.date_to))
    const metadata = await client.get(job.account_id, { fields: 'id,currency,timezone_name' })
    if (metadata?.id !== job.account_id || metadata?.currency !== job.currency || metadata?.timezone_name !== job.timezone) throw new MetaError('invalid_data')
    const rows = new Map<string, { campaign: string; day: string; name: string; value: PyDecimal }>()
    const params = { fields: 'account_id,campaign_id,campaign_name,date_start,date_stop,spend,account_currency', level: 'campaign', time_increment: 1, time_range: `{"since": "${job.date_from}", "until": "${job.date_to}"}` }
    for await (const row of client.pages(job.account_id + '/insights', params) as AsyncIterable<any>) {
      try {
        if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new TypeError('row')
        for (const k of ['date_start', 'spend', 'campaign_id', 'campaign_name']) if (!(k in row)) throw new TypeError('KeyError')
        const day = fromIsoDate(row['date_start'])
        if (day === null) throw new TypeError('date')
        const value = spendDecimal(row['spend'])
        const campaign = row['campaign_id'], name = row['campaign_name']
        const bad = (): boolean => {
          if (!value.isFinite() || value.lt(0) || value.ge(LIMIT) || !value.eq(value.quantize('.000001'))) return true
          if (!(String(job.date_from) <= day && day <= String(job.date_to))) return true
          if (!('date_stop' in row) || row['date_stop'] !== row['date_start']) return true
          if (!('account_currency' in row) || row['account_currency'] !== job.currency) return true
          if (!('account_id' in row) || typeof row['account_id'] !== 'string') throw new TypeError('account_id')
          if ('act_' + row['account_id'] !== job.account_id) return true
          if (typeof campaign !== 'string') throw new TypeError('campaign_id')
          if (!/^\p{Nd}{1,80}$/u.test(campaign)) return true
          return typeof name !== 'string'
        }
        if (bad()) throw new TypeError('ValueError')
        const key = JSON.stringify([campaign, day])
        const prior = rows.get(key)
        if (prior && !(prior.name === name && prior.value.eq(value))) throw new TypeError('ValueError')
        if (prior) prior.name = name, prior.value = value
        else rows.set(key, { campaign, day, name, value })
        if (rows.size > 100000) throw new MetaError('invalid_data')
      } catch (e) {
        if (e instanceof MetaError) throw e
        if (e instanceof TypeError || e instanceof PyInvalidOperation || e instanceof RangeError) throw new MetaError('invalid_data')
        throw e
      }
    }
    const total = pySum([...rows.values()].map(r => r.value))
    if (total.ge(LIMIT) || timedOut()) throw new MetaError(timedOut() ? 'timeout' : 'invalid_data')
    await client.verify_read_only()
    await atomic(async () => {
      const q = currentDb()
      await writeLock()
      const locked = (await q.query<FacebookFetch>('SELECT * FROM crm_domain_facebookfetch WHERE uuid = $1 FOR UPDATE', [job.uuid])).rows[0]
      if (locked.status !== 'running') return
      await client.verify_read_only()
      await require_current(String(job.date_from), String(job.date_to))
      const list = [...rows.values()]
      for (let i = 0; i < list.length; i += 500) {
        const batch = list.slice(i, i + 500)
        const values: unknown[] = []
        const tuples = batch.map((r, j) => { values.push(job.uuid, r.campaign, r.day, r.name, r.value.toString()); const b = j * 5; return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5})` })
        await q.query(`INSERT INTO crm_domain_facebookrow (fetch_id, campaign_id, date, campaign_name, spend) VALUES ${tuples.join(', ')}`, values)
      }
      await q.query(`UPDATE crm_domain_facebookfetch SET status = 'complete', total = $2, row_count = $3, finished_at = $4 WHERE uuid = $1`,
        [job.uuid, total.toString(), rows.size, now()])
      await require_current(String(job.date_from), String(job.date_to))
    })
  } catch (exc) {
    let code = exc instanceof MetaError ? exc.code : (exc as any)?.name === 'SoftTimeLimitExceeded' ? 'timeout' : 'internal'
    if (!(await cm.allowed(String(job.date_from), String(job.date_to)))) code = 'period_closed'
    await currentDb().query(`UPDATE crm_domain_facebookfetch SET status = 'failed', error_code = $2, finished_at = $3 WHERE uuid = $1 AND status = 'running'`, [job_id, code, now()])
  }
}
