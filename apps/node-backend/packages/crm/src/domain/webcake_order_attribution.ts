// Port of crm_domain/webcake_order_attribution.py.
// Per-receipt Ads evidence. Never changes a page owner or an accepted order.
import { works_in } from './people_teams.js'
import { currentDb, now } from '@mrerp/core'
import { parse_qs, urlsplit } from '../../../core/src/extra/crm-core-urllib.js'
import { pySplitJoin } from '../../../core/src/extra/crm-sales-py.js'
import { pyIsoUtc } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { astimezone, dateIso, make_aware, parse_datetime } from '../../../core/src/extra/crm-sheet-b-pytime.js'
import { RE_D, isDict, pyEnv, pyStr, pyStrCmp, pyStrip, pyTruthy, pyUUID } from '../../../core/src/extra/crm-webcake-a-py.js'
import { sortedJsonDigest } from '../../../core/src/extra/crm-webcake-b-py.js'
import { canonical_code, code_person, CODE_KEY, usable_code } from './ads_code_fix.js'
import { source_references } from './campaign_identity.js'
import { recognizable } from './campaigns.js'
import { MetaClient, MetaError } from './reader_client.js'
import { ads_code, codes_in_any_field } from './webcake_attribution.js'

export function enabled(): boolean {
  return (pyEnv('WEBCAKE_ADS_ATTRIBUTION_ENABLED') ?? '0') === '1'
}

const DIGITS = new RegExp(`^${RE_D}{1,40}$`, 'u')
const ACCOUNT = new RegExp(`^act_${RE_D}{1,40}$`, 'u')

/** Only documented URL slots; never interpret a campaign name as an ID. */
export function ids(payload: Record<string, any>): Record<string, string> {
  let query: Record<string, string[]>
  try {
    const location = payload?.location
    query = parse_qs(urlsplit(pyTruthy(location) ? pyStr(location) : '').query, { keep_blank_values: true, max_num_fields: 100 })
  } catch (e: any) {
    if (e?.name === 'ValueError') throw new MetaError('invalid_data')
    throw e
  }
  const result: Record<string, string> = {}
  const slots: [string, string[]][] = [['ad', ['ad_id', 'utm_content']], ['campaign', ['campaign_id', 'utm_id', 'utm_campaign']]]
  for (const [kind, keys] of slots) {
    const values = new Set<string>()
    for (const key of keys) {
      for (const value of query[key] ?? []) {
        if (!value) continue
        if (DIGITS.test(value)) values.add(value)
        // Legacy text UTM campaigns/content are names, not IDs.
        else if (['ad_id', 'campaign_id', 'utm_id'].includes(key) || value.includes('{{')) throw new MetaError('invalid_data')
      }
    }
    if (values.size > 1) throw new MetaError('invalid_data')
    if (values.size) result[kind] = [...values][0]
  }
  return result
}

const keyOf = (query: Record<string, string>) => query.ad ? 'ad:' + query.ad : 'campaign:' + query.campaign
const later = (seconds: number) => pyIsoUtc(new Date(now().getTime() + seconds * 1000))
const nowParam = () => pyIsoUtc(now())

async function cachedEvidence(key: string): Promise<any | undefined> {
  const row = (await currentDb().query('SELECT evidence FROM crm_domain_webcakeadsidentity WHERE key = $1 AND expires_at > $2', [key, nowParam()])).rows[0]
  return row ? row.evidence : undefined
}

/** WebcakeAdsIdentity.objects.update_or_create(key=key, defaults={...}) */
async function storeEvidence(key: string, evidence: unknown, expires_at: string): Promise<void> {
  await currentDb().query(
    `INSERT INTO crm_domain_webcakeadsidentity (key, evidence, expires_at) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET evidence = EXCLUDED.evidence, expires_at = EXCLUDED.expires_at`,
    [key, JSON.stringify(evidence), expires_at])
}

const get = (obj: Record<string, any>, key: string, dflt: unknown) => (Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : dflt)

