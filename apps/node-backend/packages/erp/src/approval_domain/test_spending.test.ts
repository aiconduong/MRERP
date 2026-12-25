// ADR-0211: Tổng chi of a month, Chi trong tuần with its Excel file, and the Monday notice.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localDate } from '@mrerp/core'
import ExcelJS from 'exceljs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import * as services from './services.js'
import { weekly_report_now } from './tasks.js'
import { register } from './urls.js'
import { iso_week, last_week, week_days } from './views.js'

const BASE = '/api/v1/approvals/requests/'
const K = 1000
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
const day = (offset = 0) => localDate(new Date(Date.now() + offset * 86_400_000))
let bills = 0
function multipart(fields: Record<string, unknown>, file = false) {
  const b = 'BoUnDaRySpending', parts = Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  if (file) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="files"; filename="bill.png"\r\nContent-Type: image/png\r\n\r\n`), PNG, Buffer.from(`${++bills}\r\n`))
  return [Buffer.concat([...parts, Buffer.from(`--${b}--\r\n`)]), { 'content-type': `multipart/form-data; boundary=${b}` }] as const
}

describe('Tổng chi và Chi trong tuần (ADR-0211)', () => {
  let t: TestApp, media: string, alpha: string, fund: string, paid: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  const as_ = (who: string) => t.client.login(uid[who])
  const create = async (who: string, fields: Record<string, unknown>) => {
    await as_(who)
    const r = await t.client.post(BASE, ...multipart({ due_date: day(2), content: 'Mua giấy', ...(String(fields.kind).startsWith('buy_') ? { recipient: emp[who], beneficiary: 'company', has_vat: false } : {}), ...fields }))
    expect(r.status, r.text).toBe(201)
    return r.json
  }
  const decide = async (who: string, uuid: string, decision: string, extra: Record<string, unknown> = {}) => {
    await as_(who)
    return t.client.post(`${BASE}${uuid}/decide/`, { decision, note: decision === 'approve' ? '' : 'Lý do', ...extra })
  }
  const pay = async (who: string, uuid: string, paid_amount: number) => {
    await as_(who)
    return t.client.post(`${BASE}${uuid}/decide/`, ...multipart({ decision: 'approve', paid_amount, ...(paid_amount === 300 * K ? {} : { mismatch_reason: 'Giá mới' }) }, true))
  }
  const report = async (who: string, path: string) => { await as_(who); return t.client.get(`/api/v1/approvals/report/${path}`) }
  /** A copy of one really paid request, with other values. `at` is a time in Vietnam. */
  let number = 100
  const spent = async (at: string, fields: Record<string, unknown> = {}) => {
    await t.db.query(
      `INSERT INTO approval_domain_officialrequest SELECT (jsonb_populate_record(r, $2::jsonb)).* FROM approval_domain_officialrequest r WHERE r.uuid = $1`,
      [paid, JSON.stringify({ uuid: randomUUID(), number: ++number, closed_at: `${at}+07:00`, ...fields })])
    return `YC-${String(number).padStart(4, '0')}`
  }
  const notices = async () => (await t.db.query(
    `SELECT e.employee_code AS who, n.title, n.body, n.target_uuid, n.deduplication_key AS key FROM dashboard_domain_notification n
       JOIN people_domain_employee e ON e.uuid = n.recipient_id WHERE n.deduplication_key LIKE 'approval-weekly:%' ORDER BY e.employee_code`)).rows as any[]
  /** Everything the three addresses answer to someone. */
  const statuses = async (who: string) => { const out = []; for (const p of ['totals/', 'week/', 'week.xlsx']) out.push((await report(who, p)).status); return out }

  beforeEach(async () => {
    media = mkdtempSync(join(tmpdir(), 'req-spending-'))
    t = await erpTestApp([register], { config: { extra: { MRERP_MEDIA_ROOT: media } } })
    services._deps.notify = async o => {
      const { currentDb } = await import('@mrerp/core')
      return (await currentDb().query(
        `INSERT INTO dashboard_domain_notification (uuid, kind, title, body, target_type, target_uuid, deduplication_key, read_at, created_at, recipient_id)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, NULL, now(), $7) ON CONFLICT (deduplication_key) DO NOTHING RETURNING uuid`,
        [o.kind, o.title, o.body, o.target_type, o.target_uuid ?? null, o.deduplication_key ?? null, o.recipient.uuid])).rows[0] ?? null
    }
    alpha = await makeTeam(t.db, { code: 'ALPHA', name: 'Alpha' })
    const bo = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    for (const [who, code, team, group, rank] of [['ceo', 'CEO01', null, 'People CEO', 'ceo'], ['boss', 'SEP01', bo, 'People Staff'], ['hr', 'HCNS01', bo, 'People Staff'],
      ['keeper', 'GQ01', bo, 'People Staff'], ['keeper2', 'GQ02', bo, 'People Staff'], ['acc', 'KT01', bo, 'People Staff'], ['acc2', 'KT02', alpha, 'People Staff'], ['leader', 'LD01', alpha, 'People Leader'], ['staff', 'NV01', alpha, 'People Staff'],
      ['admin', 'AD01', null, 'People CEO']] as const) {
      uid[who] = await makeUser(t.db, { username: `${who}.demo`, groups: [group], superuser: who === 'admin' })
      emp[who] = await makeEmployee(t.db, { code, userId: uid[who], teamId: team, rank })
    }
    await makeLeader(t.db, alpha, emp.leader)
    await t.db.query("UPDATE people_domain_employee SET job_title = 'Kế toán' WHERE uuid = ANY($1::uuid[])", [[emp.acc, emp.acc2]])
    for (const [who, position] of [['boss', 'director'], ['hr', 'hr_buyer']]) {
      await t.db.query('INSERT INTO approval_domain_approvalposition (created_at, updated_at, uuid, position, employee_id) VALUES (now(), now(), gen_random_uuid(), $1, $2)', [position, emp[who]])
    }
    const mk = async (name: string, keeper: string, amount: number, role: string) => (await t.db.query(
      `INSERT INTO rewards_domain_fund (uuid, created_at, updated_at, name, amount, note, photo, keeper_id, status, role, scope)
       VALUES (gen_random_uuid(), now(), now(), $1, $2, '', 'gift', $3, 'active', $4, 'requests') RETURNING uuid`, [name, amount, emp[keeper], role])).rows[0].uuid as string
    fund = await mk('Quỹ nguyên liệu', 'keeper', 100_000 * K, 'material')
    await mk('Quỹ gốc', 'boss', 0, 'root')
    // Paid through the real steps, then moved to a month of its own.
    const r = await create('staff', { kind: 'buy_material', amount: 300 * K, content: 'Domain' })
    await decide('leader', r.uuid, 'approve')
    expect((await pay('keeper', r.uuid, 300 * K)).json.status).toBe('approved')
    paid = r.uuid
    expect((await t.db.query('SELECT closed_at FROM approval_domain_officialrequest WHERE uuid = $1', [paid])).rows[0].closed_at).not.toBeNull()
    await t.db.query("UPDATE approval_domain_officialrequest SET closed_at = '2030-05-15T12:00:00+07:00' WHERE uuid = $1", [paid])
  })
  afterEach(() => { services._deps.notify = null; rmSync(media, { recursive: true, force: true }) })

  it('knows the ISO weeks', () => {
    expect(['2026-12-25', '2026-12-28', '2027-01-03', '2027-01-04', '2030-12-30', '2032-12-31'].map(iso_week)).toEqual(['2026-W52', '2026-W53', '2026-W53', '2027-W01', '2031-W01', '2032-W53'])
    expect(week_days('2026-W52')).toEqual({ from: '2026-12-21', to: '2026-12-27' })
    expect(week_days('2026-W53')).toEqual({ from: '2026-12-28', to: '2027-01-03' })
    expect(week_days('2031-W01')).toEqual({ from: '2030-12-30', to: '2031-01-05' })
    for (const no of ['2027-W53', '2026-W00', '2026-W54', '2026-W1', '2026-52', '']) expect(week_days(no), no).toBeNull()
    expect(last_week('2027-01-04')).toBe('2026-W53')
  })

  it('is for Sếp duyệt, the CEO and Kế toán BackOffice only', async () => {
    for (const who of ['boss', 'ceo', 'acc']) expect(await statuses(who), who).toEqual([200, 200, 200])
    // acc2 is a Kế toán outside BackOffice; admin is a superuser without one of the three roles.
    for (const who of ['staff', 'leader', 'hr', 'keeper', 'acc2', 'admin']) expect(await statuses(who), who).toEqual([403, 403, 403])
    for (const [who, can] of [['boss', true], ['ceo', true], ['acc', true], ['staff', false], ['hr', false]] as const) {
      await as_(who); expect((await t.client.get('/api/v1/approvals/form-options/')).json.can_view_report, who).toBe(can)
    }
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [emp.ceo])
    expect(await statuses('ceo')).toEqual([403, 403, 403])
    await as_('acc')
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [uid.acc])
    for (const p of ['totals/', 'week/', 'week.xlsx']) expect((await t.client.get(`/api/v1/approvals/report/${p}`)).status, p).toBe(403)
    t.client.logout()
    for (const p of ['totals/', 'week/', 'week.xlsx']) expect([401, 403], p).toContain((await t.client.get(`/api/v1/approvals/report/${p}`)).status)
  })

  it('adds up a month by the local day it was paid, in three ways that agree', async () => {
    await spent('2031-02-28T23:59:59') // February
    await spent('2031-04-01T00:00:00') // April
    await spent('2031-03-01T00:00:00', { paid_amount: null, amount: 100 * K, beneficiary_company: true, beneficiary_team_id: null }) // no paid amount: the approved one
    await spent('2031-03-31T23:59:59', { paid_amount: 350 * K, amount: 300 * K, beneficiary_company: false, beneficiary_team_id: alpha })
    await spent('2031-03-10T10:00:00', { kind: 'buy_device', requester_id: emp.leader, already_paid: true, paid_amount: 4000 * K, amount: 4000 * K, beneficiary_company: false, beneficiary_team_id: null })
    await spent('2031-03-10T10:00:00', { kind: 'advance' })
    await spent('2031-03-10T10:00:00', { kind: 'payment', level: 'low' })
    for (const status of ['in_review', 'cancelled', 'refused']) await spent('2031-03-10T10:00:00', { status })

    const r = (await report('boss', 'totals/?month=2031-03')).json
    expect(r).toMatchObject({ month: '2031-03', count: 3, total: 4450 * K })
    const g = (key: string, label: string, count: number, total: number, prepaid: number, mismatched: number) => ({ key, label, count, total: total * K, prepaid, mismatched })
    const names = Object.fromEntries((await t.db.query('SELECT uuid, display_name FROM people_domain_employee')).rows.map((e: any) => [e.uuid, e.display_name]))
    expect(r.by_requester).toEqual([g(emp.leader, names[emp.leader], 1, 4000, 1, 0), g(emp.staff, names[emp.staff], 2, 450, 0, 1)])
    expect(r.by_kind).toEqual([g('buy_device', 'Thiết bị', 1, 4000, 1, 0), g('buy_material', 'Nguyên liệu', 2, 450, 0, 1)])
    expect(r.by_beneficiary).toEqual([g('none', 'Chưa ghi', 1, 4000, 1, 0), g(alpha, 'Alpha', 1, 350, 0, 1), g('company', 'Toàn công ty', 1, 100, 0, 0)])
    for (const [month, count] of [['2031-02', 1], ['2031-04', 1], ['2031-05', 0]] as const) expect((await report('boss', `totals/?month=${month}`)).json.count, month).toBe(count)
    for (const bad of ['2031-13', '2031-3', 'x']) expect((await report('boss', `totals/?month=${bad}`)).status, bad).toBe(400)
    expect((await report('boss', 'totals/')).json.month).toBe(day().slice(0, 7))
  })

  it('lists a week from Monday to Sunday, last week first', async () => {
    await spent('2031-03-09T23:59:59'); await spent('2031-03-17T00:00:00')
    const sunday = await spent('2031-03-16T23:59:59', { kind: 'buy_device', fund_id: null, has_vat: null, requester_team_id: null })
    const monday = await spent('2031-03-10T00:00:00', { paid_amount: 350 * K })
    await spent('2031-03-12T10:00:00', { kind: 'advance' })
    const r = (await report('acc', 'week/?week=2031-W11')).json
    expect(r).toMatchObject({ week: '2031-W11', from: '2031-03-10', to: '2031-03-16', total: 650 * K })
    expect(r.results).toEqual([
      { uuid: expect.any(String), date: '2031-03-10', code: monday, kind_label: 'Nguyên liệu', requester: expect.any(String), team: 'Alpha', fund: 'Quỹ nguyên liệu', has_vat: false, amount: 350 * K },
      { uuid: expect.any(String), date: '2031-03-16', code: sunday, kind_label: 'Thiết bị', requester: expect.any(String), team: null, fund: null, has_vat: null, amount: 300 * K }])
    expect((await report('acc', 'week/')).json.week).toBe(last_week(day()))
    for (const p of ['week/', 'week.xlsx']) expect((await report('acc', `${p}?week=2031-W53`)).status, p).toBe(400)
  })

  it('writes the same list to Excel: numbers as numbers, names never as formulas', async () => {
    const name = '=HYPERLINK("http://x.test","a")'
    await t.db.query('UPDATE people_domain_employee SET display_name = $2 WHERE uuid = $1', [emp.staff, name])
    await t.db.query("UPDATE people_domain_team SET name = '+1' WHERE uuid = $1", [alpha])
    await t.db.query("UPDATE rewards_domain_fund SET name = '@SUM(1)' WHERE uuid = $1", [fund])
    const code = await spent('2031-03-12T10:00:00', { has_vat: true }), late = await spent('2031-03-13T00:30:00', { requester_id: emp.leader })
    await t.db.query("UPDATE people_domain_employee SET display_name = '-2+3' WHERE uuid = $1", [emp.leader])
    await as_('ceo')
    // TestClient decodes bodies as text; keep the bytes of the file it receives.
    const inject = t.app.fastify.inject.bind(t.app.fastify)
    let bytes: Uint8Array = new Uint8Array()
    t.app.fastify.inject = (async (o: any) => { const r = await inject(o); bytes = r.rawPayload; return r }) as any
    const r = await t.client.get('/api/v1/approvals/report/week.xlsx?week=2031-W11')
    expect(r.status).toBe(200)
    expect(r.headers['content-type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(r.headers['content-disposition']).toBe('attachment; filename="chi-tuan-2031-W11.xlsx"')
    expect(r.headers['cache-control']).toBe('private, no-store')
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(bytes as any)
    const sheet = book.worksheets[0], row = (n: number) => (sheet.getRow(n).values as unknown[]).slice(1)
    expect(row(1)).toEqual(['Ngày', 'Mã', 'Loại', 'Người tạo', 'Team', 'Quỹ', 'VAT', 'Đã chi'])
    expect(row(2)).toEqual([new Date('2031-03-12T00:00:00Z'), code, 'Nguyên liệu', name, '+1', '@SUM(1)', 'Có', 300 * K])
    expect(row(3)).toEqual([new Date('2031-03-13T00:00:00Z'), late, 'Nguyên liệu', '-2+3', '+1', '@SUM(1)', 'Không', 300 * K])
    expect(sheet.getRow(4).getCell(1).value).toBe('Tổng'); expect(sheet.getRow(4).getCell(8).value).toBe(600 * K)
    expect(sheet.rowCount).toBe(4)
    sheet.eachRow(x => x.eachCell(c => expect(c.type, c.address).not.toBe(ExcelJS.ValueType.Formula)))
    for (const c of ['D2', 'E2', 'F2', 'D3']) { expect(sheet.getCell(c).type).toBe(ExcelJS.ValueType.String); expect(sheet.getCell(c).numFmt).toBe('@') }
  })

  it('tells the CEO and Kế toán BackOffice once, from Monday 08:00', async () => {
    const work = (at: string) => t.run(() => weekly_report_now(new Date(`${at}+07:00`)))
    await spent('2031-03-16T23:00:00')
    expect(await work('2031-03-16T23:30:00')).toBe(0) // still that week
    expect(await work('2031-03-17T07:59:00')).toBe(0)
    expect(await notices()).toEqual([])
    await work('2031-03-17T08:00:00'); await work('2031-03-17T08:05:00'); await work('2031-03-19T10:00:00')
    const notice = { title: 'Danh sách chi tuần 10/03–16/03', body: '1 khoản · 300.000 ₫', target_uuid: null }
    expect(await notices()).toEqual([['CEO01', emp.ceo], ['KT01', emp.acc]].map(([who, id]) => ({ who, ...notice, key: `approval-weekly:2031-11:${id}` })))
    // Nothing was spent in the week after: nothing told.
    expect(await work('2031-03-24T09:00:00')).toBe(0)
    expect(await notices()).toHaveLength(2)
  })

  it('still tells them when the worker was down on Monday', async () => {
    await spent('2031-03-12T10:00:00')
    await t.run(() => weekly_report_now(new Date('2031-03-18T06:00:00+07:00')))
    expect((await notices()).map(n => n.who)).toEqual(['CEO01', 'KT01'])
  })
})
