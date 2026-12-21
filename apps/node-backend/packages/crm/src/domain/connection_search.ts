// crm_domain/connection_search.py — ADR-0116 (user 28/11/2026): one search box on Cấu hình kết nối, for the Team on
// screen only ("Chỉ Team đang mở").
//
// Finds ad accounts (Facebook: name, act_ ID; Google: name, customer ID), pages (Webcake and LadiPage: name, host,
// path, page ID) and people (ERP code, name, Ads code). Reads CRM's own tables with the same visibility as the screens
// it points to: an Ads account sees only what its own screens show. Never calls Meta or Google, never returns a token.
import { ApiError, type Ctx, currentDb, defineView, respond, validationError } from '@mrerp/core'

export const LIMIT = 30

/** Lowercase Vietnamese without accents (đ -> d): "Hữu" matches "huu". */
export function fold(value: unknown): string {
  const text = String(value || '').normalize('NFD').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  return text.replace(/\p{Mn}/gu, '').toLowerCase()
}

/** Same, without act_, spaces, dashes, dots, underscores: "123-456-7890" and "act_2602…" match their digits. */
export function squash(value: unknown): string {
  let text = fold(value)
  if (text.startsWith('act_')) text = text.slice(4)
  return Array.from(text).filter(c => !' -_./'.includes(c)).join('')
}

export function matches(query: unknown, ...keys: unknown[]): boolean {
  const q = fold(query).trim(), s = squash(query)
  return keys.some(k => Boolean(k) && (fold(k).includes(q) || (Array.from(s).length >= 3 && squash(k).includes(s))))
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const isValidation = (e: unknown) => e instanceof ApiError && e.status === 400 && e.code !== 'parse_error'

export async function search(ctx: Record<string, any>, team: string, query: string): Promise<Record<string, any>[]> {
  const { accounts_in_scope } = await import('./campaigns.js')
  const { page_rows, read_rows, runtime } = await import('./webcake_manage.js')
  const db = currentDb()
  const out: Record<string, any>[] = []
  // Ad accounts: the CPQC tab, Facebook then Google.
  const scoped = [...(await accounts_in_scope(ctx, team) as Iterable<any>)].map(a => String(a.uuid))
  const facebook = scoped.length ? (await db.query('SELECT * FROM crm_domain_campaignaccount WHERE uuid = ANY($1::uuid[]) ORDER BY name', [scoped])).rows : []
  for (const a of facebook as any[]) {
    if (matches(query, a.name, a.account_id)) {
      out.push({ group: 'account', tab: 'cpqc', source: 'facebook', key: a.account_id, title: a.name,
        detail: `${a.account_id} · ${a.currency} · ${a.timezone}` })
    }
  }
  const connection = (await db.query('SELECT uuid FROM crm_domain_googleadsconnection WHERE team_uuid = $1 ORDER BY uuid LIMIT 1', [team])).rows[0]
  if (connection) {
    for (const a of (await db.query('SELECT * FROM crm_domain_googleadsaccount WHERE connection_id = $1 ORDER BY name', [connection.uuid])).rows as any[]) {
      if (matches(query, a.name, a.customer_id)) {
        out.push({ group: 'account', tab: 'cpqc', source: 'google', key: a.customer_id, title: a.name, detail: `${a.customer_id} · ${a.currency}` })
      }
    }
  }
  // Pages: the Doanh số tab (Webcake or LadiPage tile), as page_rows shows them to this viewer.
  let pages: any[]
  try {
    const [c] = await runtime()
    pages = (await page_rows(ctx, c) as any[]).filter(p => p['team_uuid'] === String(team))
  } catch (e) {
    if (!isValidation(e)) throw e
    pages = [] // Webcake not set up on this server: nothing to find there
  }
  const people: Record<string, any> = Object.fromEntries(read_rows(ctx).filter(e => String(e['team_uuid']) === String(team)).map(e => [e['uuid'], e]))
  for (const p of pages) {
    const names = [...(p['order_people'] || []).map((r: any) => r['name']), p['employee_name'] || '']
    if (matches(query, p['name'], p['location'], p['page_id'], ...names)) {
      out.push({ group: 'page', tab: 'sales', source: p['source'], key: p['location'] || p['name'], title: p['name'],
        detail: [p['location'], names.filter(Boolean).join(', ')].filter(Boolean).join(' · ') })
    }
  }
  // People of the Team: code, name, Ads code; they lead to the pages they have orders on.
  const codes = new Map<string, string[]>()
  for (const r of (await db.query('SELECT code, employee_uuid FROM crm_domain_adscodealias WHERE team_uuid = $1', [team])).rows as any[]) {
    const k = String(r.employee_uuid)
    if (!codes.has(k)) codes.set(k, [])
    codes.get(k)!.push(r.code)
  }
  const ordered = Object.entries(people).sort(([, a], [, b]) => byText(a['code'] || '', b['code'] || ''))
  for (const [uuid, person] of ordered) {
    const ads = codes.get(uuid) ?? []
    if (!matches(query, person['code'], person['name'], ...ads)) continue
    const theirs = pages.filter(p => (p['order_people'] || []).some((r: any) => r['uuid'] === uuid) || p['employee_uuid'] === uuid)
    out.push({ group: 'person', tab: 'sales', source: theirs.length ? theirs[0]['source'] : 'webcake',
      key: theirs.length ? (theirs[0]['location'] || theirs[0]['name']) : '', title: `${person['code'] ?? ''} · ${person['name'] ?? ''}`,
      detail: (ads.length ? `Mã Ads ${ads.join(', ')} · ` : '') + (theirs.length ? `${theirs.length} page: ${theirs.slice(0, 3).map(p => p['name']).join(', ')}` : 'chưa có page') })
  }
  const order: Record<string, number> = { account: 0, page: 1, person: 2 }
  out.sort((a, b) => order[a['group']] - order[b['group']])
  return out.slice(0, LIMIT)
}

export const ConnectionSearchView = defineView({
  async get(request: Ctx) {
    const { allowed_team } = await import('./campaigns.js')
    const { require_connections } = await import('./webcake_manage.js')
    await require_connections(request.auth)
    const team: string = await allowed_team(request.auth, request.query['team'] ?? null)
    const query = String(request.query['q'] || '').trim()
    if (Array.from(query).length < 2) return { results: [] }
    if (Array.from(query).length > 100) throw validationError('Từ khóa quá dài.')
    return respond(200, { results: await search(request.auth, team, query) }, { 'Cache-Control': 'private, no-store' })
  },
})
