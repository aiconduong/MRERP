// Port of people_domain/test_local_readiness.py (LocalReadinessTests) plus small checks of the other People commands.
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { makePassword } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../../../platform/testing.js'
import { CommandError, handle as local_readiness } from './local_readiness.js'
import { handle as rename_demo_names, is_legacy_sample } from './rename_demo_names.js'
import { _deps as seedDeps, handle as seed_demo } from './seed_demo.js'
import { CommandError as SplitError, handle as split_trend_teams } from './split_trend_teams.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

const capture = () => { let text = ''; return { stdout: { write: (s: string) => { text += s; return true } }, text: () => text } }

describe('LocalReadinessTests', () => {
  it('test_inventory_distinguishes_available_and_inactive_leaders_without_pii', async () => {
    const t = await erpTestApp([])
    const team = await makeTeam(t.db, { code: 'LOCAL', name: 'Private team name' })
    const user = await makeUser(t.db, { username: 'private.user', password: 'Test-Only-1234!' })
    const leader = await makeEmployee(t.db, { code: 'PRIVATE', name: 'Private employee name', teamId: team, userId: user, status: 'probation' })
    await makeLeader(t.db, team, leader)
    let out = capture()
    await t.run(() => local_readiness(out))
    const report = JSON.parse(out.text())
    expect(report.active_teams_without_available_leader).toBe(0)
    expect(report.production_ready).toBe(false)
    expect(out.text()).not.toContain('private.user')
    expect(out.text()).not.toContain('Private employee name')
    expect(out.text().startsWith('{"environment": "test", "mock_identity": true, "debug": true, "database_vendor": "postgresql", "pending_migrations": 0,')).toBe(true)
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [user])
    out = capture()
    await t.run(() => local_readiness(out))
    expect(JSON.parse(out.text()).active_teams_without_available_leader).toBe(1)
  })

  it('test_local_inventory_cannot_run_in_production', async () => {
    const t = await erpTestApp([], { config: { env: 'production', identityMode: 'native' } })
    await expect(t.run(() => local_readiness(capture()))).rejects.toBeInstanceOf(CommandError)
  })
})

describe('seed_demo / rename_demo_names / split_trend_teams', () => {
  it('seed_demo is idempotent and forbidden in production', async () => {
    const t = await erpTestApp([])
    const out = capture()
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', ...out }))
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: { write: () => true } }))
    expect(out.text()).toBe('Created fake local accounts: ceo.demo, hr.demo, leader.demo, staff.demo, other.demo\n')
    expect((await t.db.query(`SELECT count(*)::int AS n FROM people_domain_employee`)).rows[0].n).toBe(6)
    expect((await t.db.query(`SELECT count(*)::int AS n FROM people_domain_teamleadership`)).rows[0].n).toBe(1)
    const p = await erpTestApp([], { db: t.db, config: { env: 'production', identityMode: 'native' } })
    await expect(p.run(() => seed_demo({ password: 'x', stdout: { write: () => true } }))).rejects.toThrow('Demo accounts are forbidden in production.')
  })

  it('rename_demo_names previews and applies only identifiable samples', async () => {
    const t = await erpTestApp([])
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: { write: () => true } }))
    await t.db.query(`UPDATE people_domain_employee SET display_name = 'Staff Alpha' WHERE employee_code = 'STF01'`)
    await makeEmployee(t.db, { code: 'ACC-1234567890123', name: '' })
    expect(is_legacy_sample({ employee_code: 'TESTCC001', display_name: '[MẪU] Nhân sự 01' })).toBe(true)
    expect(is_legacy_sample({ employee_code: 'MRE001', display_name: '' })).toBe(false)
    let out = capture()
    await t.run(() => rename_demo_names({ ...out }))
    expect(out.text()).toBe('{"apply": false, "employee_names": 2, "candidate_names": 0}\n')
    await expect(t.run(() => rename_demo_names({ apply: true, stdout: { write: () => true } }))).rejects.toThrow('--backup is required when applying names.')
    const backup = `${tmpdir()}/rename-demo-${Date.now()}.json`
    out = capture()
    await t.run(() => rename_demo_names({ apply: true, backup, ...out }))
    expect((await t.db.query(`SELECT display_name FROM people_domain_employee WHERE employee_code = 'STF01'`)).rows[0].display_name).toBe('Nguyễn Minh Anh')
    expect((await t.db.query(`SELECT count(*)::int AS n FROM people_domain_auditevent WHERE action = 'demo.name.updated'`)).rows[0].n).toBe(2)
    rmSync(backup, { force: true })
  })

  it('split_trend_teams refuses an actor without organization permissions', async () => {
    const t = await erpTestApp([])
    await t.run(() => seed_demo({ password: 'Test-Only-1234!', stdout: { write: () => true } }))
    await expect(t.run(() => split_trend_teams({ actor: 'STF01', stdout: { write: () => true } }))).rejects.toBeInstanceOf(SplitError)
  })
})
