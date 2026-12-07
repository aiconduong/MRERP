// crm_domain/ranking_sync.py — purpose-bound service read API. Never accepts browser session privileges.
// PyJWT (EdDSA) verification is done with node:crypto: same header/claim checks, same leeway 0.
import { createHash, createPublicKey, verify as verifySignature } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { type Ctx, ApiError, MSG, currentDb, defineView, methodNotAllowed, now, respond, validationError } from '@mrerp/core'
import { appEnv, crmSetting, securityCache } from '../../../core/src/extra/crm-reports-py.js'
import { report_snapshot } from './report_snapshot.js'
import { ranking } from './rewards_leaderboard.js'

export const PATH = '/api/v1/crm/ranking-sync/'

const authenticationFailed = (detail: string) =>
  new ApiError(401, detail, 'authentication_failed', { 'WWW-Authenticate': 'Bearer', allow: 'POST' })

class Invalid extends Error {}

const b64urlJson = (part: string): any => {
  if (!/^[A-Za-z0-9_-]*$/.test(part)) throw new Invalid()
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
}
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)
/** int(value) as PyJWT applies it to exp/iat/nbf (numbers only; anything else is a DecodeError). */
const claimInt = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v)
  throw new Invalid()
}

/** jwt.decode(token, key, algorithms=['EdDSA'], issuer, audience, options={'require': [...]}) */
function decode(token: string, keys: Record<string, string>): Record<string, any> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Invalid()
  const header = b64urlJson(parts[0])
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Invalid()
  if ('kid' in header && typeof header.kid !== 'string') throw new Invalid()
  if (!(header.kid in keys)) throw new Invalid() // KeyError
  const key = createPublicKey(keys[header.kid])
  const payload = b64urlJson(parts[1])
  if (!/^[A-Za-z0-9_-]*$/.test(parts[2])) throw new Invalid()
  if (header.alg !== 'EdDSA') throw new Invalid()
  if (!verifySignature(null, Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))) throw new Invalid()
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Invalid()
  for (const claim of ['iss', 'aud', 'iat', 'exp', 'scope', 'method', 'target', 'body_sha256']) {
    if (payload[claim] === null || payload[claim] === undefined) throw new Invalid()
  }
  const t = Math.floor(now().getTime() / 1000)
  if (claimInt(payload.iat) > t) throw new Invalid()
  if ('nbf' in payload && claimInt(payload.nbf) > t) throw new Invalid()
  if (claimInt(payload.exp) <= t) throw new Invalid()
  const aud = typeof payload.aud === 'string' ? [payload.aud] : payload.aud
  if (!Array.isArray(aud) || aud.some(a => typeof a !== 'string') || !aud.includes('mrecrm-ranking-sync')) throw new Invalid()
  if (payload.iss !== 'mrerp-ranking-sync') throw new Invalid()
  return payload
}

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

/** RankingServiceAuthentication.authenticate */
export async function RankingServiceAuthentication(request: Ctx): Promise<void> {
  try {
    if (request.method !== 'POST' || request.fullPath !== PATH || request.rawBody.length > 1_000_000) throw new Invalid()
    const value = request.headers.authorization ?? ''
    if (!value.startsWith('Bearer ') || value.length > 4096) throw new Invalid()
    const token = value.slice(7)
    const keys = JSON.parse(readFileSync(crmSetting('RANKING_SYNC_KEYS', 'CRM_RANKING_SYNC_KEYS', '/run/ranking-sync/public.json'), 'utf8')).public_keys
    const c = decode(token, keys)
    if (c.scope !== 'ranking:read' || c.method !== 'POST' || c.target !== PATH ||
      c.body_sha256 !== sha256(request.rawBody) ||
      !isInt(c.iat) || !isInt(c.exp) || !(c.exp - c.iat > 0 && c.exp - c.iat <= 30)) throw new Invalid()
    if (appEnv() === 'production') {
      const nonce = c.jti
      if (typeof nonce !== 'string' || !(nonce.length >= 1 && nonce.length <= 128)) throw new Invalid()
      let accepted: boolean
      try {
        accepted = await securityCache().add('ranking-nonce:' + sha256(Buffer.from(nonce, 'utf8')), 1, 60)
      } catch {
        throw authenticationFailed('Chưa xác minh được kết nối nội bộ.')
      }
      if (!accepted) throw new Invalid()
    }
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw authenticationFailed('Kết nối bảng xếp hạng không hợp lệ.')
  }
  request.user = { isAuthenticated: true, id: 'ranking-sync', perms: new Set<string>(), hasPerm: () => false } as any
  request.auth = { purpose: 'ranking_sync' }
}