export async function lookup(query: Record<string, string>): Promise<Record<string, any>> {
  const key = keyOf(query)
  const cached = await cachedEvidence(key)
  let data: any
  if (cached !== undefined) {
    data = cached
    if (pyTruthy(data.error)) throw new MetaError(data.error)
  } else {
    try {
      const result = await new MetaClient().call('ads-identity', query)
      data = result?.data ?? null
    } catch (exc) {
      if (exc instanceof MetaError) await storeEvidence(key, { error: exc.code }, later(5 * 60))
      throw exc
    }
    if (!isDict(data) || ['ad_id', 'campaign_id', 'account_id', 'campaign_name'].some(k => typeof data[k] !== 'string')) throw new MetaError('invalid_data')
    if (!ACCOUNT.test(data.account_id)) throw new MetaError('invalid_data')
    if (get(query, 'ad', data.ad_id) !== data.ad_id || get(query, 'campaign', data.campaign_id) !== data.campaign_id) throw new MetaError('invalid_data')
    await storeEvidence(key, data, later(3600))
  }
  if (get(query, 'ad', data.ad_id) !== data.ad_id || get(query, 'campaign', data.campaign_id) !== data.campaign_id) throw new MetaError('invalid_data')
  return data
}

async function teamAccount(account_id: unknown, team: unknown): Promise<boolean> {
  const sql = `SELECT 1 FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
                WHERE a.available AND c.team_uuid = $1 AND ${account_id === null || account_id === undefined ? 'a.account_id IS NULL' : 'a.account_id = $2'} LIMIT 1`
  const params = account_id === null || account_id === undefined ? [pyStr(team)] : [pyStr(team), account_id]
  return (await currentDb().query(sql, params)).rows.length > 0
}

/** {e['uuid']: e for e in refs if recognizable(name, [e])} */
function recognized(name: string, refs: Record<string, any>[]): Map<string, Record<string, any>> {
  const matches = new Map<string, Record<string, any>>()
  for (const e of refs) if (recognizable(name, [e])) matches.set(e.uuid, e)
  return matches
}

/** The ad's person from a reading already cached (never a new Facebook call); None when unknown. */
export async function cached_ads(query: Record<string, string>, team: unknown, refs: Record<string, any>[]): Promise<Record<string, any> | null> {
  const key = keyOf(query)
  const cached = await cachedEvidence(key)
  const data = cached !== undefined ? cached : null
  if (!isDict(data) || pyTruthy(data.error) || typeof data.campaign_name !== 'string') return null
  if (!(await teamAccount(data.account_id ?? null, team))) return null
  const matches = recognized(data.campaign_name, refs)
  const person = matches.size === 1 ? [...matches.values()][0] : null
  return person ? { ...data, uuid: person.uuid, code: person.code, name: person.name } : null
}

/** True when the code names someone anywhere in the company (any Team's ERP code or Ads code table). */
export async function company_code(ctx: any, code: unknown): Promise<boolean> {
  const wanted = pySplitJoin(pyStr(pyTruthy(code) ? code : '').toUpperCase())
  const people: any[] = [...(ctx?.employees ?? []), ...(ctx?.former_employees ?? []), ...(ctx?.performance_employees ?? [])]
  if (people.some(e => pySplitJoin(pyStr(pyTruthy(e.code) ? e.code : '').toUpperCase()) === wanted)) return true
  // raw read: the pinned webhook-worker image predates the model
  return (await currentDb().query('SELECT 1 FROM crm_domain_adscodealias WHERE UPPER(code) = $1 LIMIT 1', [wanted])).rows.length > 0
}

// ADR-0122: holds of an order whose form code names nobody of the Team; the order is counted under the code instead.
export const CODE_HOLDS: ReadonlySet<string> = new Set(['radio_identity_unverified', 'ads_identity_unverified', 'ads_account_outside_team',
  'ads_lookup_invalid_data', 'ads_lookup_permission'])

/** 28/11/2026: a Team with no Facebook ad account in CRM cannot read its ads (Trend: every lookup was refused and
 * 1,300 orders waited). Its form Ads code decides at once (ADR-0098); Facebook is never asked for it. */
