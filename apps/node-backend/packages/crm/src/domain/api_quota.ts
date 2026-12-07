// ADR-0144: "Hạn mức API" tab in Cấu hình kết nối → Team → CPQC. Read-only.
// The Facebook reader reports the last usage Meta sent (numbers only); a beat task samples it every minute into
// crm_domain_apiquotasample (kept 7 days). The view joins that with the Team's own accounts. It never calls Meta or Google.
import { type Ctx, currentCache, currentDb, defineView, now, permissionDenied, respond } from '@mrerp/core'
import { reader_request, setting } from './reader_client.js'

const rows = async <T = any>(sql: string, params: unknown[] = []): Promise<T[]> => (await currentDb().query<T>(sql, params)).rows
const KEEP_DAYS = 7
const VIEW_SECONDS = 30
export const VIEWERS = new Set(['ceo', 'leader', 'accountant'])

export interface Usage { measured_at: string | null; app: number | null; business: number | null; ad_account: number | null; interval: number | null; wait_until: string | null; accounts: { account: string; usage: number; at: string }[] }

const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000 ? Math.round(v * 10) / 10 : null
const stamp = (v: unknown): string | null => typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null

/** Keeps only the fields and shapes the reader may send; anything else is dropped. */
export function clean_usage(raw: unknown): Usage {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const accounts = (Array.isArray(r.accounts) ? r.accounts : []).flatMap((a: any) =>
    a && typeof a.account === 'string' && /^act_\d{1,40}$/.test(a.account) && num(a.usage) !== null && stamp(a.at) ? [{ account: a.account, usage: num(a.usage)!, at: stamp(a.at)! }] : []).slice(0, 2000)
  const interval = typeof r.interval === 'number' && [5, 15, 30, 60].includes(r.interval) ? r.interval : num(r.interval)
  return { measured_at: stamp(r.measured_at), app: num(r.app), business: num(r.business), ad_account: num(r.ad_account), interval, wait_until: stamp(r.wait_until), accounts }
}

/** GET https://facebook-reader:8443/v1/usage over the reader's mutual TLS. */
export async function read_usage(): Promise<Usage> {
  const response = await reader_request('https://facebook-reader:8443/v1/usage', {
    method: 'GET', headers: { Accept: 'application/json' }, timeoutSeconds: 5, maxBytes: 512 * 1024,
    tls: { ca: setting('FACEBOOK_READER_CA', '/run/reader-client/ca.crt'), cert: setting('FACEBOOK_READER_CERT', '/run/reader-client/client.crt'), key: setting('FACEBOOK_READER_KEY', '/run/reader-client/client.key') },
  })
  if (response.status !== 200 || response.body.length > 512 * 1024) throw new Error('reader_usage_failed')
  return clean_usage(JSON.parse(response.body.toString('utf8')))
}

