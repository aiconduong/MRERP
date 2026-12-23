// ADR-0171: late fines of a month go into Quỹ trà sữa, and only that fund, on the 1st of the next month.
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { fine_for, post_due_late_fines } from './late_fines.js'
import { register } from './urls.js'

const U = '/api/v1/rewards/funds/late-fines/'
const TEA = '7ea00000-0000-4000-8000-000000000001'

describe('Late fines into Quỹ trà sữa (ADR-0171)', () => {
  let t: TestApp, batch: string
  const uid: Record<string, number> = {}, emp: Record<string, string> = {}
  const as = (key: string) => t.client.login(uid[key])
  /** `n` working days of `month` on which the person came in at 08:20 (late) and left on time. */
  async function late(key: string, month: string, n: number) {
    let done = 0
    for (let d = 1; d <= 28 && done < n; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`
      if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) continue
      await t.db.query(`INSERT INTO leave_domain_attendancerecord (created_at, updated_at, uuid, date, data, version, batch_id, employee_id)
        VALUES (now(), now(), gen_random_uuid(), $1, $2, 0, $3, $4)`, [date, JSON.stringify({ date, punches: ['08:20:00', '17:35:00'], workdays: '1' }), batch, emp[key]])
      done++
    }
  }
  const tea = async () => Number((await t.db.query('SELECT amount FROM rewards_domain_fund WHERE uuid = $1', [TEA])).rows[0].amount)

  beforeEach(async () => {
    t = await erpTestApp([register])
    const bo = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' }), edu = await makeTeam(t.db, { code: 'EDU', name: 'EDU' })
    const make = async (key: string, code: string, o: { rank?: string; groups?: string[]; team?: string | null } = {}) => {
      uid[key] = await makeUser(t.db, { username: key, groups: o.groups ?? ['People Staff'] })
      emp[key] = await makeEmployee(t.db, { code, userId: uid[key], rank: o.rank, name: key, teamId: o.team ?? edu })
    }
    await make('ceo', 'MRE001', { rank: 'ceo', groups: ['People CEO'], team: null })
    await make('hr', 'MRE054', { groups: ['People HR'], team: bo })
    await t.db.query("UPDATE people_domain_employee SET job_title = 'HCNS' WHERE uuid = $1", [emp.hr])
    await make('anna', 'MRE020'); await make('binh', 'MRE030'); await make('chi', 'MRE040'); await make('dung', 'MRE050')
    batch = (await t.db.query<{ uuid: string }>(`INSERT INTO leave_domain_attendanceimport (created_at, updated_at, uuid, filename, sha256, month, source, baseline, mappings, committed_at, replaced_count, imported_by_id)
      VALUES (now(), now(), gen_random_uuid(), 'hr.xlsx', $1, '2026-12-01', '{}', '{}', '{}', now(), 0, $2) RETURNING uuid`, ['b'.repeat(64), uid.hr])).rows[0].uuid
  })

  it('late 1 and 2 are free, late 3 is 80.000đ and each next one doubles up to late 10', () => {
    expect([0, 1, 2, 3, 4, 5, 10].map(fine_for)).toEqual([0, 0, 0, 80_000, 240_000, 560_000, 20_400_000])
    expect(fine_for(11)).toBe(20_400_000 + 10_240_000) // from late 11 on, each one costs what late 10 costs
  })

  it('lists the people fined in a month with the ladder, most fined first', async () => {
    await late('anna', '2026-12', 5); await late('binh', '2026-12', 3); await late('chi', '2026-12', 2)
    await as('hr')
    const r = await t.client.get(`${U}?month=2026-12`)
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ month: '2026-12', fund_uuid: TEA, fund_name: 'Quỹ trà sữa', posted_at: null, post_on: '2027-01-01', total: 640_000 })
    expect(r.json.people.map((p: any) => [p.employee_code, p.team_name, p.late, p.fine])).toEqual([['MRE020', 'EDU', 5, 560_000], ['MRE030', 'EDU', 3, 80_000]])
    expect(r.json.ladder).toHaveLength(8)
    expect(r.json.ladder[0]).toEqual({ nth: 3, fine: 80_000 })
    expect(r.json.ladder[7]).toEqual({ nth: 10, fine: 10_240_000 })
  })

  it('only the people who see funds read the list', async () => {
    await as('anna')
    expect((await t.client.get(`${U}?month=2026-12`)).status).toBe(403)
    t.client.logout()
    expect((await t.client.get(`${U}?month=2026-12`)).status).toBe(403)
    await as('ceo')
    expect((await t.client.get(`${U}?month=2026-12`)).status).toBe(200)
    expect((await t.client.get(`${U}?month=12-2026`)).status).toBe(400)
  })

  it('adds the month to Quỹ trà sữa once, from the 1st of the next month, and keeps the list as it was then', async () => {
    await late('anna', '2026-12', 4); await late('binh', '2026-12', 3)
    await t.db.query('UPDATE rewards_domain_fund SET amount = 100000 WHERE uuid = $1', [TEA])
    await t.run(() => post_due_late_fines('2026-12-31'))
    expect(await tea()).toBe(100_000)
    await t.run(() => post_due_late_fines('2027-01-01'))
    expect(await tea()).toBe(100_000 + 240_000 + 80_000)
    await t.run(() => post_due_late_fines('2027-01-01'))
    await t.run(() => post_due_late_fines('2027-01-02'))
    expect(await tea()).toBe(420_000)
    // a day corrected afterwards does not change what was added
    await t.db.query('DELETE FROM leave_domain_attendancerecord WHERE employee_id = $1', [emp.binh])
    await as('hr')
    const r = (await t.client.get(`${U}?month=2026-12`)).json
    expect(r.posted_at).toBeTruthy()
    expect(r.total).toBe(320_000)
    expect(r.people.map((p: any) => p.employee_code)).toEqual(['MRE020', 'MRE030'])
    expect((await t.db.query("SELECT changes FROM people_domain_auditevent WHERE action = 'rewards.fund.late_fines_added'")).rows).toHaveLength(1)
    // the other funds never get it
    const other = (await t.client.get('/api/v1/rewards/funds/')).json
    expect(other.find((f: any) => f.uuid === TEA).amount).toBe(420_000)

    // ledger entry recorded once with actor_id null
    const entries = (await t.client.get(`/api/v1/rewards/funds/${TEA}/entries/`)).json.entries
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ delta: 320_000, balance_after: 420_000, kind: 'late_fines', kind_label: 'Phạt đi muộn', note: 'Phạt đi muộn tháng 12/2026', actor_name: '' })
    await t.run(() => post_due_late_fines('2027-01-03'))
    expect((await t.client.get(`/api/v1/rewards/funds/${TEA}/entries/`)).json.entries).toHaveLength(1)
  })

  it('months before December 2026 are never added, and a month with nobody fined adds 0đ once', async () => {
    await late('anna', '2026-11', 6)
    await t.run(() => post_due_late_fines('2027-01-05'))
    expect(await tea()).toBe(0)
    expect((await t.db.query('SELECT month, total FROM rewards_domain_latefinepost')).rows).toEqual([{ month: '2026-12', total: 0 }])
  })

  it('waits while Quỹ trà sữa is deleted', async () => {
    await late('anna', '2026-12', 3)
    await t.db.query('UPDATE rewards_domain_fund SET deleted_at = now() WHERE uuid = $1', [TEA])
    await t.run(() => post_due_late_fines('2027-01-01'))
    expect((await t.db.query('SELECT 1 FROM rewards_domain_latefinepost')).rows).toHaveLength(0)
    await as('hr')
    expect((await t.client.get(`${U}?month=2026-12`)).json).toMatchObject({ fund_uuid: null, fund_name: null, posted_at: null, total: 80_000 })
  })
})