export async function has_facebook_source(team: unknown): Promise<boolean> {
  if (!pyTruthy(team)) return false
  return (await currentDb().query(
    `SELECT 1 FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
      WHERE c.team_uuid = $1 AND a.available LIMIT 1`, [pyStr(team)])).rows.length > 0
}

const PREFETCH_ERRORS = new Set(['permission', 'invalid_data', 'rate_limit', 'network', 'timeout', 'token'])
const PREFETCH_TRANSIENT = new Set(['rate_limit', 'network', 'timeout', 'token', 'permission'])

/** One bounded metadata read for repeated Ad IDs; no attribution decisions. */
export async function prefetch_ads(receipts: { payload: any }[]): Promise<void> {
  let wanted: string[] = []
  for (const row of receipts) {
    let query: Record<string, string>
    try { query = ids(row.payload) } catch (e) { if (e instanceof MetaError) continue; throw e }
    if (query.ad && !wanted.includes(query.ad)) wanted.push(query.ad)
  }
  const cached = new Set((await currentDb().query<{ key: string }>(
    'SELECT key FROM crm_domain_webcakeadsidentity WHERE key = ANY($1) AND expires_at > $2', [wanted.map(x => 'ad:' + x), nowParam()])).rows.map(r => r.key))
  wanted = wanted.filter(x => !cached.has('ad:' + x)).slice(0, 20)
  if (!wanted.length) return
  let found: Record<string, any> = {}
  try {
    const result = await new MetaClient().call('ads-identities', { ads: wanted.join(',') })
    const data = result?.data ?? null
    const errors = result && Object.prototype.hasOwnProperty.call(result, 'errors') ? result.errors : []
    if (!Array.isArray(data) || !Array.isArray(errors)) throw new MetaError('invalid_data')
    for (const item of data) {
      if (!isDict(item) || ['ad_id', 'campaign_id', 'account_id', 'campaign_name'].some(k => typeof item[k] !== 'string')
          || !wanted.includes(item.ad_id) || item.ad_id in found
          || !DIGITS.test(item.campaign_id) || !ACCOUNT.test(item.account_id)) {
        throw new MetaError('invalid_data')
      }
      found[item.ad_id] = { ad_id: item.ad_id, campaign_id: item.campaign_id, account_id: item.account_id, campaign_name: item.campaign_name }
    }
    for (const item of errors) {
      if (!isDict(item) || !wanted.includes(item.ad_id) || item.ad_id in found || !PREFETCH_ERRORS.has(item.code)) throw new MetaError('invalid_data')
      found[item.ad_id] = { error: item.code }
    }
    const keys = Object.keys(found)
    if (keys.length !== new Set(wanted).size || keys.some(k => !wanted.includes(k))) throw new MetaError('invalid_data')
  } catch (exc) {
    if (!(exc instanceof MetaError)) throw exc
    // An old reader or malformed batch may still work through the existing
    // single-ID path. Quota/transport failures must not trigger 20 more calls.
    if (!PREFETCH_TRANSIENT.has(exc.code)) return
    found = Object.fromEntries(wanted.map(ad => [ad, { error: exc.code }]))
  }
  for (const [ad, evidence] of Object.entries(found)) {
    await storeEvidence('ad:' + ad, evidence, later(pyTruthy(evidence.error) ? 5 * 60 : 3600))
  }
}

/** ADR-0122: an order with a form Ads code never waits for Facebook (the code decides), so it is ready at once. */
export function cached_priority(row: { payload: any }, cache: Record<string, any> | Map<string, any>): number {
  const [code, error] = ads_code(row.payload)
  if (code && !error) return 0
  let query: Record<string, string>
  try { query = ids(row.payload) } catch (e) { if (e instanceof MetaError) return 1; throw e }
  if (!Object.keys(query).length) return 0
  const key = keyOf(query)
  const has = cache instanceof Map ? cache.has(key) : Object.prototype.hasOwnProperty.call(cache, key)
  if (!has) return 2
  const evidence = cache instanceof Map ? cache.get(key) : cache[key]
  return pyTruthy(evidence?.error) ? 1 : 0
}

