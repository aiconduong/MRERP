// crm_domain/report_tabs.py — ADR-0122 (user 02/12/2026, mockup "tab-nhan-su-them-tay"): report tabs a Leader/CEO adds
// by hand.
//
// The report already has a tab per ERP Ads person. A Team whose Ads staff are not set up in ERP (Malaysia: no Ads job
// title) had no tab at all. A Leader/CEO now adds a tab for an Ads code found on the Team's orders (DAT, ML6…) or for
// an ERP person of the Team of any job title. Tabs are shared by the whole Team; only CEO and the Team's Leader add or
// remove them.
//
// ADR-0128 (user 03/12/2026): a person is recognised only by the Ads code on their ERP profile, so tabs are ERP people
// only. Code tabs already saved stay in the table but are no longer shown or added.
import { randomUUID } from 'node:crypto'
import { type Ctx, ApiError, atomic, currentDb, defineView, notFound, now, permissionDenied, respond, validationError } from '@mrerp/core'
import { createAudit, pyStr } from '../../../core/src/extra/crm-facebook-helpers.js'
import { pySplit } from '../../../core/src/extra/crm-sales-py.js'
import { uuids } from '../../../core/src/extra/crm-reports-py.js'

export const KINDS = new Set(['employee'])

const pyStrOf = (v: unknown): string => (v === null || v === undefined ? 'None' : String(v))
const dictGet = (d: Record<string, any>, k: string, fallback: any) => (k in d ? d[k] : fallback)

export function team_people(ctx: Record<string, any>, team: unknown): Record<string, any> {
  const out: Record<string, any> = {}
  for (const e of dictGet(ctx, 'performance_employees', dictGet(ctx, 'employees', [])) ?? []) {
    if (pyStrOf(e.team_uuid) === pyStrOf(team)) out[pyStrOf(e.uuid)] = e
  }
  return out
}

interface TabRow { uuid: string; team_uuid: string; kind: string; value: string; created_by: string; created_at: string }

/** Context entries of the manual tabs of these Teams (read once per context request). */
export async function tabs_of(ctx: Record<string, any>, teams: Iterable<unknown>): Promise<Record<string, any>[]> {
  const out: Record<string, any>[] = []
  const rows = (await currentDb().query<TabRow>(
    `SELECT * FROM crm_domain_reporttab WHERE team_uuid = ANY($1::uuid[]) AND kind = 'employee' ORDER BY created_at, uuid`, [uuids(teams)])).rows
  for (const tab of rows) {
    const team = String(tab.team_uuid)
    const person = team_people(ctx, team)[tab.value]
    if (!person) continue // the person left the Team: the tab disappears, the row stays
    const words = pySplit(person.name || '')
    if (!words.length) throw new Error('IndexError: list index out of range')
    out.push({
      tab_uuid: String(tab.uuid), kind: tab.kind, value: tab.value, team_uuid: team,
      uuid: tab.value, manual: true,
      tab_label: words[words.length - 1] || dictGet(person, 'code', ''),
      name: dictGet(person, 'name', ''), code: dictGet(person, 'code', ''),
    })
  }
  return out
}

/** Report persons a manual tab of the Team may open (product report, Ads row filter). */
export async function allowed_targets(ctx: Record<string, any>, team: unknown): Promise<Set<string>> {
  return new Set((await tabs_of(ctx, [team])).map(t => t.uuid))
}

/** What the "+ Thêm tab" picker offers: the Team's ERP people (ADR-0128: no more Ads codes). */
export async function candidates(ctx: Record<string, any>, team: unknown): Promise<{ codes: never[]; people: Record<string, any>[] }> {
  const people = team_people(ctx, team)
  const taken = new Set((await currentDb().query<{ value: string }>(
    `SELECT value FROM crm_domain_reporttab WHERE team_uuid = ANY($1::uuid[]) AND kind = 'employee'`, [uuids([team])])).rows.map(r => r.value))
  const key = ([uid, e]: [string, any]): [string, string] => [e.code || '', uid]
  const sorted = Object.entries(people).sort((a, b) => {
    const [x1, x2] = key(a), [y1, y2] = key(b)
    return x1 < y1 ? -1 : x1 > y1 ? 1 : x2 < y2 ? -1 : x2 > y2 ? 1 : 0
  })
  const staff = sorted.map(([uid, e]) => ({
    uuid: uid, name: dictGet(e, 'name', ''), code: dictGet(e, 'code', ''), job_title: dictGet(e, 'job_title', ''),
    rank: dictGet(e, 'rank', ''), has_tab: taken.has(uid),
  }))
  return { codes: [], people: staff }
}

