// crm_domain/campaign_source.py — ADR-0080 (phase 1): the CPQC source of a Team for the connection screen.
//
// Read-only view of the token identity (Meta user, Developer App, permissions), the ad accounts the Team counts,
// their owning Business Manager and whether each account currently contributes CPQC. Never returns the token or
// any token fragment; the fingerprint is a prefix of the HMAC source revision.
// Facebook/BM: read-only (`source-info` reader operation only).
//
// Node port: the snapshot is cached as JSON text (Django pickled the dict). Datetimes in the returned dicts are
// already formatted like DRF's JSON encoder.
import { type Ctx, atomic, currentCache, currentDb, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { drfJsonDateTime, monotonic, pyIsoUtc, tsKey } from '../../../core/src/extra/crm-facebook-helpers.js'
import { CampaignView, accounts_in_scope, allowed_team, pyStrCmp } from './campaigns.js'
import { MESSAGES, MetaClient, MetaError } from './reader_client.js'
import { type Slot, account_source, slots } from './facebook_tokens.js'
import type { CampaignAccount, CampaignCollection, CampaignConnection, CampaignReset, CampaignSchedule } from './models.js'

export const PREFIX = 'campaign-source-info:v1:'
export const TTL = 24 * 3600
export const REFRESH_LOCK = 60
export const ACCOUNT_STATUS: Record<number, string> = { 1: 'active', 2: 'disabled', 3: 'unsettled', 7: 'pending_review', 9: 'grace_period', 101: 'closed' }

const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)

export async function _snapshot(revision: string | null | undefined): Promise<Record<string, any> | null> {
  try {
    if (!revision) return null
    const raw = await currentCache().get(PREFIX + revision)
    return raw === null || raw === undefined ? null : JSON.parse(raw)
  } catch {
    return null
  }
}

export function _valid(result: Record<string, any>): boolean {
  const pair = (v: any) => isDict(v) && typeof v['id'] === 'string' && /^\p{Nd}{1,40}$/u.test(v['id']) && typeof v['name'] === 'string'
  const accounts = result['accounts']
  return pair(result['identity']) && pair(result['app']) && Array.isArray(result['permissions'])
    && Array.isArray(accounts) && accounts.every(a => isDict(a) && typeof a['id'] === 'string'
      && /^act_\p{Nd}{1,40}$/u.test(a['id']) && typeof a['name'] === 'string'
      && (a['business'] === null || a['business'] === undefined || pair(a['business'])))
}

type NaturalPart = string | bigint

/** EDU2 before EDU10; GD1..GD4 in order (numbers compared as numbers). */
export function natural(name: string | null | undefined): NaturalPart[] {
  const upper = (name || '').toUpperCase().replace(/\s+/gu, '')
  return upper.split(/(\p{Nd}+)/u).map((part, i) => (i % 2 === 1 ? BigInt(asciiDigits(part)) : part))
}

/** Unicode decimal digits to ASCII (int() accepts any Nd digit). */
function asciiDigits(s: string): string {
  return Array.from(s).map(c => {
    if (c >= '0' && c <= '9') return c
    let cp = c.codePointAt(0)!, k = 0
    while (/\p{Nd}/u.test(String.fromCodePoint(cp - 1))) { cp -= 1; k += 1 }
    return String(k % 10)
  }).join('')
}

function cmpNatural(a: NaturalPart[], b: NaturalPart[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i], y = b[i]
    const c = typeof x === 'bigint' && typeof y === 'bigint' ? (x < y ? -1 : x > y ? 1 : 0) : pyStrCmp(String(x), String(y))
    if (c) return c
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0
}

export const TOKEN_ERRORS = new Set(['token', 'permission', 'not_configured', 'revision'])