export async function references(ctx: any, team: unknown): Promise<Record<string, any>[]> {
  // ADR-0114 (user 28/11): an ERP profile is enough, with or without an ERP login (DONGNT/MRE089 had none); HR may
  // open the login later. People who left are included with their leave day: evaluate() keeps only their orders up
  // to that day (ADR-0102 rule for costs). Never another Team's profile.
  const eligible: Record<string, any>[] = (ctx?.employees ?? []).filter((e: any) => pyStr(e.team_uuid ?? null) === pyStr(team))
  const current = new Set(eligible.map(e => pyStr(e.uuid)))
  eligible.push(...(ctx?.former_employees ?? []).filter((e: any) => pyStr(e.team_uuid ?? null) === pyStr(team) && !current.has(pyStr(e.uuid ?? null))))
  // CPQC recognizes campaigns by the Ads code in performance_employees (e.g.
  // DUONGEDU for MRE078). Add that code only for already eligible people, and
  // never a code that maps to more than one employee.
  const by_uuid = new Map<string, Record<string, any>>()
  for (const e of eligible) by_uuid.set(pyStr(e.uuid), e)
  const owners = new Map<string, Set<string>>()
  const own = (code: string, uuid: string) => {
    if (!owners.has(code)) owners.set(code, new Set())
    owners.get(code)!.add(uuid)
  }
  for (const p of ctx?.performance_employees ?? []) {
    const code = pySplitJoin(pyStr(pyTruthy(p.code) ? p.code : '').toUpperCase())
    if (code) own(code, pyStr(p.uuid ?? null))
  }
  // 25/11 (user: "Có, nhận luôn"): the Team's CRM Google Ads code list (ADR-0096) also names the person,
  // e.g. Trend forms say TULT. Same rule: only eligible people of this Team, never a shared code.
  // Raw read: the pinned webhook-worker image (19/11) predates the AdsCodeAlias model; the table exists.
  const aliases = (await currentDb().query<{ code: string; employee_uuid: string }>(
    'SELECT code, employee_uuid FROM crm_domain_adscodealias WHERE team_uuid = $1', [pyUUID(pyStr(team)).replace(/-/g, '')])).rows
  for (const { code: raw, employee_uuid } of aliases) {
    const code = pySplitJoin(pyStr(pyTruthy(raw) ? raw : '').toUpperCase())
    if (code) own(code, pyUUID(pyStr(employee_uuid)))
  }
  const known = new Set(eligible.map(e => JSON.stringify([pyStr(e.uuid), pySplitJoin(e.code.toUpperCase())])))
  const extra: Record<string, any>[] = []
  for (const [code, uuids] of owners) {
    if (uuids.size !== 1) continue
    for (const uuid of uuids) {
      if (by_uuid.has(uuid) && !known.has(JSON.stringify([uuid, code]))) extra.push({ ...by_uuid.get(uuid)!, code })
    }
  }
  return source_references([...eligible, ...extra])
}

/** The order's day in Vietnam time (ERP leave days are Vietnam days), as 'YYYY-MM-DD'. */
export function order_day(payload: Record<string, any>, source_timezone: string | null = 'UTC'): string | null {
  let moment
  try {
    moment = parse_datetime(pyStr(pyTruthy(payload?.inserted_at) ? payload.inserted_at : ''))
  } catch (e: any) {
    if (e?.name === 'ValueError') return null
    throw e
  }
  if (!moment) return null
  moment = make_aware(moment, source_timezone || 'UTC') // same rule as publishing the order
  return dateIso(astimezone(moment, 'Asia/Ho_Chi_Minh'))
}

const upperStrip = (v: string) => pyStrip(v).toUpperCase()