/** Anyone who reads the Team sees its tabs; only CEO or the Team's Leader adds or removes one. */
export async function tab_scope(request: { auth?: any }, team_value: unknown, write = false): Promise<string> {
  const { allowed_team } = await import('./campaigns.js')
  const { _manager } = await import('./campaign_source.js')
  const team = await allowed_team(request.auth, team_value)
  if (write && !(await _manager(request.auth, team))) throw permissionDenied('Chỉ CEO hoặc Leader của Team được thêm hoặc bỏ tab.')
  return String(team)
}

export async function payload(request: { auth?: any }, team: string, write = false): Promise<Record<string, any>> {
  return {
    tabs: (await tabs_of(request.auth, [team])).map(t => Object.fromEntries(['tab_uuid', 'kind', 'value', 'uuid', 'tab_label', 'name', 'code'].map(k => [k, t[k]]))),
    candidates: write ? await candidates(request.auth, team) : null,
  }
}

export async function can_write(request: { auth?: any }, team: string): Promise<boolean> {
  try {
    await tab_scope(request, team, true)
    return true
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) return false
    throw e
  }
}

const isDict = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v)

export const ReportTabsView = defineView({
  async get(request: Ctx) {
    const team = await tab_scope(request, request.query.team ?? null)
    const write = await can_write(request, team)
    return respond(200, { ...(await payload(request, team, write)), can_edit: write }, { 'Cache-Control': 'private, no-store' })
  },

  async post(request: Ctx) {
    const data: Record<string, any> = isDict(request.data) ? request.data : {}
    const keys = Object.keys(data)
    if (keys.length !== 3 || !['team', 'kind', 'value'].every(k => k in data) || !KINDS.has(data.kind)) {
      throw validationError('Dữ liệu không hợp lệ.')
    }
    const team = await tab_scope(request, data.team, true)
    const value = pyStr(data.value)
    if (!(value in team_people(request.auth, team))) throw validationError('Nhân sự không thuộc Team này.')
    let tab: TabRow
    try {
      tab = await atomic(async () => {
        const row = (await currentDb().query<TabRow>(
          `INSERT INTO crm_domain_reporttab (uuid, team_uuid, kind, value, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
          [randomUUID(), team, data.kind, value, request.auth.employee_uuid, now()])).rows[0]
        await createAudit({ actor_uuid: request.auth.employee_uuid, action: 'report_tab_added', kind: 'report', object_uuid: row.uuid,
          before: {}, after: { team, kind: row.kind, value } })
        return row
      })
    } catch (e) {
      if ((e as any)?.code === '23505') throw validationError('Tab này đã có.')
      throw e
    }
    return respond(201, { ...(await payload(request, team, true)), can_edit: true, added: String(tab.uuid) })
  },
})

export const ReportTabView = defineView({
  async delete(request: Ctx) {
    const tab = (await currentDb().query<TabRow>('SELECT * FROM crm_domain_reporttab WHERE uuid = $1 ORDER BY uuid LIMIT 1', [request.params.uuid])).rows[0]
    if (!tab) throw notFound('Không tìm thấy tab.')
    const team = await tab_scope(request, String(tab.team_uuid), true)
    await atomic(async () => {
      await createAudit({ actor_uuid: request.auth.employee_uuid, action: 'report_tab_removed', kind: 'report', object_uuid: tab.uuid,
        before: { team, kind: tab.kind, value: tab.value }, after: {} })
      await currentDb().query('DELETE FROM crm_domain_reporttab WHERE uuid = $1', [tab.uuid])
    })
    return { ...(await payload(request, team, true)), can_edit: true }
  },
})

/** ADR-0122: changes when a tab is added or removed (cache keys of the reports that show tab rows). */
export async function fingerprint(): Promise<[string, string, string][]> {
  return (await currentDb().query<{ team_uuid: string; kind: string; value: string }>(
    `SELECT team_uuid, kind, value FROM crm_domain_reporttab WHERE kind = 'employee' ORDER BY team_uuid, kind, value`)).rows
    .map(r => [String(r.team_uuid), r.kind, r.value])
}