type Errors = Record<string, unknown>
const fmt = (key: string, vars: Record<string, unknown> = {}) => MSG[key].replace(/\{(\w+)\}/g, (_, k) => String(vars[k]))
const has = (d: any, k: string) => d !== null && typeof d === 'object' && !Array.isArray(d) && Object.prototype.hasOwnProperty.call(d, k)
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
const uuidOf = (v: unknown): string | null => {
  const s = String(v).trim().replace(/^urn:uuid:/i, '').replace(/^\{(.*)\}$/, '$1')
  if (!UUID_RE.test(s)) return null
  const h = s.replace(/-/g, '').toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

function charOf(item: any, name: string, errs: Errors, { max, blank = false, fallback }: { max: number; blank?: boolean; fallback?: string }): string | undefined {
  if (!has(item, name)) {
    if (fallback !== undefined) return fallback
    errs[name] = [fmt('CharField.required')]; return
  }
  const v = item[name]
  if (v === null) { errs[name] = [fmt('CharField.null')]; return }
  if (typeof v === 'boolean' || (typeof v !== 'string' && typeof v !== 'number')) { errs[name] = [fmt('CharField.invalid')]; return }
  const s = String(v).trim()
  if (s === '' && !blank) { errs[name] = [fmt('CharField.blank')]; return }
  if (Array.from(s).length > max) { errs[name] = [fmt('CharField.max_length', { max_length: max })]; return }
  return s
}

function uuidRef(item: any, name: string, errs: Errors, allowNull = false): string | null | undefined {
  if (!has(item, name)) { errs[name] = [fmt('UUIDField.required')]; return }
  if (item[name] === null) {
    if (!allowNull) errs[name] = [fmt('UUIDField.null')]
    return null
  }
  const u = uuidOf(item[name])
  if (u === null) { errs[name] = [fmt('UUIDField.invalid', { value: item[name] })]; return }
  return u
}

/** TeamRef / EmployeeRef (many=True, required=False) */
function refs(data: any, name: string, errors: Errors, employee: boolean): any[] | undefined {
  if (!has(data, name)) return undefined
  const v = data[name]
  if (v === null) { errors[name] = [fmt('ListSerializer.null')]; return }
  if (!Array.isArray(v)) { errors[name] = { non_field_errors: [fmt('ListSerializer.not_a_list', { input_type: typeof v === 'string' ? 'str' : typeof v === 'object' ? 'dict' : typeof v })] }; return }
  const out: any[] = [], itemErrors: Errors[] = []
  let bad = false
  for (const item of v) {
    const errs: Errors = {}
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      itemErrors.push({ non_field_errors: [fmt('Serializer.invalid', { datatype: Array.isArray(item) ? 'list' : typeof item === 'string' ? 'str' : item === null ? 'NoneType' : typeof item })] })
      bad = true
      continue
    }
    const row: Record<string, any> = { uuid: uuidRef(item, 'uuid', errs), name: charOf(item, 'name', errs, { max: 180 }) }
    if (employee) {
      row.code = charOf(item, 'code', errs, { max: 80 })
      row.team_uuid = uuidRef(item, 'team_uuid', errs, true)
      row.job_title = charOf(item, 'job_title', errs, { max: 120, blank: true, fallback: '' })
      row.rank = charOf(item, 'rank', errs, { max: 16, blank: true, fallback: '' })
    }
    itemErrors.push(errs)
    if (Object.keys(errs).length) bad = true
    out.push(row)
  }
  if (bad) { errors[name] = itemErrors; return }
  return out
}