export async function evaluate(row: any, c: Record<string, any>, ctx: any): Promise<Record<string, any>> {
  const evidence: Record<string, any> = { version: 1, payload_hash: row.payload_hash, radio_code: '', radio: null, ads: null, flags: [] }
  if (pyTruthy(row.attribution?.history_run)) evidence.history_run = row.attribution.history_run
  const refs = await references(ctx, c.team_uuid)
  let [code, error] = ads_code(row.payload)
  if (code && !error) {
    code = await canonical_code(c.team_uuid, code) // ADR-0118: a typo'd form code reads as the right code
  }
  if (!code && !error) {
    // 25/11: the Ads code may sit in a field name CRM has never seen; accept only an exact Team code.
    const found = codes_in_any_field(row.payload, refs.map(e => e.code))
    if (found.size === 1) {
      code = [...found][0]; evidence.code_field = 'other'
    } else if (found.size > 1) {
      // Two codes: a code WAS chosen, so hold for review (never drop as "missing").
      code = [...found].sort(pyStrCmp).join('/'); error = 'conflicting_ads_code'
    }
  }
  evidence.radio_code = code || ''
  const radio = new Map<string, Record<string, any>>()
  for (const e of refs) if (upperStrip(e.code) === code) radio.set(e.uuid, e)
  if (!error && radio.size === 1) {
    const person = [...radio.values()][0]
    evidence.radio = { uuid: person.uuid, code: person.code, name: person.name }
  }
  try {
    const query = ids(row.payload)
    evidence.ids = query
    const hasQuery = Object.keys(query).length > 0
    if (hasQuery && pyTruthy(evidence.radio)) {
      // ADR-0098/ADR-0122: the form code already names the person; Facebook never decides or holds the order.
      // A reading already in the cache still flags an ad of someone else (ads_mismatch).
      const cached = await cached_ads(query, c.team_uuid, refs)
      if (cached) evidence.ads = cached
    } else if (hasQuery && !(code && !error) && await has_facebook_source(c.team_uuid)) {
      // ADR-0122: an order with a form code is decided by the code (a person, else the code itself); only a
      // code-less order still asks Facebook, to suggest a person to the reviewer.
      const raw = await lookup(query)
      if (!(await teamAccount(raw.account_id, c.team_uuid))) {
        evidence.error = 'ads_account_outside_team'; return evidence
      }
      // A campaign that has changed personnel is not safe to resolve from its current name.
      const history = (await currentDb().query('SELECT history FROM crm_domain_campaignrecognition WHERE account_id = $1 AND campaign_id = $2 ORDER BY id LIMIT 1',
        [raw.account_id, raw.campaign_id])).rows[0]
      const owners = new Set<string>()
      for (const h of history ? history.history : []) {
        if (pyTruthy(h.employee_uuid)) owners.add(JSON.stringify([h.employee_uuid ?? null, h.team_uuid ?? null]))
      }
      // Deduplicate aliases of the same UUID before matching a name.
      const matches = recognized(raw.campaign_name, refs)
      const person = matches.size === 1 ? [...matches.values()][0] : null
      const same = person ? owners.size > 0 && works_in(person).filter(t => owners.has(JSON.stringify([person.uuid, t]))).length === owners.size : false
      if (!person || (owners.size && !same)) {
        evidence.error = 'ads_identity_unverified'; return evidence
      }
      evidence.ads = { ...raw, uuid: person.uuid, code: person.code, name: person.name }
    }
  } catch (exc) {
    if (!(exc instanceof MetaError)) throw exc
    evidence.error = 'ads_lookup_' + exc.code; return evidence
  }
  if (!pyTruthy(evidence.radio)) {
    evidence.error = error || (!code ? 'missing_ads_code' : 'radio_identity_unverified'); return evidence
  }
  const left_on = radio.size ? [...radio.values()][0].left_on ?? null : null
  const day = order_day(row.payload, c.source_timezone ?? null)
  if (pyTruthy(left_on) && day && day > left_on) {
    // ADR-0114: the code's owner had left before this order; a reviewer decides (never their sales after leaving).
    evidence.error = 'employee_left_before_order'; return evidence
  }
  if (pyTruthy(evidence.ads) && evidence.ads.uuid !== evidence.radio.uuid) evidence.flags = ['ads_mismatch']
  return evidence
}

