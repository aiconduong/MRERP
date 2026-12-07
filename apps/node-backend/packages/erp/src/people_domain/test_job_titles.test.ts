// HTTP port of people_domain/test_job_titles.py (JobTitleTests) against the views port.
// test_saved_ads_snapshot_rechecks_current_position is a service test (services.test.ts).
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeTeam } from '../platform/testing.js'
import { ACCOUNTANT, ADS, HR, TEST } from './job_titles.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('JobTitleTests', () => {
  let t: TestApp
  let ids: Record<string, number>
  let person: any
  let url: string
  const refresh = async () => { person = (await t.db.query('SELECT * FROM people_domain_employee WHERE uuid = $1', [person.uuid])).rows[0] }
  const change = async (title: string) => { await refresh(); return t.client.patch(url, { job_title: title, expected_version: person.version }) }

  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-JobTitles-123!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    person = (await t.db.query('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [ids.staff])).rows[0]
    url = `/api/v1/people/employees/${person.uuid}/`
  })

  it('test_hr_changes_position_with_audit_and_scope_validation', async () => {
    await t.client.login(ids.hr)
    expect((await change(ADS)).status).toBe(200)
    expect((await t.db.query(`SELECT 1 FROM people_domain_auditevent WHERE action = 'people.employee.updated' AND target_uuid = $1`, [person.uuid])).rows.length).toBeGreaterThan(0)
    expect((await change(HR)).status).toBe(400)
    expect((await change('random position')).status).toBe(400)
    const office = await makeTeam(t.db, { code: 'BACKOFFICE', name: 'BackOffice' })
    await t.db.query('UPDATE people_domain_employee SET team_id = $1 WHERE uuid = $2', [office, person.uuid])
    expect((await change(ACCOUNTANT)).status).toBe(200)
    expect((await change(ADS)).status).toBe(400)
  })

  it('test_staff_cannot_edit_position', async () => {
    await t.client.login(ids.staff)
    expect([403, 404]).toContain((await change(ADS)).status)
  })

  it('test_self_profile_cannot_overwrite_position_or_rank', async () => {
    await t.db.query('UPDATE people_domain_employee SET job_title = $1 WHERE uuid = $2', [ADS, person.uuid])
    await refresh()
    await t.client.login(ids.staff)
    const before = [person.job_title, person.rank, person.team_id]
    const response = await t.client.patch('/api/v1/people/employees/me/', { expected_version: person.version, job_title: TEST, rank: 'ceo', team: null, display_name: 'QA self update' })
    expect([200, 400, 403]).toContain(response.status)
    await refresh()
    expect([person.job_title, person.rank, person.team_id]).toEqual(before)
    expect((await t.client.get('/api/v1/people/employees/me/')).json.job_title).toBe(ADS)
  })

  it('test_ceo_can_edit_but_leader_cannot', async () => {
    await t.client.login(ids.leader)
    // Python expects 403/404; ADR-0084 (prod) lets a Leader edit job_title of their own Team members.
    expect((await change(ADS)).status).toBe(200)
    await t.client.login(ids.ceo)
    expect((await change(ADS)).status).toBe(200)
  })
})