/** ADR-0080: one readable status for the Team's source, from data CRM already has. */
export async function health(connection: CampaignConnection, accounts: Record<string, any>[], snap: Record<string, any> | null) {
  const db = currentDb()
  const schedule = (await db.query<CampaignSchedule>('SELECT * FROM crm_domain_campaignschedule WHERE connection_id = $1 LIMIT 1', [connection.uuid])).rows[0] ?? null
  const missing = accounts.filter(a => a['access'] === 'missing_permission').length
  // The last CPQC run may still belong to the token used before the latest "Đổi token":
  // its errors say nothing about the new token (19/11/2026).
  const last = schedule && schedule.collection_id
    ? (await db.query<CampaignCollection>('SELECT * FROM crm_domain_campaigncollection WHERE uuid = $1', [schedule.collection_id])).rows[0] ?? null
    : null
  const stale = Boolean(last && last.source_revision && last.source_revision !== connection.source_revision)
  const error = schedule && !stale ? schedule.error_code : ''
  let status: string
  if (!connection.source_revision) status = 'not_configured'
  else if (TOKEN_ERRORS.has(error)) status = 'token_error'
  else if (missing) status = 'partial'
  else if (snap !== null) status = 'ok'
  else if (stale) status = 'new_token'
  else if (schedule && schedule.last_success_at && tsKey(schedule.last_success_at) >= tsKey(new Date(now().getTime() - 26 * 3600_000))) status = 'ok'
  else status = 'unknown'
  return {
    status, schedule_enabled: Boolean(schedule && schedule.enabled),
    last_success_at: schedule ? drfJsonDateTime(schedule.last_success_at) : null,
    last_fetched_at: schedule ? drfJsonDateTime(schedule.last_fetched_at) : null,
    next_run_at: schedule && schedule.enabled ? drfJsonDateTime(schedule.next_run_at) : null,
    error_code: error, error: error ? (MESSAGES[error] ?? '') : '',
    missing_permission: missing, accounts: accounts.length,
  }
}

export function _manager(ctx: any, team: string): boolean {
  return ctx['role'] === 'ceo' || (ctx['role'] === 'leader' && (
    !ctx['team_read_access'] || ((Object.hasOwn(ctx, 'write_teams') ? ctx['write_teams'] : ctx['teams']) as any[]).some(t => t['uuid'] === team)))
}

/** Snapshots keyed by slot id (null = Token 1). */
export type Snaps = Map<string | null, Record<string, any> | null>

/** `snaps`: ADR-0124 snapshot of each token (slot id -> snapshot); an account is judged by its own token. */
export async function _account_rows(ctx: any, team: string, connection: CampaignConnection, snap: Record<string, any> | null, snaps: Snaps | null = null) {
  const db = currentDb()
  const bySlot: Snaps = snaps ?? new Map([[null, snap]])
  const labels = new Map((await slots(connection)).map((s, i) => [s.id, `Token ${i + 1}`]))
  const rows = await accounts_in_scope(ctx, team)
  const ids = rows.map(a => a.uuid)
  const fetched = new Map((await db.query<{ account_id: string; at: string }>(
    `SELECT account_id, MAX(fetched_at) AS at FROM crm_domain_campaignreset WHERE account_id = ANY($1::uuid[]) AND status IN ('ready', 'complete') GROUP BY account_id`,
    [ids])).rows.map(r => [r.account_id, r.at]))
  const recent = new Date(now().getTime() - 3 * 86_400_000)
  const failures = new Map<string, [string, string]>()
  const failed = (await db.query<CampaignReset & { a_token: string | null; a_connection: string }>(
    `SELECT r.*, a.token_id AS a_token, a.connection_id AS a_connection FROM crm_domain_campaignreset r JOIN crm_domain_campaignaccount a ON a.uuid = r.account_id
      WHERE r.account_id = ANY($1::uuid[]) AND r.status = 'failed' AND r.finished_at >= $2 ORDER BY r.finished_at`, [ids, recent])).rows
  for (const f of failed) {
    if (f.source_revision && f.source_revision !== (await account_source({ uuid: f.account_id, token_id: f.a_token, connection_id: f.a_connection } as CampaignAccount))[1]) {
      continue // read with the previous token: says nothing about the current one
    }
    failures.set(f.account_id, [f.error_code, f.finished_at!])
  }
  const names = new Map((ctx['teams'] as any[]).map(t => [t['uuid'], t['name'] || t['code']]))
  const shared = new Map<string, string[]>()
  for (const r of (await db.query<{ account_id: string; team_uuid: string }>(
    `SELECT a.account_id, c.team_uuid FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
      WHERE a.account_id = ANY($1) AND a.available AND NOT (a.connection_id = $2)`, [rows.map(a => a.account_id), connection.uuid])).rows) {
    if (!shared.has(r.account_id)) shared.set(r.account_id, [])
    shared.get(r.account_id)!.push(names.has(String(r.team_uuid)) ? names.get(String(r.team_uuid)) : 'Team khác')
  }
  const listings = new Map<string | null, Map<string, any>>()
  for (const [k, v] of bySlot) listings.set(k, new Map(((v ?? {})['accounts'] ?? []).map((a: any) => [a['id'], a])))
  const out: Record<string, any>[] = []
  for (const a of rows) {
    const own = bySlot.has(a.token_id) ? bySlot.get(a.token_id) ?? null : null
    const meta = listings.get(a.token_id)?.get(a.account_id)
    let failure = failures.get(a.uuid) ?? null
    const at = fetched.get(a.uuid)
    if (failure && at && tsKey(at) > tsKey(failure[1])) failure = null // a later success supersedes an older failure
    let access: string
    if (own !== null) access = meta && meta['account_status'] === 1 ? 'readable' : (meta ? 'inactive' : 'missing_permission')
    else access = failure && ['permission', 'account_permission'].includes(failure[0]) ? 'missing_permission' : 'unknown'
    const counting = ['readable', 'unknown'].includes(access) && !failure
    out.push({
      account_id: a.account_id, name: a.name, currency: a.currency, timezone: a.timezone,
      access, account_status: ACCOUNT_STATUS[(meta ?? {})['account_status']] ?? null,
      business: (meta ?? {})['business'] ?? null, last_fetched_at: drfJsonDateTime(at ?? null),
      error_code: failure ? failure[0] : '', error: failure ? (MESSAGES[failure[0]] ?? '') : '',
      cpqc: counting ? 'counting' : 'blocked', shared_with: [...(shared.get(a.account_id) ?? [])].sort(pyStrCmp),
      token: labels.get(a.token_id) ?? 'Token 1',
    })
  }
  return out.sort((x, y) => cmpNatural(natural(x['name']), natural(y['name'])) || pyStrCmp(x['account_id'], y['account_id']))
}

