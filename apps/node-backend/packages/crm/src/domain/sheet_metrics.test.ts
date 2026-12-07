// Port of test_sheet_metrics.py (SheetTests + IndividualSheetTests, which re-runs every SheetTests test).
// Tests needing modules that are not ported yet (campaign_identity, urls/views, tasks) are skipped until they exist.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ExcelJS from 'exceljs'
import { ApiError } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { PyValueError } from '../../../core/src/extra/crm-sheet-a-pyio.js'
import { commit_sheet, dates, money, parse_tsv, preview_sheet, report_sheet, summarize_report, totals } from './sheet_metrics.js'

const has = (rel: string) => existsSync(fileURLToPath(new URL(rel, import.meta.url)))
const IDENTITY = has('./campaign_identity.ts')
const API = IDENTITY && has('./urls.ts') && has('./views.ts')
const TASKS = IDENTITY && has('./tasks.ts')
const uuid4 = () => randomUUID()

/** tests.py context() */
export function context(role = 'ceo') {
  const team = uuid4(), other = uuid4(), person = uuid4()
  return {
    employee_uuid: person, role, team_uuid: team, company_scope: ['ceo', 'accountant'].includes(role),
    teams: [{ uuid: team, code: 'T01', name: 'Team Ánh Dương' }, { uuid: other, code: 'T02', name: 'Team Bình Minh' }],
    employees: [{ uuid: person, code: 'NV001', name: 'Nguyễn Minh Anh', job_title: 'Nhân sự chạy Ads', rank: 'staff', team_uuid: team }],
  } as Record<string, any>
}

async function raises(fn: () => Promise<unknown> | unknown, status: number) {
  try { await fn() } catch (e) {
    expect(e).toBeInstanceOf(ApiError)
    expect((e as ApiError).status).toBe(status)
    return e as ApiError
  }
  throw new Error('did not raise')
}

interface S {
  t: CrmTestApp; ctx: Record<string, any>; team: string; data: Record<string, any>
  other?: any; single?: Record<string, any>
}

async function base(): Promise<S> {
  const t = await crmTestApp(API ? [(await import('./urls.js' as string)).register] : [])
  await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
  const ctx = context()
  return {
    t, ctx, team: ctx.team_uuid,
    data: {
      kind: 'sheet_metrics', team_uuid: ctx.team_uuid, from: '2026-10-01', to: '2026-10-02',
      orders_tsv: 'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t242.352,125\n01/10\tNV001\t242.352,125',
      costs_tsv: 'Ngày\tMã nhân sự\tCPQC\n2026-10-01\tNV001\t100.000,25',
    },
  }
}

