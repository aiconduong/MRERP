// ADR 20261225 (Check-in và phân quyền báo cáo): the Leader ticks who must send what, and chooses the headings of the
// day / week / month report. Only for the people who answer to the reader; the CEO does it for the Leaders.
import { type Ctx, type ViewDef, apiError, atomic, currentDb, defineView, now } from '@mrerp/core'
import { get_actor_employee } from '../people_domain/access.js'
import { Calendar, DUTIES, type Duty, type Member, led_by, scope_of } from './duty.js'
import { KINDS, type ReportKind, bad, today } from './periods.js'
import { role_kinds_of } from './role.js'

export type Part = { title: string; text: string }
const MAX_SECTIONS = 8, MAX_TITLE = 100
const db = () => currentDb()

const rules = async (scopes: string[], kind?: ReportKind) => (await db().query<{ scope: string; kind: ReportKind; sections: string[] }>(
  'SELECT scope, kind, sections FROM report_domain_rule WHERE scope = ANY($1::varchar[]) AND ($2::varchar IS NULL OR kind = $2) ORDER BY scope', [scopes, kind ?? null])).rows
/** The headings this person's Leader asks for; empty when they write freely. */
export const sections_of = async (m: Pick<Member, 'to' | 'team_id'>, kind: ReportKind): Promise<string[]> => (await rules([scope_of(m)], kind))[0]?.sections ?? []

async function leader_of(ctx: Ctx) {
  const me = (await get_actor_employee(ctx.user)).uuid, led = await led_by(me)
  if (!led.length) throw apiError(403, 'Chỉ Leader và CEO đặt được phần này', 'permission_denied')
  return { me, led, scopes: [...new Set(led.map(scope_of))] }
}
async function out({ led, scopes }: { led: Member[]; scopes: string[] }) {
  const cal = await Calendar.load(led.map(m => m.uuid), today(), today()), role = await role_kinds_of(led.map(m => m.uuid)), set = await rules(scopes)
  return {
    rows: led.map(m => {
      const kinds = role.get(m.uuid) ?? []
      return { person: { id: m.uuid, full_name: m.name, username: m.code, position: m.job_title }, role: kinds.length ? kinds.map(k => k === 'ads' ? 'Ads' : 'Test').join(' + ') : null,
        on: Object.fromEntries(DUTIES.map(d => [d, d === 'role' && !kinds.length ? false : cal.duty(m, d) === 'on'])) }
    }),
    sections: Object.fromEntries(KINDS.map(k => [k, set.find(r => r.kind === k && r.sections.length)?.sections ?? []])),
  }
}
async function save_duty(ctx: Ctx) {
  const who = await leader_of(ctx), { ids, duty, on } = (ctx.data ?? {}) as { ids?: unknown; duty?: Duty; on?: unknown }
  if (!DUTIES.includes(duty!) || typeof on !== 'boolean' || !Array.isArray(ids) || !ids.length || ids.length > 500) throw bad('Lựa chọn không hợp lệ')
  if (ids.some(id => !who.led.some(m => m.uuid === id))) throw apiError(403, 'Bạn chỉ đặt được cho người của mình', 'permission_denied')
  const role = duty === 'role' ? await role_kinds_of(ids as string[]) : null
  if (role && ids.some(id => !role.get(id as string)?.length)) throw bad('Vị trí này không viết Báo cáo Ads / Test')
  await atomic(async () => {
    // Ticked again without a change keeps the day it counts from.
    for (const id of ids) await db().query(`INSERT INTO report_domain_duty (employee_id, duty, is_on, since, updated_by_id, updated_at) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (employee_id, duty) DO UPDATE SET is_on = excluded.is_on, since = excluded.since, updated_by_id = excluded.updated_by_id, updated_at = excluded.updated_at WHERE report_domain_duty.is_on <> excluded.is_on`, [id, duty, on, today(), who.me, now()])
    if (KINDS.includes(duty as ReportKind)) for (const scope of new Set(who.led.filter(m => ids.includes(m.uuid)).map(scope_of))) await db().query(
      'INSERT INTO report_domain_rule (scope, kind, chosen) VALUES ($1,$2,true) ON CONFLICT (scope, kind) DO UPDATE SET chosen = true', [scope, duty])
  })
  return out(who)
}
async function save_sections(ctx: Ctx) {
  const who = await leader_of(ctx), { kind, sections } = (ctx.data ?? {}) as { kind?: ReportKind; sections?: unknown }
  if (!KINDS.includes(kind!) || !Array.isArray(sections) || sections.length > MAX_SECTIONS) throw bad(`Tối đa ${MAX_SECTIONS} đầu mục`)
  const titles = sections.map(v => { const t = typeof v === 'string' ? v.trim() : ''; if (!t || t.length > MAX_TITLE || t.includes('\0')) throw bad('Đầu mục không hợp lệ'); return t })
  if (new Set(titles.map(t => t.toLowerCase())).size !== titles.length) throw bad('Đầu mục bị trùng')
  await atomic(async () => { for (const scope of who.scopes) await db().query('INSERT INTO report_domain_rule (scope, kind, sections) VALUES ($1,$2,$3::jsonb) ON CONFLICT (scope, kind) DO UPDATE SET sections = excluded.sections', [scope, kind, JSON.stringify(titles)]) })
  return out(who)
}

export const setting_views: [string, ViewDef][] = [
  ['settings/', defineView({ get: async ctx => out(await leader_of(ctx)) })],
  ['settings/duty/', defineView({ put: save_duty })],
  ['settings/sections/', defineView({ put: save_sections })],
]