/** Beat task (every minute): one sample, then drop samples older than 7 days. A reader failure is a sample too. */
export async function sample_api_quota(): Promise<void> {
  let usage: Usage | null = null
  try { usage = await read_usage() } catch { usage = null }
  const at = now()
  await currentDb().query(`INSERT INTO crm_domain_apiquotasample (sampled_at, ok, measured_at, app, business, ad_account, "interval", wait_until, accounts)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
  [at, usage !== null, usage?.measured_at ?? null, usage?.app ?? null, usage?.business ?? null, usage?.ad_account ?? null, usage?.interval ?? null, usage?.wait_until ?? null, JSON.stringify(usage?.accounts ?? [])])
  await currentDb().query('DELETE FROM crm_domain_apiquotasample WHERE sampled_at < $1', [new Date(at.getTime() - KEEP_DAYS * 86400_000)])
}

/** Reader rule (facebook-reader RequestPacer): the highest usage decides the pause between Meta calls. */
export const pace = (usage: number) => usage >= 90 ? 60 : usage >= 80 ? 30 : usage >= 60 ? 15 : 5
export function status(top: number | null, wait_until: string | null, at: Date): 'normal' | 'slowed' | 'throttled' | 'unknown' {
  if (wait_until && Date.parse(wait_until) > at.getTime()) return 'throttled'
  if (top === null) return 'unknown'
  return top >= 90 ? 'throttled' : top >= 60 ? 'slowed' : 'normal'
}
const n = (v: unknown) => v === null || v === undefined ? null : Number(v)
const iso = (v: unknown) => v ? new Date(v as any).toISOString() : null
const day = (v: unknown) => v ? (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10)) : null

export async function team_quota(team: string): Promise<Record<string, unknown>> {
  const at = now()
  const samples = await rows(`SELECT sampled_at, ok, measured_at, app, business, ad_account, "interval", wait_until, accounts
    FROM crm_domain_apiquotasample WHERE sampled_at >= $1 ORDER BY sampled_at`, [new Date(at.getTime() - 24 * 3600_000)])
  const latest = samples.at(-1) ?? null
  // Fresh means sampled within 3 minutes and the reader answered.
  const fresh = Boolean(latest && latest.ok && at.getTime() - new Date(latest.sampled_at).getTime() <= 180_000)
  const lastOk = [...samples].reverse().find(s => s.ok) ?? null
  const top = (s: any) => { const v = [n(s.app), n(s.business), n(s.ad_account)].filter((x): x is number => x !== null); return v.length ? Math.max(...v) : null }
  const shared = lastOk ? {
    measured_at: iso(lastOk.measured_at) ?? iso(lastOk.sampled_at), sampled_at: iso(lastOk.sampled_at), fresh,
    app: n(lastOk.app), business: n(lastOk.business), ad_account: n(lastOk.ad_account),
    interval: n(lastOk.interval), wait_until: iso(lastOk.wait_until),
    status: fresh ? status(top(lastOk), iso(lastOk.wait_until), at) : 'unknown',
  } : { measured_at: null, sampled_at: null, fresh: false, app: null, business: null, ad_account: null, interval: null, wait_until: null, status: 'unknown' }
  // 24 h in 10-minute buckets: highest usage seen in the bucket (null when the reader did not answer).
  const buckets = new Map<number, { max: number | null; interval: number | null }>()
  for (const s of samples) {
    const key = Math.floor(new Date(s.sampled_at).getTime() / 600_000) * 600_000
    const b = buckets.get(key) ?? { max: null, interval: null }
    const v = s.ok ? top(s) : null
    if (v !== null && (b.max === null || v > b.max)) b.max = v
    if (s.ok && n(s.interval) !== null) b.interval = Math.max(b.interval ?? 0, n(s.interval)!)
    buckets.set(key, b)
  }
  const series = [...buckets].sort((a, b) => a[0] - b[0]).map(([k, b]) => ({ at: new Date(k).toISOString(), usage: b.max, interval: b.interval }))

  const usageOf = new Map<string, { usage: number; at: string }>()
  for (const a of (lastOk?.accounts ?? []) as any[]) usageOf.set(a.account, { usage: a.usage, at: a.at })
  const facebook = await rows(`SELECT a.uuid, a.account_id, a.name,
      (SELECT max(r.fetched_at) FROM crm_domain_campaignreset r WHERE r.account_id = a.uuid AND r.fetched_at IS NOT NULL) AS last_read,
      (SELECT max(c.date) FROM crm_domain_campaigncoverage c WHERE c.account_id = a.uuid) AS through,
      (SELECT max(k.retry_at) FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection k ON k.uuid = i.collection_id
        LEFT JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
        WHERE i.account_id = a.uuid AND k.status IN ('collecting', 'ready', 'waiting', 'held', 'paused', 'blocked')
          AND (i.job_id IS NULL OR r.status <> 'complete') AND k.retry_at > $2) AS deferred_until,
      EXISTS (SELECT 1 FROM crm_domain_campaigncollectionitem i JOIN crm_domain_campaigncollection k ON k.uuid = i.collection_id
        LEFT JOIN crm_domain_campaignreset r ON r.uuid = i.job_id
        WHERE i.account_id = a.uuid AND k.status IN ('collecting', 'ready', 'waiting', 'held', 'paused', 'blocked')
          AND (i.job_id IS NULL OR r.status <> 'complete')) AS waiting
    FROM crm_domain_campaignaccount a JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
    WHERE c.team_uuid = $1 AND a.available ORDER BY a.name, a.uuid`, [team, at])
  const google = await rows(`SELECT a.uuid, a.name,
      (SELECT max(s.finished_at) FROM crm_domain_googleadssync s WHERE s.account_id = a.uuid AND s.state = 'ok') AS last_read,
      (SELECT max(d.date) FROM crm_domain_googleadscampaignday d WHERE d.account_id = a.uuid) AS through,
      (SELECT s.error_code FROM crm_domain_googleadssync s WHERE s.account_id = a.uuid ORDER BY s.id DESC LIMIT 1) AS error_code,
      (SELECT count(*)::int FROM crm_domain_googleadssync s WHERE s.account_id = a.uuid AND s.error_code = 'rate_limit' AND s.finished_at >= $2) AS limited_24h
    FROM crm_domain_googleadsaccount a JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id
    WHERE c.team_uuid = $1 AND a.available AND NOT a.manager ORDER BY a.name, a.uuid`, [team, new Date(at.getTime() - 24 * 3600_000)])
  const accounts = [
    ...facebook.map(a => {
      const u = usageOf.get(a.account_id)
      return { uuid: a.uuid, platform: 'facebook', name: a.name, usage: u ? u.usage : null, usage_at: u ? u.at : null,
        last_read: iso(a.last_read), data_through: day(a.through),
        state: a.deferred_until ? 'deferred' : a.waiting ? 'waiting' : 'ok', deferred_until: iso(a.deferred_until) }
    }),
    ...google.map(a => ({ uuid: a.uuid, platform: 'google', name: a.name, usage: null, usage_at: null,
      last_read: iso(a.last_read), data_through: day(a.through),
      state: a.error_code === 'permission' ? 'permission' : a.error_code === 'rate_limit' ? 'limited' : 'ok', deferred_until: null, limited_24h: a.limited_24h })),
  ]
  return { team, shared, series, accounts, generated_at: at.toISOString() }
}

export const ApiQuotaView = defineView({
  async get(request: Ctx) {
    const ctx = request.auth
    // ADR-0144: CEO, Leader (own Team through ctx.teams) and Kế toán; everyone else is refused here, not in the browser.
    if (!ctx || !VIEWERS.has(ctx.role)) throw permissionDenied('Bạn không có quyền xem hạn mức API.')
    const { allowed_team } = await import('./campaigns.js')
    const team = allowed_team(ctx, request.query.team ?? null)
    const key = `api-quota:v1:${team}`
    const hit = await currentCache().get(key)
    if (hit) return respond(200, JSON.parse(hit), { 'Cache-Control': 'private, no-store' })
    const data = await team_quota(team)
    await currentCache().set(key, JSON.stringify(data), VIEW_SECONDS)
    return respond(200, data, { 'Cache-Control': 'private, no-store' })
  },
})