const publish = (s: S, data?: Record<string, any>, reason = '') => s.t.run(async () => {
  const p: any = await preview_sheet(data ?? s.data, s.ctx)
  return commit_sheet(p.uuid, { version: p.version, complete: true, reason }, s.ctx)
})
const report = (s: S) => s.t.run(() => report_sheet({ from: s.data.from, to: s.data.to, team: s.team }, s.ctx))
const count = async (s: S, table: string) => Number((await s.t.db.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n)
const firstDay = async (s: S) => (await s.t.db.query('SELECT * FROM crm_domain_sheetday ORDER BY date ASC LIMIT 1')).rows[0]
const recognition = (s: S, account: string, campaign: string, history: any[]) =>
  s.t.db.query('INSERT INTO crm_domain_campaignrecognition (account_id, campaign_id, history, observations) VALUES ($1, $2, $3::jsonb, $4::jsonb)',
    [account, campaign, JSON.stringify(history), '[]'])

function sheetTests(setUp: () => Promise<S>) {
  let s: S
  beforeEach(async () => { s = await setUp() })

  it.skipIf(!IDENTITY)('test_display_identity_is_consistent_across_months_without_rewriting_source', async () => {
    await publish(s)
    const before = await report(s)
    const employee = s.ctx.employees[0]
    employee.name = 'Current ERP Name'
    employee.code = 'MRE016'
    await recognition(s, 'qa', 'qa', [{ employee_uuid: employee.uuid, team_uuid: employee.team_uuid, employee_code: 'LINHTX' }])
    const october = await report(s)
    const november = await s.t.run(() => report_sheet({ from: '2026-11-01', to: '2026-11-30', team: s.team }, s.ctx))
    for (const r of [october, november]) {
      for (const group of ['employee_uuid', 'employee_date']) {
        const rows = r.groups[group].filter((x: any) => x.employee_uuid === employee.uuid)
        expect(rows.length).toBeTruthy()
        expect(rows.every((x: any) => x.name.startsWith('LINHTX · ') && x.employee_code === 'LINHTX')).toBe(true)
      }
    }
    expect(october.metrics).toEqual(before.metrics)
    expect(october.groups.date).toEqual(before.groups.date)
    expect((await firstDay(s)).people[0].employee_code).toBe('NV001')
  })

  it.skipIf(!IDENTITY)('test_source_code_survives_hr_code_change', async () => {
    const employee = s.ctx.employees[0]
    await recognition(s, 'qa-account', 'qa-campaign', [{ employee_uuid: employee.uuid, team_uuid: employee.team_uuid, employee_code: 'SOURCE001' }])
    employee.code = 'HR016'
    const data = { ...s.data, orders_tsv: s.data.orders_tsv.replaceAll('NV001', 'SOURCE001'), costs_tsv: s.data.costs_tsv.replaceAll('NV001', 'SOURCE001') }
    const preview: any = await s.t.run(() => preview_sheet(data, s.ctx))
    expect(preview.result.unmapped).toEqual([])
    expect(preview.result.mapping.SOURCE001.uuid).toBe(employee.uuid)
    await s.t.run(() => commit_sheet(preview.uuid, { version: 1, complete: true }, s.ctx))
    const person = (await firstDay(s)).people[0]
    expect(person.employee_code).toBe('SOURCE001')
    expect(person.employee_uuid).toBe(employee.uuid)
    expect(employee.code).toBe('HR016')
  })

  it.skipIf(!IDENTITY)('test_source_code_ambiguity_requires_mapping', async () => {
    const employee = s.ctx.employees[0]
    for (const [index, owner] of [employee.uuid, uuid4()].entries()) {
      await recognition(s, 'qa-account', String(index), [{ employee_uuid: owner, team_uuid: employee.team_uuid, employee_code: 'SOURCE001' }])
    }
    const preview: any = await s.t.run(() => preview_sheet({ ...s.data, orders_tsv: s.data.orders_tsv.replaceAll('NV001', 'SOURCE001') }, s.ctx))
    expect(preview.result.unmapped).toEqual(['SOURCE001'])
  })

  it.skipIf(!IDENTITY)('test_preview_private_publish_decimal_zero_and_retry', async () => {
    const p: any = await s.t.run(() => preview_sheet(s.data, s.ctx))
    expect((await report(s)).metrics.count).toBeNull()
    expect(p.result.warnings.length).toBeTruthy()
    const result: any = await s.t.run(() => commit_sheet(p.uuid, { version: 1, complete: true }, s.ctx))
    await s.t.run(() => commit_sheet(p.uuid, { version: 1, complete: true }, s.ctx))
    const r = await report(s)
    expect(r.metrics.count).toBe(2)
    expect(PyDecimal.of(r.metrics.value).eq('484704.250')).toBe(true)
    expect(r.groups.date[1].count).toBe(0)
    expect(await count(s, 'crm_domain_sheetday')).toBe(2)
    expect(result.committed_at).toBeTruthy()
    expect(await count(s, 'crm_domain_order') + await count(s, 'crm_domain_adcost')).toBe(0)
  })

  it.skipIf(!IDENTITY)('test_overlap_conflict_and_partial_replacement', async () => {
    const stale: any = await s.t.run(() => preview_sheet(s.data, s.ctx))
    await publish(s)
    await raises(() => s.t.run(() => commit_sheet(stale.uuid, { version: 1, complete: true }, s.ctx)), 409)
    await publish(s, { ...s.data, to: '2026-10-01', orders_tsv: '', costs_tsv: '', orders_empty: true, costs_empty: true }, 'Điều chỉnh')
    expect((await report(s)).metrics.count).toBe(0)
    expect(await count(s, 'crm_domain_sheetday')).toBe(2)
  })

  it.skipIf(!IDENTITY)('test_errors_and_mapping', async () => {
    let p: any = await s.t.run(() => preview_sheet({ ...s.data, orders_tsv: s.data.orders_tsv.replaceAll('NV001', 'ALIAS') }, s.ctx))
    expect(p.result.unmapped).toEqual(['ALIAS'])
    await raises(() => s.t.run(() => commit_sheet(p.uuid, { version: 1, complete: true }, s.ctx)), 400)
    p = await publish(s, { ...s.data, orders_tsv: s.data.orders_tsv.replaceAll('NV001', 'ALIAS'), mapping: { ALIAS: s.ctx.employee_uuid } })
    expect(p.result.after.count).toBe(2)
  })

  it.skipIf(!IDENTITY)('test_invalid_inputs_and_extra_columns', async () => {
    for (const raw of ['', '-1', 'NaN', '1.23', '1,1234567']) expect(() => money(raw)).toThrow(PyValueError)
    for (const row of ['03/10\tNV001\t1', '01/10\tNV001\t', '01/10\t\t1', '01/10\tNV001\t1\textra']) {
      const p: any = await s.t.run(() => preview_sheet({ ...s.data, orders_tsv: 'Ngày\tMã nhân sự\tDoanh số\n' + row }, s.ctx))
      expect(p.errors.length).toBeTruthy()
      expect(p.rows).toEqual([{ date: '2026-10-01', code: 'NV001', amount: '100000.25', kind: 'costs' }])
    }
  })

  it.skipIf(!IDENTITY)('test_partial_coverage_and_roster_change', async () => {
    await publish(s, { ...s.data, to: '2026-10-01' })
    const r = await report(s)
    expect(PyDecimal.of(r.metrics.value).eq('484704.250')).toBe(true)
    expect(r.coverage.complete).toBe(false)
    expect(r.groups.employee_uuid[0].count).toBe(2)
    s.ctx.employees[0].team_uuid = s.ctx.teams[1].uuid
    expect((await report(s)).groups.employee_date[0].team_uuid).toBe(s.team)
  })

  it.skipIf(!IDENTITY)('test_transaction_rollback', async () => {
    const p: any = await s.t.run(() => preview_sheet(s.data, s.ctx))
    // Audit.objects.create raising: a constraint every new Audit row fails.
    await s.t.db.query('ALTER TABLE crm_domain_audit ADD CONSTRAINT qa_simulate_failure CHECK (false) NOT VALID')
    await expect(s.t.run(() => commit_sheet(p.uuid, { version: 1, complete: true }, s.ctx))).rejects.toThrow()
    expect(await count(s, 'crm_domain_sheetday')).toBe(0)
    expect((await s.t.db.query('SELECT committed_at FROM crm_domain_importbatch WHERE uuid = $1', [p.uuid])).rows[0].committed_at).toBeNull()
  })

  it.skipIf(!TASKS)('test_raw_retention_preserves_published_values', async () => {
    const p: any = await publish(s)
    await s.t.db.query(`UPDATE crm_domain_importbatch SET expires_at = now() - interval '1 day' WHERE uuid = $1`, [p.uuid])
    const { purge_sources } = await import('./tasks.js' as string)
    await s.t.run(() => purge_sources())
    expect((await s.t.db.query('SELECT rows FROM crm_domain_importbatch WHERE uuid = $1', [p.uuid])).rows[0].rows).toEqual([])
    expect((await report(s)).metrics.count).toBe(2)
  })

  it.skipIf(!API)('test_api_permissions_source_and_no_grant', async () => {
    const p: any = await publish(s)
    s.t.erp.context = s.ctx
    for (const role of ['leader', 'ads']) {
      s.ctx.role = role
      expect((await s.t.request('GET', `/api/v1/crm/imports/${p.uuid}/`)).status).toBe(403)
      expect((await s.t.request('POST', '/api/v1/crm/imports/', s.data)).status).toBe(403)
      const r = await s.t.request('GET', `/api/v1/crm/reports/?report_source=sheet&from=2026-10-01&to=2026-10-02&team=${s.team}`)
      expect(r.status).toBe(200)
      expect(r.json).not.toHaveProperty('rows')
    }
    s.ctx.role = 'accountant'
    expect((await s.t.request('POST', '/api/v1/crm/imports/', s.data)).status).toBe(201)
    s.t.erp.context = null
    expect((await s.t.request('GET', '/api/v1/crm/reports/?report_source=sheet')).status).toBe(403)
  })
}

async function individual(): Promise<S> {
  const s = await base()
  s.other = { uuid: uuid4(), code: 'NV002', name: 'Trần Hải Yến', team_uuid: s.team }
  s.ctx.employees.push(s.other)
  s.single = {
    kind: 'sheet_metrics', team_uuid: s.team, employee_uuid: s.ctx.employee_uuid,
    from: '2026-10-01', to: '2026-10-02', sources: ['costs'],
    costs_tsv: 'Ngày\tCPQC\n01/10/2026\t100.000,25',
  }
  return s
}

describe('SheetTests', () => { sheetTests(base) })

describe('IndividualSheetTests', () => {
  sheetTests(individual)
  let s: S
  beforeEach(async () => { s = await individual() })
  const own_report = () => s.t.run(() => report_sheet({ from: s.single!.from, to: s.single!.to, team: s.team, employee: s.ctx.employee_uuid }, s.ctx))

  it.skipIf(!IDENTITY)('test_costs_first_orders_later_preserve_other_person', async () => {
    await publish(s, s.single)
    let own = await own_report()
    expect(own.metrics.count).toBeNull()
    expect(own.metrics.value).toBeNull()
    expect(own.metrics.ad_cost).toBe('100000.25')
    expect(own.groups.date[1].ad_cost).toBe('0')
    expect(own.coverage.complete).toBe(false)
    expect((await report(s)).metrics.ad_cost).toBe('100000.25')
    await publish(s, { ...s.single, employee_uuid: s.other.uuid, costs_tsv: 'Ngày\tCPQC\n01/10\t500' }, 'QA khác người')
    await publish(s, { ...s.single, sources: ['orders'], costs_tsv: '', orders_tsv: 'Ngày\tDoanh số\n01/10\t500.000\n01/10\t300.000' }, 'QA thêm đơn')
    own = await own_report()
    expect(own.metrics).toEqual({ count: 2, value: '800000', ad_cost: '100000.25', ratio_applicable: true })
    expect(own.coverage.complete).toBe(true)
    let first = (await s.t.db.query(`SELECT * FROM crm_domain_sheetday WHERE date = '2026-10-01'`)).rows[0]
    const person = first.people.find((p: any) => p.employee_uuid === s.ctx.employee_uuid)
    expect(person.sources.orders.batch_uuid).not.toBe(person.sources.costs.batch_uuid)
    await publish(s, { ...s.single, costs_tsv: '', costs_empty: true }, 'QA không phát sinh')
    expect((await own_report()).metrics).toEqual({ count: 2, value: '800000', ad_cost: '0', ratio_applicable: true })
    first = (await s.t.db.query(`SELECT * FROM crm_domain_sheetday WHERE date = '2026-10-01'`)).rows[0]
    expect(first.people.find((p: any) => p.employee_uuid === s.other.uuid).ad_cost).toBe('500')
  })

  it.skipIf(!IDENTITY)('test_wrong_person_team_and_changed_team', async () => {
    for (const changes of [{ employee_uuid: uuid4() }, { team_uuid: s.ctx.teams[1].uuid }]) {
      await raises(() => s.t.run(() => preview_sheet({ ...s.single, ...changes }, s.ctx)), 403)
    }
    const p: any = await s.t.run(() => preview_sheet(s.single, s.ctx))
    s.ctx.employees[0].team_uuid = s.ctx.teams[1].uuid
    await raises(() => s.t.run(() => commit_sheet(p.uuid, { version: 1, complete: true }, s.ctx)), 409)
  })

  it.skipIf(!IDENTITY)('test_stale_person_preview_and_legacy_team_preserved', async () => {
    await publish(s)
    const stale: any = await s.t.run(() => preview_sheet(s.single, s.ctx))
    await publish(s, { ...s.single, employee_uuid: s.other.uuid }, 'QA')
    await raises(() => s.t.run(() => commit_sheet(stale.uuid, { version: 1, complete: true, reason: 'QA' }, s.ctx)), 409)
    await publish(s, { ...s.single, costs_tsv: 'Ngày\tCPQC\n01/10\t100' }, 'QA')
    expect((await own_report()).metrics.count).toBe(2)
    expect((await own_report()).metrics.value).toBe('484704.250')
  })

  it.skipIf(!IDENTITY)('test_file_xlsx_csv_multipart_and_rejection', async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Sheet')
    ws.addRow(['Ngày', 'CPQC']); ws.addRow([new Date(Date.UTC(2026, 9, 1)), 123.456])
    const xlsx = Buffer.from(await wb.xlsx.writeBuffer())
    if (API) {
      s.t.erp.context = s.ctx
      const boundary = 'qa-boundary'
      const parts: Buffer[] = []
      for (const [k, v] of Object.entries({ ...s.single, costs_tsv: '' })) {
        for (const x of Array.isArray(v) ? v : [v]) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${x}\r\n`))
      }
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="costs_file"; filename="costs.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`), xlsx, Buffer.from(`\r\n--${boundary}--\r\n`))
      const response = await s.t.request('POST', '/api/v1/crm/imports/', Buffer.concat(parts), { 'content-type': `multipart/form-data; boundary=${boundary}` })
      expect(response.status, response.text).toBe(201)
      expect(response.json.result.after.ad_cost).toBe('123.456')
    } else {
      // Same upload through preview_sheet directly until the imports view is ported.
      const p: any = await s.t.run(() => preview_sheet({ ...s.single, costs_tsv: '', costs_file: { name: 'costs.xlsx', data: xlsx } }, s.ctx))
      expect(p.result.after.ad_cost).toBe('123.456')
    }
    const csv = { name: 'costs.csv', data: Buffer.from('Ngày;CPQC\n01/10/2026;1.000,25', 'utf8') }
    let p: any = await s.t.run(() => preview_sheet({ ...s.single, costs_tsv: '', costs_file: csv }, s.ctx))
    expect(p.result.after.ad_cost).toBe('1000.25')
    ws.getCell('B2').value = { formula: '1+1' } as any
    const bad = Buffer.from(await wb.xlsx.writeBuffer())
    await raises(() => s.t.run(() => preview_sheet({ ...s.single, costs_tsv: '', costs_file: { name: 'bad.xlsx', data: bad } }, s.ctx)), 400)
    p = await s.t.run(() => preview_sheet({ ...s.single, costs_tsv: 'Ngày\tCPQC\n01/10\tNV001\t100' }, s.ctx))
    expect(p.errors.length).toBeTruthy(); expect(p.rows.length).toBeFalsy()
    p = await s.t.run(() => preview_sheet({ ...s.single, costs_tsv: 'Ngày\tCPQC\n03/10\t100' }, s.ctx))
    expect(p.errors[0].message).toContain('ngoài kỳ')
  })

  it.skipIf(!IDENTITY)('test_unpublished_team_roster_is_complete_and_missing_not_zero', async () => {
    let r = await report(s)
    expect(new Set(r.groups.employee_uuid.map((p: any) => p.employee_uuid))).toEqual(new Set([s.ctx.employee_uuid, s.other.uuid]))
    expect(r.groups.employee_date.length).toBe(4)
    expect(r.groups.employee_date.every((p: any) => p.ad_cost === null)).toBe(true)
    expect(r.coverage.complete).toBe(false)
    await publish(s, s.single)
    r = await report(s)
    const own = r.groups.employee_date.filter((p: any) => p.employee_uuid === s.ctx.employee_uuid)
    const other = r.groups.employee_date.filter((p: any) => p.employee_uuid === s.other.uuid)
    expect(own.map((p: any) => p.ad_cost)).toEqual(['100000.25', '0'])
    expect(other.every((p: any) => p.ad_cost === null)).toBe(true)
    expect(r.metrics.ad_cost).toBe('100000.25')
    // Team projection uses ERP scope, never leaks another Team's roster or money.
    s.ctx.teams = [s.ctx.teams[1]]
    await raises(() => report(s), 403)
  })
})

