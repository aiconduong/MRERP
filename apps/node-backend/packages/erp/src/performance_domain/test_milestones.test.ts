// Port of performance_domain/test_milestones.py (MilestoneTests).
import { beforeEach, describe, expect, it } from 'vitest'
import { PyDecimal } from '../../../core/src/extra/crm-sheet-a-pydecimal.js'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { _deps as seedDeps, handle as seed_demo } from '../people_domain/management/commands/seed_demo.js'
import { award } from './milestones.js'
import { register } from './urls.js'

seedDeps.make_password = () => 'pbkdf2_sha256$1000$testsalt$fast-test-hash'

describe('MilestoneTests', () => {
  let t: TestApp
  let staff: string
  const url = '/api/v1/performance/milestones/'
  const uid = async (username: string) => (await t.db.query<{ id: number }>('SELECT id FROM auth_user WHERE username = $1', [username])).rows[0].id
  const employee = async (username: string) => (await t.db.query<{ uuid: string }>(
    'SELECT e.uuid FROM people_domain_employee e JOIN auth_user u ON u.id = e.identity_user_id WHERE u.username = $1', [username])).rows[0].uuid
  const login = async (name: string) => t.client.login(await uid(name))
  const submit = (target = 100000000, extra: Record<string, unknown> = {}) => t.client.post(url, { month: '2026-09', target, ...extra })
  const decide = (row: any, action = 'approve', reason = '') => t.client.patch(url, { uuid: String(row.uuid), version: row.version, action, reason })
  const only = async () => {
    const rows = (await t.db.query('SELECT * FROM performance_domain_monthlymilestone')).rows
    expect(rows.length).toBe(1)
    return rows[0]
  }
  const get = async (month = '2026-09') => t.client.get(`${url}?month=${month}`)
  const snapshot = async (ads_data: unknown) => (await t.db.query(
    `INSERT INTO rewards_domain_rankingsnapshot (month, generation, ads_generation, test_generation, ads_data, test_data, ads_updated_at, test_updated_at,
       ads_failed, test_failed, ads_attempts, test_attempts, ads_retry_at, test_retry_at)
     VALUES ('2026-09', 1, 1, 0, $1, '{}', NULL, NULL, false, false, 0, 0, NULL, NULL) RETURNING id`, [JSON.stringify(ads_data)])).rows[0].id
  const notifications = async (where: string, params: unknown[]) => (await t.db.query(`SELECT * FROM dashboard_domain_notification WHERE ${where}`, params)).rows

  beforeEach(async () => {
    t = await erpTestApp([register])
    t.rt.now = () => new Date('2026-12-05T03:00:00Z')
    await t.run(() => seed_demo({ password: 'Local-Demo-1234!', stdout: { write: () => true } }))
    staff = await employee('staff.demo')
    await login('staff.demo')
  })

  it('test_all_tier_boundaries_and_non_progressive', () => {
    for (const [actual, rate] of [[99999999, '0'], [100000000, '3'], [130000000, '3.5'], [210000000, '4'], [300000000, '4.5'], [400000000, '5'], [500000000, '6'], [600000000, '6.5']] as const) {
      expect(award(PyDecimal.of(actual))[0].eq(PyDecimal.of(rate))).toBe(true)
    }
    const [rate, bonus] = award(PyDecimal.of(150000000))
    expect(rate.eq('3.5') && bonus.eq(5250000)).toBe(true)
    expect(award(PyDecimal.of(-100))[1].eq(0)).toBe(true)
  })

  it('test_submit_return_resubmit_approve_and_stale_version', async () => {
    expect((await submit()).status).toBe(201)
    let row = await only()
    expect((await submit()).status).toBe(400)
    expect((await decide(row)).status).toBe(403)
    await login('leader.demo')
    expect((await decide(row, 'return')).status).toBe(400)
    expect((await decide(row, 'return', 'Chọn lại mốc phù hợp')).status).toBe(200)
    row = await only(); await login('staff.demo')
    expect((await submit(130000000, { version: row.version })).status).toBe(201)
    row = await only(); await login('leader.demo'); expect((await decide(row)).status).toBe(200)
    expect((await decide(row)).status).toBe(400)
    row = await only(); expect(row.history.length).toBe(4)
    const leader = await employee('leader.demo')
    expect((await notifications('recipient_id = $1 AND target_uuid = $2', [leader, row.uuid])).length).toBe(2)
    const notices = await notifications('recipient_id = $1 AND target_uuid = $2', [staff, row.uuid])
    expect(notices.length).toBe(2)
    expect(notices.some(n => n.title === 'Leader yêu cầu chọn lại mốc KPI' && n.body.includes('Chọn lại mốc phù hợp'))).toBe(true)
    expect(notices.some(n => n.title === 'Leader đã duyệt mốc KPI')).toBe(true)
    expect((await notifications('recipient_id = $1 AND target_uuid = $2', [await employee('other.demo'), row.uuid])).length).toBe(0)
    await login('staff.demo'); expect((await submit(100000000, { version: row.version })).status).toBe(400)
  })

  it('test_scope_missing_capability_inactive_and_redaction', async () => {
    await submit(); const row = await only()
    await login('other.demo'); expect((await get()).json.results).toEqual([])
    expect((await decide(row)).status).toBe(404)
    const user = await uid('staff.demo')
    await t.db.query('DELETE FROM auth_user_groups WHERE user_id = $1', [user]); await t.client.login(user)
    expect((await get()).status).toBe(403)
    expect((await submit()).status).toBe(403)
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [user]); expect((await get()).status).toBe(403)
  })

  it('test_result_uses_actual_not_target_and_marks_incomplete', async () => {
    await submit(600000000); const row = await only(); await login('leader.demo'); await decide(row)
    const id = await snapshot({ profit: { results: [{ employee_uuid: staff, sales: '200000000', ad_cost: '50000000', complete: true }, { employee_uuid: 'other', sales: '999999999', ad_cost: '0' }] } })
    await login('staff.demo'); let result = (await get()).json.results[0]
    expect(result.bonus).toBe('5250000'); expect(result.actual).toBe('150000000'); expect(result.met).toBe(false); expect(result.provisional).toBe(false)
    expect(JSON.stringify(result)).not.toContain('999999999')
    await t.db.query('UPDATE rewards_domain_rankingsnapshot SET ads_failed = true WHERE id = $1', [id]); result = (await get()).json.results[0]
    expect(result.provisional).toBe(true); expect(result.bonus).toBe('5250000')
  })

  it('test_missing_is_not_zero_bonus', async () => {
    await submit(); const result = (await get()).json.results[0]
    expect(result.actual).toBeNull(); expect(result.bonus).toBeNull(); expect(result.provisional).toBe(true)
  })

  it('test_overview_without_registration_scope_and_no_writes', async () => {
    await snapshot({ profit: { results: [{ employee_uuid: staff, sales: '200000000', ad_cost: '50000000', complete: true }] } })
    const data = (await get()).json
    expect(data.results).toEqual([])
    expect(data.overview.length).toBe(1)
    const row = data.overview[0]
    expect(row.employee_uuid).toBe(staff)
    expect(row.bonus).toBe('5250000')
    expect(row.sales).toBe('200000000')
    expect(row.cpqc).toBe('50000000')
    expect(row.status).toBe('none')
    expect(row.uuid).toBeNull(); expect(row.target).toBeNull()
    expect(row.can_decide).toBe(false); expect((await t.db.query('SELECT count(*)::int AS n FROM performance_domain_monthlymilestone')).rows[0].n).toBe(0)
    await login('other.demo')
    expect(JSON.stringify((await get()).json.overview)).not.toContain(staff)
    await login('leader.demo')
    let visible = (await get()).json.overview
    expect(visible.map((r: any) => r.employee_uuid)).toContain(staff)
    const other = await employee('other.demo')
    expect(visible.map((r: any) => r.employee_uuid)).not.toContain(other)
    await t.db.query("UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1", [staff])
    visible = (await get()).json.overview
    expect(JSON.stringify(visible)).not.toContain(staff)
  })

  it('test_excluded_person_cannot_register', async () => {
    // patch.dict('os.environ', {'ADS_EXCLUDED_EMPLOYEE_UUIDS': str(self.staff.pk)})
    t.config.extra.ADS_EXCLUDED_EMPLOYEE_UUIDS = staff
    expect((await submit()).status).toBe(403)
    const result = (await get()).json
    expect(result.can_register).toBe(false)
    expect(result.overview).toEqual([])
  })

  it('test_no_team_overview_is_read_only_and_cannot_register', async () => {
    await t.db.query('UPDATE people_domain_employee SET team_id = NULL WHERE uuid = $1', [staff])
    for (const username of ['staff.demo', 'ceo.demo']) {
      await login(username)
      const response = await get()
      expect(response.status).toBe(200)
      const item = response.json.overview.find((r: any) => r.employee_uuid === staff)
      expect(item.team_name).toBe('')
      expect(item.status).toBe('none')
      expect(item.uuid).toBeNull()
      expect(item.target).toBeNull()
      expect(item.actual).toBeNull()
      expect(item.can_decide).toBe(false)
    }
    await login('staff.demo')
    expect((await get()).json.can_register).toBe(false)
    expect((await submit()).status).toBe(403)
    expect((await t.db.query('SELECT count(*)::int AS n FROM performance_domain_monthlymilestone')).rows[0].n).toBe(0)
    await login('leader.demo')
    expect(JSON.stringify((await get()).json)).not.toContain(staff)
  })

  it('test_losing_team_preserves_registered_milestone', async () => {
    expect((await submit()).status).toBe(201)
    const row = await only()
    const before = row
    const original_team_name = (await t.db.query('SELECT name FROM people_domain_team WHERE uuid = $1', [row.team_id])).rows[0].name
    await t.db.query('UPDATE people_domain_employee SET team_id = NULL WHERE uuid = $1', [staff])
    for (const username of ['staff.demo', 'ceo.demo']) {
      await login(username)
      const response = await get()
      expect(response.status).toBe(200)
      const item = response.json.results.find((r: any) => r.uuid === String(row.uuid))
      expect(item.team_name).toBe(original_team_name)
      expect(item.target).toBe('100000000')
      expect(item.can_decide).toBe(false)
    }
    expect(await only()).toEqual(before)
    await login('leader.demo')
    expect((await decide(row)).status).toBe(404)
  })

  it('test_inactive_team_cannot_register', async () => {
    await t.db.query('UPDATE people_domain_team SET is_active = false WHERE uuid = (SELECT team_id FROM people_domain_employee WHERE uuid = $1)', [staff])
    const response = await get()
    expect(response.status).toBe(200)
    expect(response.json.can_register).toBe(false)
    expect((await submit()).status).toBe(403)
    expect((await t.db.query('SELECT count(*)::int AS n FROM performance_domain_monthlymilestone')).rows[0].n).toBe(0)
  })

  // Node-side check of the GET payload keys and headers.
  it('GET payload keys, tiers and no-store header', async () => {
    await submit()
    const r = await get()
    expect(r.headers['cache-control']).toBe('no-store')
    expect(Object.keys(r.json)).toEqual(['overview', 'results', 'can_register', 'tiers'])
    expect(r.json.tiers[1]).toEqual({ target: '130000000', rate: '3.5' })
    expect(Object.keys(r.json.results[0])).toEqual(['uuid', 'employee_uuid', 'employee_name', 'employee_code', 'team_name', 'month', 'target', 'status', 'note',
      'reason', 'version', 'history', 'can_decide', 'sales', 'cpqc', 'actual', 'rate', 'bonus', 'provisional', 'met', 'shortfall', 'source', 'updated_at',
      'policy', 'approver'])
    expect(r.json.results[0].history[0]).toMatchObject({ event: 'submitted', target: '100000000', note: '', at: '2026-12-05T03:00:00+00:00' })
    expect((await t.client.get(url)).json).toMatchObject({ code: 'validation_error' })
  })
})