/** SyncQuery serializer */
export function SyncQuery(data: any): Record<string, any> {
  const errors: Errors = {}
  const out: Record<string, any> = {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw validationError({ non_field_errors: [fmt('Serializer.invalid', { datatype: Array.isArray(data) ? 'list' : typeof data })] })
  }
  if (!has(data, 'action')) errors.action = [fmt('ChoiceField.required')]
  else if (data.action === null) errors.action = [fmt('ChoiceField.null')]
  else if (!['changes', 'ranking'].includes(String(data.action))) errors.action = [fmt('ChoiceField.invalid_choice', { input: String(data.action) })]
  else out.action = String(data.action)
  if (!has(data, 'after')) out.after = 0
  else {
    const raw = data.after
    const s = typeof raw === 'string' ? raw.trim() : raw
    const n = typeof s === 'number' ? s : typeof s === 'string' && /^[+-]?\d+(\.0*)?$/.test(s) ? Number(s) : NaN
    if (raw === null) errors.after = [fmt('IntegerField.null')]
    else if (typeof s === 'boolean' || !Number.isInteger(n)) errors.after = [fmt('IntegerField.invalid')]
    else if (n < 0) errors.after = [fmt('IntegerField.min_value', { min_value: 0 })]
    else out.after = n
  }
  if (has(data, 'month')) {
    const v = data.month
    if (v === null) errors.month = [fmt('RegexField.null')]
    else if (typeof v === 'boolean' || (typeof v !== 'string' && typeof v !== 'number')) errors.month = [fmt('CharField.invalid')]
    else {
      const s = String(v).trim()
      if (s === '') errors.month = [fmt('RegexField.blank')]
      else if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(s)) errors.month = [fmt('RegexField.invalid')]
      else out.month = s
    }
  }
  const teams = refs(data, 'teams', errors, false)
  if (teams !== undefined) out.teams = teams
  const employees = refs(data, 'employees', errors, true)
  if (employees !== undefined) out.employees = employees
  if (Object.keys(errors).length) throw validationError(errors)
  return out
}

// http_method_names = ['post']: DRF authenticates before refusing the method, so other methods get the 401 of
// RankingServiceAuthentication (which only accepts POST) like Python.
const refused = (request: Ctx) => { throw methodNotAllowed(request.method) }

export const RankingSyncView = defineView({
  get: refused, put: refused, patch: refused, delete: refused,
  async post(request: Ctx) {
    const values = SyncQuery(request.data)
    const result = await report_snapshot(async () => {
      if (values.action === 'changes') {
        const cutoff = new Date(now().getTime() - 30_000).toISOString()
        const events = (await currentDb().query<{ id: number; month: string }>(
          'SELECT id, month FROM crm_domain_reportpublication WHERE id > $1 AND created_at <= $2 ORDER BY id LIMIT 100', [values.after, cutoff])).rows
          .map(r => ({ id: Number(r.id), month: r.month }))
        return { cursor: events.length ? events[events.length - 1].id : values.after, events }
      }
      if (!values.month || !('teams' in values) || !('employees' in values) || values.teams.length > 500 || values.employees.length > 10000) {
        throw validationError('Thiếu tham chiếu hoặc kỳ hợp lệ.')
      }
      const teams = values.teams.map((t: any) => ({ ...t, uuid: String(t.uuid) }))
      const employees = values.employees.map((e: any) => ({ ...e, uuid: String(e.uuid), team_uuid: e.team_uuid ? String(e.team_uuid) : null }))
      if (new Set(teams.map((t: any) => t.uuid)).size !== teams.length || new Set(employees.map((e: any) => e.uuid)).size !== employees.length) {
        throw validationError('Tham chiếu trùng.')
      }
      const ctx = { role: 'rewards_reader', teams, employees }
      const out: Record<string, any> = {}
      for (const mode of ['revenue', 'profit', 'ratio']) {
        out[mode] = await ranking({ month: values.month, report_source: 'facebook_sheet', sort: mode }, ctx)
      }
      return out
    })
    return respond(200, result, { 'Cache-Control': 'no-store', allow: 'POST' })
  },
}, { authenticate: RankingServiceAuthentication })