// Node-only checks of the pure helpers (no Python counterpart; they run before the other modules exist).
describe('sheet_metrics helpers (node port)', () => {
  it('money, dates and parse_tsv follow Python', () => {
    expect(money('242.352,125').toString()).toBe('242352.125')
    expect(money(' 1.000,250 ').toString()).toBe('1000.250')
    for (const raw of ['', '-1', 'NaN', '1.23', '1,1234567', '1000000000000000000']) expect(() => money(raw)).toThrow(PyValueError)
    expect(dates('2026-10-30', '2026-10-31')).toEqual(['2026-10-30', '2026-10-31'])
    expect(() => dates('2026-10-30', '2026-11-01')).toThrow(ApiError)
    expect(() => dates(undefined, '2026-11-01')).toThrow(ApiError)
    const period = dates('2026-10-01', '2026-10-02')
    const [rows, errors, warnings] = parse_tsv('Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t5\n01/10\tNV001\t5\n03/10\tNV001\t1\n2026-10-02\tNV001\tx', false, 'orders', period)
    expect(rows).toEqual([{ date: '2026-10-01', code: 'NV001', amount: '5', kind: 'orders' }, { date: '2026-10-01', code: 'NV001', amount: '5', kind: 'orders' }])
    expect(errors).toEqual([
      { row: 'orders:4', message: 'Ngày nằm ngoài kỳ đã chọn.' },
      { row: 'orders:5', message: 'Sai ngày, mã, số tiền hoặc số cột; kiểm tra theo mẫu.' },
    ])
    expect(warnings).toEqual(['orders dòng 2: dùng năm 2026.', 'orders dòng 3: dùng năm 2026.', 'orders dòng 4: dùng năm 2026.', 'orders: 1 dòng trùng hoàn toàn vẫn được tính. Kiểm tra trước khi xác nhận.'])
    expect(totals([{ count: 1, value: '1.50', ad_cost: '2' }, { count: 2, value: '1', ad_cost: null }])).toEqual({ count: 3, value: '2.50', ad_cost: null })
  })

  it('summarize_report keeps missing days as missing', () => {
    const daily = [
      { key: 'T/a', team_uuid: 'T', employee_uuid: 'a', date: '2026-10-01', count: 1, value: '10.5', ad_cost: '2' },
      { key: 'T/a', team_uuid: 'T', employee_uuid: 'a', date: '2026-10-02', count: null, value: null, ad_cost: null },
    ]
    const r: any = summarize_report(daily, [{ key: 'T/a', employee_uuid: 'a', team_uuid: 'T', employee_code: 'A', name: 'A · T' }], ['2026-10-01', '2026-10-02'], { T: true }, 'sheet')
    expect(r.metrics).toEqual({ count: 1, value: '10.5', ad_cost: '2', ratio_applicable: true })
    expect(r.coverage).toEqual({ complete: false, missing: [{ team_uuid: 'T', date: '2026-10-02' }], metrics: { count: { known: 1, expected: 2, days: 1 }, value: { known: 1, expected: 2, days: 1 }, ad_cost: { known: 1, expected: 2, days: 1 } }, period_days: 2 })
    expect(Object.keys(r.groups.employee_uuid[0])).toEqual(['key', 'employee_uuid', 'team_uuid', 'employee_code', 'name', 'count', 'value', 'ad_cost', 'ratio_applicable', 'metric_coverage', 'complete'])
  })
})
