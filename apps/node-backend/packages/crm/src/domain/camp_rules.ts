// ADR-0167 (user 18/12/2026): "kế toán, leader, CEO, admin có quyền đặt rule (cách đặt tên cho camp)".
// One list of naming rules per Team. They only check names on the "Tên camp" tab: costs still go by the code a name
// starts with (google_cost / campaigns), and nothing is ever renamed on Facebook or Google.
import { type Ctx, atomic, currentDb, defineView, localDate, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { createAudit, writeLock } from '../../../core/src/extra/crm-facebook-helpers.js'
import { isDict } from '../../../core/src/extra/crm-sales-py.js'
import { allowed_team, identifier } from './campaigns.js'
import { OTHER_TEAM, owner_references, owners } from './google_cost.js'
import { request_memo } from './request_memo.js'
import { TargetConflict } from './sales_target.js'
import { month_bounds } from './team_month.js'
import { can_open_connections } from './webcake_manage.js'

export interface Piece { id: string; kind: 'code' | 'word' | 'product' | 'date' | 'tag'; value: string; required: boolean }
export interface Rule { id: string; name: string; platforms: string[]; pieces: Piece[] }
const KINDS = ['code', 'word', 'product', 'date', 'tag'], PLATFORMS = ['google', 'facebook']
const piece = (id: string, kind: Piece['kind'], required = true, value = ''): Piece => ({ id, kind, value, required })

/** What the Teams write today; used until a Team saves its own list. */
export const DEFAULT_RULES: Rule[] = [
  { id: 'vit', name: 'Camp VIT', platforms: [...PLATFORMS], pieces: [piece('1', 'code'), piece('2', 'word', true, 'VIT'), piece('3', 'product'), piece('4', 'date'), piece('5', 'tag', false)] },
  { id: 'test', name: 'Camp Test', platforms: [...PLATFORMS], pieces: [piece('1', 'code'), piece('2', 'product'), piece('3', 'word', true, 'TEST'), piece('4', 'tag'), piece('5', 'date')] },
]

/** Teams whose rules this login edits although CRM gives it no other write: Kế toán and the admin (sent by ERP). */
const granted = (ctx: any, team: string) => ((ctx?.camp_rule_teams ?? []) as any[]).some(t => t.uuid === team)
const reads = (ctx: any, team: string) => ((ctx?.teams ?? []) as any[]).some(t => t.uuid === team)
export const can_edit_rules = (ctx: any, team: string): boolean =>
  granted(ctx, team) || (['ceo', 'leader'].includes(ctx?.role) && ((ctx?.write_teams ?? []) as any[]).some(t => t.uuid === team))

function scope(ctx: any, value: unknown): string {
  const team = identifier(value)
  if (granted(ctx, team)) return team
  if (!can_open_connections(ctx)) throw permissionDenied('Bạn không có quyền xem quy tắc tên camp.')
  return allowed_team(ctx, team)
}

const exactly = (v: unknown, keys: string[]): v is Record<string, any> => isDict(v) && Object.keys(v).length === keys.length && keys.every(k => k in v)
const text = (v: unknown, max: number) => typeof v === 'string' && Array.from(v.trim()).length > 0 && Array.from(v.trim()).length <= max

export function clean_rules(value: unknown): Rule[] {
  const bad = (message: string) => validationError({ rules: message })
  if (!Array.isArray(value) || value.length > 20) throw bad('Mỗi Team có tối đa 20 rule.')
  const seen = new Set<string>()
  return value.map(r => {
    if (!exactly(r, ['id', 'name', 'platforms', 'pieces']) || !text(r.id, 40) || seen.has(r.id)) throw bad('Rule không hợp lệ.')
    seen.add(r.id)
    if (!text(r.name, 60)) throw bad('Nhập tên rule, tối đa 60 ký tự.')
    if (!Array.isArray(r.platforms) || !r.platforms.length || r.platforms.some((p: unknown) => !PLATFORMS.includes(p as string))) throw bad('Chọn Google, Facebook hoặc cả hai.')
    if (!Array.isArray(r.pieces) || r.pieces.length < 2 || r.pieces.length > 10) throw bad('Rule có từ 2 đến 10 ô.')
    const kinds = new Set<string>(), ids = new Set<string>()
    const pieces = r.pieces.map((p: unknown, i: number): Piece => {
      if (!exactly(p, ['id', 'kind', 'value', 'required']) || !text(p.id, 40) || ids.has(p.id) || !KINDS.includes(p.kind) || typeof p.required !== 'boolean') throw bad('Ô trong rule không hợp lệ.')
      ids.add(p.id)
      if ((i === 0) !== (p.kind === 'code') || (i === 0 && !p.required)) throw bad('Tên camp luôn bắt đầu bằng Mã Ads.')
      if (p.kind !== 'word' && kinds.has(p.kind)) throw bad('Mỗi loại ô chỉ dùng một lần, trừ chữ cố định.')
      kinds.add(p.kind)
      if (p.kind === 'word' && (!text(p.value, 30) || p.value.includes('-'))) throw bad('Nhập chữ cố định, không có dấu gạch ngang.')
      return { id: p.id, kind: p.kind, value: p.kind === 'word' ? p.value.trim().toUpperCase() : '', required: p.required }
    })
    return { id: r.id, name: r.name.trim(), platforms: PLATFORMS.filter(p => r.platforms.includes(p)), pieces }
  })
}

async function stored(team: string, lock = false): Promise<{ rules: Rule[]; version: number }> {
  const row = (await currentDb().query<{ rules: Rule[]; version: number }>(`SELECT rules, version FROM crm_domain_campnamerules WHERE team_uuid = $1${lock ? ' FOR UPDATE' : ''}`, [team])).rows[0]
  return row ?? { rules: DEFAULT_RULES, version: 0 }
}

/** Campaigns that spent money this month, newest name, one row each. Published Facebook days only, as the report. */
async function campaigns(ctx: any, team: string, start: string, end: string) {
  const { rate_config } = await import('./sales_amount.js')
  const db = currentDb()
  const [fb, gg, fbRates, ggRates] = [
    (await db.query<any>(`SELECT d.campaign_id, a.currency, sum(d.spend)::text AS spend, (array_agg(d.name ORDER BY d.date DESC, d.id DESC))[1] AS name
      FROM crm_domain_campaigncoverage cc JOIN crm_domain_campaignreset r ON r.uuid = cc.reset_id AND r.account_id = cc.account_id AND r.status = 'complete'
        JOIN crm_domain_campaignday d ON d.reset_id = cc.reset_id AND d.date = cc.date
        JOIN crm_domain_campaignaccount a ON a.uuid = cc.account_id JOIN crm_domain_campaignconnection c ON c.uuid = a.connection_id
      WHERE c.team_uuid = $1 AND cc.date BETWEEN $2 AND $3 GROUP BY a.uuid, a.currency, d.campaign_id HAVING sum(d.spend) > 0`, [team, start, end])).rows,
    (await db.query<any>(`SELECT d.campaign_id, d.currency, (sum(d.cost_micros) / 1000000.0)::text AS spend, (array_agg(d.name ORDER BY d.date DESC, d.id DESC))[1] AS name
      FROM crm_domain_googleadscampaignday d JOIN crm_domain_googleadsaccount a ON a.uuid = d.account_id JOIN crm_domain_googleadsconnection c ON c.uuid = a.connection_id
      WHERE c.team_uuid = $1 AND NOT a.manager AND d.date BETWEEN $2 AND $3 GROUP BY a.uuid, d.currency, d.campaign_id HAVING sum(d.cost_micros) > 0`, [team, start, end])).rows,
    (await rate_config(team, start.slice(0, 7), 'FB')).rates as Record<string, string>,
    (await rate_config(team, start.slice(0, 7), 'GG')).rates as Record<string, string>,
  ]
  const owner = await owners(ctx, team)
  const out: { platform: string; id: string; name: string; person: string | null; spend: number; currency: string }[] = []
  for (const [platform, rows, rates] of [['facebook', fb, fbRates], ['google', gg, ggRates]] as const) for (const row of rows) {
    const person = await owner(row.name)
    if (person === OTHER_TEAM) continue
    const rate = row.currency === 'VND' ? 1 : Number(rates?.[row.currency] ?? 0) // no rate yet: show the account's own money
    out.push({ platform, id: String(row.campaign_id), name: row.name, person: person?.name ?? null,
      spend: rate ? Math.round(Number(row.spend) * rate) : Math.round(Number(row.spend) * 100) / 100, currency: rate ? 'VND' : row.currency })
  }
  return out.sort((a, b) => b.spend - a.spend || (a.id < b.id ? -1 : 1))
}

async function get(request: Ctx) {
  const ctx = request.auth, team = scope(ctx, request.query.team ?? null)
  const [start, end] = month_bounds(localDate(now()))
  // The admin login edits rules of Teams it does not read: no campaign, person or code goes with them.
  const visible = reads(ctx, team)
  const codes = visible ? [...new Set((await owner_references(ctx, team)).refs.map(e => String(e.code).toUpperCase().split(/\s+/u).filter(Boolean).join(' ')))].sort() : null
  return respond(200, { team, month: start.slice(0, 7), ...await stored(team), can_edit: can_edit_rules(ctx, team), codes,
    campaigns: visible ? await request_memo(() => campaigns(ctx, team, start, end)) : [] }, { 'Cache-Control': 'private, no-store' })
}

async function put(request: Ctx) {
  const data = request.data
  if (!exactly(data, ['team', 'version', 'rules'])) throw validationError('Dữ liệu không hợp lệ.')
  const team = scope(request.auth, data.team)
  if (!can_edit_rules(request.auth, team)) throw permissionDenied('Chỉ Kế toán, Leader của Team, CEO và Admin được đặt quy tắc tên camp.')
  if (!Number.isInteger(data.version) || data.version < 0) throw validationError('Phiên bản không hợp lệ.')
  const rules = clean_rules(data.rules), actor = request.auth.employee_uuid
  return atomic(async () => {
    await writeLock()
    const before = await stored(team, true)
    if (before.version !== data.version) throw TargetConflict('Quy tắc đã được người khác sửa. Tải lại trước khi lưu.')
    await currentDb().query(`INSERT INTO crm_domain_campnamerules (team_uuid, rules, version, updated_by, updated_at) VALUES ($1, $2::jsonb, 1, $3, $4)
      ON CONFLICT (team_uuid) DO UPDATE SET rules = EXCLUDED.rules, version = crm_domain_campnamerules.version + 1, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
    [team, JSON.stringify(rules), actor, now()])
    await createAudit({ actor_uuid: actor, action: 'camp_rules.update', kind: 'camp_rules', object_uuid: team, before: { rules: before.rules }, after: { rules } })
    return respond(200, { team, version: before.version + 1, rules })
  })
}

/** GET/PUT /api/v1/crm/campaigns/name-rules/ */
export const CampRulesView = defineView({ get, put })