const byName = (a: any, b: any) => pyStrCmp(a['name'], b['name'])

export async function detail(ctx: any, team: string): Promise<Record<string, any>> {
  const db = currentDb()
  const connection = (await db.query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1', [team])).rows[0] ?? null
  const manager = _manager(ctx, team)
  if (connection === null) return { team, source: null, accounts: [], can_refresh: false }
  const snap = await _snapshot(connection.source_revision)
  const team_slots = await slots(connection)
  const snaps: Snaps = new Map()
  for (const s of team_slots) snaps.set(s.id, s.id === null ? snap : await _snapshot(s.revision))
  const accounts = await _account_rows(ctx, team, connection, snap, snaps)
  const isShared = connection.source_id === 'legacy'
  const source: Record<string, any> = {
    fingerprint: connection.source_revision ? connection.source_revision.slice(0, 8) : '',
    checked_at: (snap ?? {})['checked_at'] ?? null, configured: Boolean(connection.source_revision),
    // ADR-0080 phase 2: shared `legacy` token or the Team's own token.
    kind: isShared ? 'shared' : 'own',
    shared_teams: isShared ? Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM crm_domain_campaignconnection WHERE source_id = 'legacy'`)).rows[0].n) : 1,
  }
  if (snap !== null && ['ceo', 'leader'].includes(ctx['role'])) {
    const businesses = new Map<string, any>()
    for (const a of accounts) if (a['business']) businesses.set(a['business']['id'], a['business'])
    Object.assign(source, { identity: snap['identity'], app: snap['app'], permissions: snap['permissions'], businesses: [...businesses.values()].sort(byName) })
  }
  // ADR-0097: readable accounts this month's CPQC rule still leaves out (no single rate to reuse).
  const { current_policy, outside } = await import('./cpqc_auto.js')
  const pending = connection.source_revision ? (await outside(connection, await current_policy(team))).map(a => a.name) : []
  // ADR-0124: one box per token on the screen (Business Manager, identity, accounts, status of each).
  const tokens: Record<string, any>[] = []
  team_slots.forEach((s, i) => {
    const label = `Token ${i + 1}`, own = snaps.get(s.id) ?? null
    const mine = accounts.filter(a => a['token'] === label)
    const failed = mine.some(a => TOKEN_ERRORS.has(a['error_code']))
    const entry: Record<string, any> = {
      id: s.id ? String(s.id) : null, label, fingerprint: s.revision ? s.revision.slice(0, 8) : '',
      accounts: mine.length, checked_at: (own ?? {})['checked_at'] ?? null,
      status: failed ? 'token_error' : (mine.some(a => a['access'] === 'missing_permission') ? 'partial' : own !== null ? 'ok' : 'unknown'),
    }
    if (own !== null && ['ceo', 'leader'].includes(ctx['role'])) {
      const listed = new Set((own['accounts'] ?? []).map((a: any) => a['id']))
      const businesses = new Map<string, any>()
      for (const a of own['accounts'] ?? []) if (a['business']) businesses.set(a['business']['id'], a['business'])
      Object.assign(entry, { identity: own['identity'], app: own['app'], businesses: [...businesses.values()].sort(byName), listed: listed.size })
    }
    tokens.push(entry)
  })
  if (team_slots.length > 1 && ['ceo', 'leader'].includes(ctx['role'])) {
    // The Team's Business Managers across every token.
    const merged = new Map<string, any>()
    for (const t of tokens) for (const b of t['businesses'] ?? []) merged.set(b['id'], b)
    if (merged.size) source['businesses'] = [...merged.values()].sort(byName)
  }
  return {
    team, source, accounts, health: await health(connection, accounts, snap),
    policy_pending: pending, can_refresh: manager && Boolean(connection.source_revision), tokens,
  }
}

export const CampaignSourceView = CampaignView('CampaignSourceView', {
  async get(request: Ctx) {
    const ctx = request.auth
    if (request.query['team']) return detail(ctx, allowed_team(ctx, request.query['team']))
    const teams: Record<string, any>[] = []
    for (const t of ctx['teams'] as any[]) {
      const data = await detail(ctx, t['uuid'])
      const src = data['source'] ?? {}
      teams.push({
        team: t['uuid'], configured: Boolean(src['configured']), identity: src['identity'] ?? null, accounts: data['accounts'].length,
        missing_permission: data['accounts'].filter((a: any) => a['access'] === 'missing_permission').length, checked_at: src['checked_at'] ?? null,
      })
    }
    return { teams }
  },
  async post(request: Ctx) {
    const ctx = request.auth
    const data = request.data as Record<string, any>
    if (Object.keys(data).some(k => !['team', 'action', 'token'].includes(k)) || data['action'] !== 'refresh') throw validationError('Chỉ hỗ trợ kiểm tra lại nguồn.')
    const team = allowed_team(ctx, data['team'] ?? null)
    if (!_manager(ctx, team)) throw permissionDenied('Chỉ CEO hoặc Leader của Team được kiểm tra lại nguồn.')
    const connection = (await currentDb().query<CampaignConnection>('SELECT * FROM crm_domain_campaignconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1', [team])).rows[0] ?? null
    if (connection === null || !connection.source_revision) throw validationError('Team chưa có nguồn CPQC.')
    // ADR-0124: `token` checks one of Token 2…N; without it, Token 1.
    const wanted = Object.hasOwn(data, 'token') ? data['token'] : null
    if (Object.hasOwn(data, 'token') && (typeof wanted !== 'string' || !/^[0-9a-f-]{36}$/.test(wanted))) throw validationError('Chỉ hỗ trợ kiểm tra lại nguồn.')
    const slot: Slot | undefined = (await slots(connection)).find(x => (x.id ? String(x.id) : null) === wanted)
    if (slot === undefined) throw permissionDenied('Không có quyền với token này.')
    let added = true
    try {
      added = await currentCache().add(PREFIX + 'lock:' + slot.revision, 1, REFRESH_LOCK)
    } catch {
      added = true // cache unavailable: still allow one bounded read
    }
    if (!added) throw validationError('Nguồn vừa được kiểm tra. Thử lại sau một phút.')
    let result: any
    try {
      result = await new MetaClient({ deadline: monotonic() + 300, source: slot.source, expected_revision: slot.revision }).call('source-info', {})
    } catch (exc) {
      if (!(exc instanceof MetaError)) throw exc
      return respond(exc.code !== 'revision' ? 502 : 409, { code: exc.code, detail: exc.message })
    }
    if (!_valid(result)) return respond(502, { code: 'invalid_data', detail: MESSAGES['invalid_data'] })
    const snap: Record<string, any> = { identity: result['identity'], app: result['app'], permissions: result['permissions'], accounts: result['accounts'] }
    snap['checked_at'] = pyIsoUtc(now())
    if (connection.source_id !== 'legacy') {
      // ADR-0080: a Team's own source follows the token's grants on Meta.
      const { _lock, mirror } = await import('./source_accounts.js')
      await atomic(async () => {
        const locked = await _lock(connection.uuid)
        const current = (await slots(locked)).find(x => x.id === slot.id)
        if (current !== undefined && current.revision === slot.revision && current.source === slot.source) {
          await mirror(locked, result['accounts'], ctx['employee_uuid'], { slot: current })
        }
      })
    }
    try {
      await currentCache().set(PREFIX + slot.revision, JSON.stringify(snap), TTL)
    } catch {
      // cache unavailable
    }
    const out = await detail(ctx, team)
    if (slot.id === null && out['source'] !== null && !('identity' in out['source']) && ['ceo', 'leader'].includes(ctx['role'])) {
      // Cache unavailable: return the fresh read once without persisting it.
      Object.assign(out['source'], { identity: snap['identity'], app: snap['app'], permissions: snap['permissions'], checked_at: snap['checked_at'] })
    }
    return out
  },
})
