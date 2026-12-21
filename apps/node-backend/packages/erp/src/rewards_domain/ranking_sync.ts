// Port of rewards_domain/ranking_sync.py: ERP-owned ranking snapshots; all source access goes through limited APIs.
// The two source reads of one month run concurrently (ThreadPoolExecutor(max_workers=2) in Python).
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Decimal } from 'decimal.js'
import { atomic, currentDb, defineView, now, respond, tier_ranking, validationError } from '@mrerp/core'
import { drfUtc, pyIsoUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { settings } from '../config/settings.js'
import { get_actor_employee } from '../people_domain/access.js'
import { crm_title } from '../people_domain/job_titles.js'
import type { Employee, Team } from '../people_domain/models.js'
import { require_capability } from '../people_domain/views.js'
import { VIEW_REWARDS } from './capabilities.js'
import {
  PyOSError, PyTypeError, PyValueError, aggregate, py_cmp, fetch_projection, jwt_encode_eddsa, load_config as kanban_config, open_json, py_item,
} from './kanban_ranking.js'
import type { RankingSnapshot, RankingSyncState } from './models.js'

export const PATH = '/api/v1/crm/ranking-sync/'
export const MONTH = /^20\p{Nd}{2}-(0[1-9]|1[0-2])$/u

export async function crm_read(payload: Record<string, unknown>): Promise<any> {
  let config: any
  try { config = JSON.parse(readFileSync(settings().RANKING_SYNC_CONFIG, 'utf8')) } catch (e) {
    throw e instanceof SyntaxError ? new PyValueError(e.message) : new PyOSError((e as Error).message)
  }
  const originText = py_item(config, 'origin')
  if (typeof originText !== 'string') throw new PyTypeError('expected str')
  const origin = urlsplit(originText)
  if (origin.username || origin.password || origin.query || origin.fragment || !['', '/'].includes(origin.path)) throw new PyValueError('origin')
  if (origin.scheme !== 'https' && originText !== 'http://crm-backend:8000') throw new PyValueError('transport')
  // json.dumps(payload, separators=(',', ':'), ensure_ascii=False)
  const raw = Buffer.from(JSON.stringify(payload), 'utf8')
  const issued = Math.floor(now().getTime() / 1000) - 2
  const keyPath = py_item(config, 'private_key_path')
  if (typeof keyPath !== 'string') throw new PyTypeError('expected str')
  let key: Buffer
  try { key = readFileSync(keyPath) } catch (e) { throw new PyOSError((e as Error).message) }
  const token = jwt_encode_eddsa({
    iss: 'mrerp-ranking-sync', aud: 'mrecrm-ranking-sync', iat: issued, exp: issued + 30, jti: randomUUID(), scope: 'ranking:read',
    method: 'POST', target: PATH, body_sha256: createHash('sha256').update(raw).digest('hex'),
  }, key, py_item(config, 'key_id'))
  return open_json(originText.replace(/\/+$/, '') + PATH, {
    method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
  })
}

export async function company_references(): Promise<{ teams: { uuid: string; name: string }[]; employees: Record<string, unknown>[] }> {
  const db = currentDb()
  const teams = (await db.query<Team>('SELECT * FROM people_domain_team ORDER BY name')).rows
  const employees = (await db.query<Employee>('SELECT * FROM people_domain_employee ORDER BY employee_code')).rows
  return {
    teams: teams.map(t => ({ uuid: t.uuid, name: t.name })),
    employees: employees.map(e => ({ uuid: e.uuid, code: e.employee_code, name: e.display_name, job_title: crm_title(e), rank: e.rank, team_uuid: e.team_id ? e.team_id : null })),
  }
}

/** `type(x) is int` for a JSON value. */
const is_int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export async function ingest_changes(state: RankingSyncState, response: any): Promise<void> {
  const events = py_item(response, 'events'); const cursor = py_item(response, 'cursor')
  if (!Array.isArray(events) || events.length > 100 || !is_int(cursor)) throw new PyValueError('events')
  let previous = state.cursor
  for (const event of events) {
    const id = py_item(event, 'id')
    if (!is_int(id) || id <= previous) throw new PyValueError('event')
    const month = py_item(event, 'month')
    if (typeof month !== 'string') throw new PyTypeError('expected string')
    if (!MONTH.test(month)) throw new PyValueError('event')
    previous = id
  }
  if (cursor !== previous) throw new PyValueError('cursor')
  const db = currentDb()
  for (const month of new Set(events.map(e => e.month as string))) {
    // RankingSnapshot.objects.get_or_create(month=month)
    const row = (await db.query<RankingSnapshot>('SELECT * FROM rewards_domain_rankingsnapshot WHERE month = $1', [month])).rows[0]
    if (!row) {
      await db.query(
        `INSERT INTO rewards_domain_rankingsnapshot (month, generation, ads_generation, test_generation, ads_data, test_data, ads_updated_at,
           test_updated_at, ads_failed, test_failed, ads_attempts, test_attempts, ads_retry_at, test_retry_at)
         VALUES ($1, 1, 0, 0, '{}', '{}', NULL, NULL, false, false, 0, 0, NULL, NULL)`, [month])
    } else {
      await db.query(
        `UPDATE rewards_domain_rankingsnapshot SET generation = $2, ads_retry_at = NULL, test_retry_at = NULL, ads_attempts = 0, test_attempts = 0
         WHERE id = $1`, [row.id, row.generation + 1])
    }
  }
  state.cursor = cursor
  state.error = false
  await db.query('UPDATE rewards_domain_rankingsyncstate SET cursor = $2, error = $3 WHERE id = $1', [state.id, state.cursor, state.error])
}

/** Test seam for unittest.mock.patch('rewards_domain.ranking_sync.<name>'). */
export const _deps = { crm_read, company_references, kanban_config, fetch_projection, aggregate }

const lock_state = async () => (await currentDb().query<RankingSyncState & { same: boolean }>(
  'SELECT * FROM rewards_domain_rankingsyncstate WHERE id = 1 FOR UPDATE')).rows[0]
const holds = async (lease: Date) => (await currentDb().query<{ same: boolean }>(
  'SELECT (lease_until IS NOT DISTINCT FROM $1::timestamptz) AS same FROM rewards_domain_rankingsyncstate WHERE id = 1', [lease])).rows[0]?.same === true

/** Epoch ms of a Postgres timestamptz text. */
const ts_ms = (raw: string) => Date.parse(pyIsoUtc(raw).replace(/(\.\d{3})\d*/, '$1'))

/** QuerySet.update(**changes) column values (JSON data encoded for jsonb). */
function update_sql(changes: Record<string, unknown>, first: number): { sets: string; values: unknown[] } {
  const keys = Object.keys(changes)
  return {
    sets: keys.map((k, i) => `${k} = $${first + i}`).join(', '),
    values: keys.map(k => (k.endsWith('_data') ? JSON.stringify(changes[k]) : changes[k])),
  }
}

export async function sync_rankings(): Promise<void> {
  const lease = new Date(now().getTime() + 120_000)
  const after = await atomic(async () => {
    await currentDb().query('INSERT INTO rewards_domain_rankingsyncstate (id, cursor, lease_until, error) VALUES (1, 0, NULL, false) ON CONFLICT (id) DO NOTHING')
    const state = await lock_state()
    const active = (await currentDb().query<{ active: boolean }>('SELECT ($1::timestamptz IS NOT NULL AND $1::timestamptz > $2::timestamptz) AS active', [state.lease_until, now()])).rows[0].active
    if (active) return null
    await currentDb().query('UPDATE rewards_domain_rankingsyncstate SET lease_until = $2 WHERE id = $1', [state.id, lease])
    return state.cursor
  })
  if (after === null) return
  try {
    try {
      const changes = await _deps.crm_read({ action: 'changes', after })
      const stop = await atomic(async () => {
        const state = await lock_state()
        if (!(await holds(lease))) return true
        await ingest_changes(state, changes)
        return false
      })
      if (stop) return
    } catch {
      await currentDb().query('UPDATE rewards_domain_rankingsyncstate SET error = true WHERE id = 1 AND lease_until = $1', [lease])
    }
    const refs = await _deps.company_references()
    const pending = (await currentDb().query<RankingSnapshot>(
      `SELECT * FROM rewards_domain_rankingsnapshot WHERE ads_generation < generation OR test_generation < generation ORDER BY month DESC`)).rows
    let handled = 0
    for (const row of pending) {
      const due = (['ads', 'test'] as const).filter(kind => {
        const retry = row[`${kind}_retry_at`]
        return row[`${kind}_generation`] < row.generation && (!retry || ts_ms(retry) <= now().getTime())
      })
      if (!due.length) continue
      if (handled >= 3) break
      handled += 1
      const futures = new Map<string, Promise<any>>()
      for (const kind of due) {
        const p = kind === 'ads'
          ? Promise.resolve().then(() => _deps.crm_read({ action: 'ranking', month: row.month, ...refs }))
          : Promise.resolve().then(async () => _deps.fetch_projection(await _deps.kanban_config(), row.month))
        p.catch(() => {})
        futures.set(kind, p)
      }
      for (const [kind, future] of futures) {
        let changes: Record<string, unknown>
        try {
          let data = await future
          if (kind === 'test') data = await _deps.aggregate(data, await _deps.kanban_config(), row.month)
          else {
            for (const mode of ['profit', 'ratio']) {
              const part = py_item(data, mode)
              if (py_item(part, 'month') !== row.month || py_item(part, 'source') !== 'facebook_sheet' || py_item(part, 'sort') !== mode || !Array.isArray(py_item(part, 'results'))) throw new PyValueError('ranking')
            }
          }
          changes = { [`${kind}_data`]: data, [`${kind}_generation`]: row.generation, [`${kind}_updated_at`]: now(), [`${kind}_failed`]: false, [`${kind}_attempts`]: 0, [`${kind}_retry_at`]: null }
        } catch {
          const attempts = Math.min((row as any)[`${kind}_attempts`] + 1, 30)
          changes = { [`${kind}_failed`]: true, [`${kind}_attempts`]: attempts, [`${kind}_retry_at`]: new Date(now().getTime() + Math.min(300, 30 * 2 ** Math.min(attempts - 1, 4)) * 1000) }
        }
        const stop = await atomic(async () => {
          await lock_state()
          if (!(await holds(lease))) return true
          const { sets, values } = update_sql(changes, 3)
          await currentDb().query(`UPDATE rewards_domain_rankingsnapshot SET ${sets} WHERE id = $1 AND generation = $2`, [row.id, row.generation, ...values])
          return false
        })
        if (stop) return
      }
    }
  } finally {
    await currentDb().query('UPDATE rewards_domain_rankingsyncstate SET lease_until = NULL WHERE id = 1 AND lease_until = $1', [lease])
  }
}

/** Re-rank already published sales, including snapshots created before revenue mode. */
export function revenue_projection(payload: any): any {
  if (!payload || (typeof payload === 'object' && !Array.isArray(payload) && !Object.keys(payload).length)) return payload
  const rows: Record<string, any>[] = ((payload.results ?? []) as Record<string, any>[]).map(row => ({ ...row }))
  const value = (row: Record<string, any>): Decimal | null => (row.sales !== null && row.sales !== undefined ? new Decimal(String(row.sales)) : null)
  const keyed = rows.map(row => ({ row, v: value(row) }))
  keyed.sort((a, b) => {
    const an = a.v === null ? 1 : 0, bn = b.v === null ? 1 : 0
    if (an !== bn) return an - bn
    const av = a.v ?? new Decimal(0), bv = b.v ?? new Decimal(0)
    const c = bv.cmp(av) // -(value) ascending == value descending
    if (c) return c
    const s = py_cmp(String(a.row.employee_code), String(b.row.employee_code))
    if (s) return s
    return py_cmp(String(a.row.employee_uuid), String(b.row.employee_uuid))
  })
  let previous: Decimal | null = null, rank = 0
  for (const { row, v: sales } of keyed) {
    if (sales === null) row.rank = null
    else {
      if (rank === 0 || !sales.eq(previous!)) rank += 1
      row.rank = rank; previous = sales
    }
  }
  return { ...payload, sort: 'revenue', results: keyed.map(k => k.row) }
}

const truthy = (v: unknown) => !(v === null || v === undefined || v === false || v === 0 || v === ''
  || (Array.isArray(v) && !v.length) || (typeof v === 'object' && v !== null && !Array.isArray(v) && !Object.keys(v).length))

export const RankingSnapshotView = defineView({
  async get(request) {
    await get_actor_employee(request.user); await require_capability(request.user, VIEW_REWARDS)
    const month = request.query.month ?? ''; const kind = request.query.kind ?? ''; const mode = request.query.sort ?? 'revenue'
    if (!MONTH.test(month) || !['ads', 'test'].includes(kind) || !['revenue', 'profit', 'ratio'].includes(mode)) throw validationError('Bộ lọc không hợp lệ.')
    if (!settings().RANKING_SYNC_ENABLED) {
      // User 04/12/2026: with the sync off a stored snapshot only ages; the board then reads its live source.
      return respond(200, { data: null, updated_at: null, revision: 0, pending: false, stale: false }, { 'cache-control': 'no-store' })
    }
    const db = currentDb()
    const row = (await db.query<RankingSnapshot>('SELECT * FROM rewards_domain_rankingsnapshot WHERE month = $1', [month])).rows[0]
    const state = (await db.query<RankingSyncState>('SELECT * FROM rewards_domain_rankingsyncstate WHERE id = 1')).rows[0]
    const k = kind as 'ads' | 'test'
    let payload: any = row ? row[`${k}_data`] : {}
    if (kind === 'ads') {
      const { filter_ads_ranking } = await import('../people_domain/ads_participation.js')
      const has = (key: string) => payload !== null && typeof payload === 'object' && Object.prototype.hasOwnProperty.call(payload, key)
      const selected = has(mode) ? payload[mode] : (mode === 'revenue' ? (has('profit') ? payload.profit : {}) : {})
      payload = await filter_ads_ranking(selected)
      if (mode === 'revenue') payload = revenue_projection(payload)
      // ADR-0160: the confirmed-Sheet snapshot is shown as 100M tiers too.
      payload = tier_ranking(payload)
    }
    return respond(200, {
      data: truthy(payload) ? payload : null,
      updated_at: row ? drfUtc(row[`${k}_updated_at`]) : null,
      revision: row ? row[`${k}_generation`] : 0,
      pending: !!(row && row[`${k}_generation`] < row.generation),
      stale: !!((state && state.error) || (row && row[`${k}_failed`])),
    }, { 'cache-control': 'no-store' })
  },
})