// ADR-0085: held Ads reasons a reviewer may settle by choosing the employee directly.
// Temporary Facebook errors (network, timeout, rate limit, token) keep retrying by themselves.
export const ASSIGNABLE: ReadonlySet<string> = new Set([
  'ads_lookup_invalid_data', 'ads_lookup_permission',
  'ads_identity_unverified', 'ads_account_outside_team', 'unknown_ads', 'missing_ads_code',
  'radio_identity_unverified', 'employee_left_before_order', 'invalid_ads_code', 'conflicting_ads_code', 'unknown_or_ambiguous_ads_code',
])

export function evidence_hash(evidence: Record<string, any>): string {
  return sortedJsonDigest(Object.fromEntries(Object.entries(evidence).filter(([k]) => k !== 'flags' && k !== 'checked_at')))
}

/** Return an ephemeral per-order policy only after a verified decision. */
export async function policy_for(row: any, c: Record<string, any>, ctx: any, evidence: Record<string, any>): Promise<Record<string, any> | null> {
  const decision = isDict(row.attribution_decision) ? row.attribution_decision : {}
  // ADR-0098 (user, 19/11): the Ads code the employee put on the form decides, like the Sheet, whatever
  // the ad says and even when Facebook cannot be read. A reviewer's choice on this same evidence still wins.
  let chosen = (pyTruthy(evidence.radio) ? evidence.radio : {}).uuid ?? null
  if (evidence.error === 'employee_left_before_order') chosen = null // ADR-0114: only a reviewer's choice
  if (decision.evidence_hash === evidence_hash(evidence) && pyTruthy(decision.employee_uuid)) chosen = decision.employee_uuid
  if (!pyTruthy(chosen)) {
    // ADR-0122 (user 02/12/2026): a code that belongs to nobody of the Team still counts for the Team, under the
    // code ("Nhân sự mới · CODE"); mapping the code to a person later moves it in the reports.
    const code = evidence.radio_code || ''
    // Only a code nobody of the Team holds: a code two people share stays for a reviewer (never guessed).
    // A code of someone in another Team stays for a reviewer too (a shared POS shop, a moved person).
    const owners = (await references(ctx, c.team_uuid)).filter(e => upperStrip(e.code) === code)
    // ADR-0148 (user 09/12/2026): no code, or a code nobody holds in ERP (BỘT, TIN, 187…), counts for the person who
    // holds the order's page, when that person works in the Team now. A reviewer's choice already won above.
    if (['missing_ads_code', 'radio_identity_unverified'].includes(evidence.error) && !pyTruthy(evidence.radio) && !owners.length
        && !(code && await company_code(ctx, code))) {
      const { holder_of, page_of } = await import('./page_owner.js')
      const holder = await holder_of(c.team_uuid, page_of(row.payload))
      const person = holder ? (ctx?.employees ?? []).find((e: any) => pyStr(e.uuid) === holder && pyStr(e.team_uuid ?? null) === pyStr(c.team_uuid)) : null
      if (person) {
        const policy = structuredClone(c)
        const ref = (await references(ctx, c.team_uuid)).filter(e => e.uuid === pyStr(person.uuid)).at(-1) // last = the Ads code, as for a chosen person
        Object.assign(policy.report_binding, { employee_uuid: pyStr(person.uuid), employee_code: ref?.code ?? '', attribution_key: 'employee:' + pyStr(person.uuid) })
        return policy
      }
    }
    if (CODE_HOLDS.has(evidence.error) && !pyTruthy(evidence.radio) && usable_code(code) && !owners.length
        && !(await company_code(ctx, code))) {
      const policy = structuredClone(c)
      Object.assign(policy.report_binding, { employee_uuid: code_person(c.team_uuid, code), employee_code: code, attribution_key: CODE_KEY + code })
      return policy
    }
    return null
  }
  const people = new Map<string, Record<string, any>>()
  for (const e of await references(ctx, c.team_uuid)) people.set(e.uuid, e)
  if (!people.has(chosen)) return null
  const policy = structuredClone(c)
  Object.assign(policy.report_binding, { employee_uuid: chosen, employee_code: people.get(chosen)!.code, attribution_key: 'employee:' + chosen })
  return policy
}
