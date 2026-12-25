// ADR-0178: Tech job title for EDU & personal permission grants (API, propagation, expiry, revocation, safeguards).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { makePassword, pgliteDb } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { register as feedbackRegister } from '../feedback_domain/urls.js'
import { employees_with_permission } from '../leave_domain/routing.js'
import { type TestApp, erpTestApp, makeEmployee, makeTeam, makeUser } from '../platform/testing.js'
import { is_protected_person } from './account_services.js'
import { HANDLE_FEEDBACK, MANAGE_ACCESS, REVIEW_FEEDBACK } from './capabilities.js'
import { TECH, job_title_options } from './job_titles.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { explicit_permission_sql, seed_roles, sync_role_groups } from './roles.js'
import { register as peopleRegister } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

const G = '/api/v1/people/admin/grants/'
const SCHEMA = fileURLToPath(new URL('../../../../schema/', import.meta.url))

function vnDate(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

describe('PersonalPermissionGrants & TechTitle', () => {
  let t: TestApp
  let ids: Record<string, number>
  const emp = async (userId: number) => (await t.db.query<any>('SELECT * FROM people_domain_employee WHERE identity_user_id = $1', [userId])).rows[0]

  beforeEach(async () => {
    t = await erpTestApp([peopleRegister, feedbackRegister])
    await t.run(() => seed_demo({ password: 'QA-only-Grants-123!', stdout: { write: () => true } }))
    ids = Object.fromEntries((await t.db.query(`SELECT username, id FROM auth_user WHERE username LIKE '%.demo'`)).rows.map(r => [r.username.replace('.demo', ''), r.id]))
    await t.run(() => seed_roles())
    await t.run(async () => { for (const id of Object.values(ids)) await sync_role_groups(await emp(id)) })
  })

  it('grants review_feedback to staff, propagates to feedback approval, notifications, explicit_permission_sql, and revokes/expires', async () => {
    const staffEmp = await emp(ids.staff)
    const leaderEmp = await emp(ids.leader)

    // Leader creates a feedback issue
    await t.client.login(ids.leader)
    const issue = (await t.client.post('/api/v1/feedback/', { kind: 'bug', title: 'Test grant', body: 'Body' })).json
    expect(await t.run(() => employees_with_permission(REVIEW_FEEDBACK))).not.toContain(staffEmp.uuid)

    // Staff cannot approve yet
    await t.client.login(ids.staff)
    expect((await t.client.post(`/api/v1/feedback/${issue.uuid}/actions/`, { action: 'approve' })).status).toBe(404)

    // CEO grants review_feedback to staff
    await t.client.login(ids.ceo)
    const gr = await t.client.post(G, { employee_uuid: staffEmp.uuid, code: REVIEW_FEEDBACK, expires_on: vnDate(1), note: 'Duyệt giúp' })
    expect(gr.status, gr.text).toBe(201)
    expect(gr.json.status).toBe('active')
    expect(gr.json.expires_on).toBe(vnDate(1))

    // Next request: staff can approve, receives new-feedback notification, and matches explicit_permission_sql
    await t.client.login(ids.staff)
    expect((await t.client.post(`/api/v1/feedback/${issue.uuid}/actions/`, { action: 'approve' })).status).toBe(200)
    expect(await t.run(() => employees_with_permission(REVIEW_FEEDBACK))).toContain(staffEmp.uuid)
    const hasSql = (await t.db.query(`SELECT 1 FROM auth_user u WHERE u.id = $1 AND ${explicit_permission_sql('u.id', '$2')}`, [ids.staff, REVIEW_FEEDBACK])).rows.length
    expect(hasSql).toBe(1)

    await t.client.login(ids.leader)
    await t.client.post('/api/v1/feedback/', { kind: 'improvement', title: 'Góp ý 2', body: 'Body 2' })
    const notifs = (await t.db.query('SELECT 1 FROM dashboard_domain_notification WHERE recipient_id = $1 AND target_type = $2', [staffEmp.uuid, 'feedback'])).rows
    expect(notifs.length).toBeGreaterThanOrEqual(1)

    // Revoke -> loses permission and notification eligibility immediately; revoking again -> 409
    await t.client.login(ids.ceo)
    const rev = await t.client.post(`${G}${gr.json.uuid}/revoke/`, {})
    expect(rev.status).toBe(200)
    expect(rev.json.status).toBe('revoked')
    expect((await t.client.post(`${G}${gr.json.uuid}/revoke/`, {})).status).toBe(409)

    await t.client.login(ids.staff)
    const issue3 = (await t.client.post('/api/v1/feedback/', { kind: 'bug', title: 'Test 3', body: 'Body' })).json
    expect((await t.client.post(`/api/v1/feedback/${issue3.uuid}/actions/`, { action: 'approve' })).status).toBe(403)
    expect(await t.run(() => employees_with_permission(REVIEW_FEEDBACK))).not.toContain(staffEmp.uuid)

    // Expired grant is inactive
    await t.client.login(ids.ceo)
    const gr2 = await t.client.post(G, { employee_uuid: staffEmp.uuid, code: REVIEW_FEEDBACK })
    expect(gr2.status).toBe(201)
    await t.db.query('UPDATE people_domain_permissiongrant SET expires_at = now() - interval \'1 minute\' WHERE uuid = $1', [gr2.json.uuid])
    await t.client.login(ids.staff)
    expect((await t.client.post(`/api/v1/feedback/${issue3.uuid}/actions/`, { action: 'approve' })).status).toBe(403)
    expect(leaderEmp.uuid).toBeTruthy()
  })

  it('enforces validation and permission error codes (400, 403, 404, 409)', async () => {
    const staffEmp = await emp(ids.staff)
    const ceoEmp = await emp(ids.ceo)

    // Staff cannot view or create grants
    await t.client.login(ids.staff)
    expect((await t.client.get(G)).status).toBe(403)
    expect((await t.client.post(G, { employee_uuid: staffEmp.uuid, code: REVIEW_FEEDBACK })).status).toBe(403)

    // CEO cannot self-grant (403)
    await t.client.login(ids.ceo)
    expect((await t.client.post(G, { employee_uuid: ceoEmp.uuid, code: REVIEW_FEEDBACK })).status).toBe(403)

    // Unknown code, past expires_on, terminated employee, duplicate active grant -> 400
    expect((await t.client.post(G, { employee_uuid: staffEmp.uuid, code: 'bad.perm' })).status).toBe(400)
    expect((await t.client.post(G, { employee_uuid: staffEmp.uuid, code: REVIEW_FEEDBACK, expires_on: vnDate(-1) })).status).toBe(400)
    const termUid = await makeUser(t.db, { username: 'term1', groups: ['People Staff'] })
    const termEmp = await makeEmployee(t.db, { code: 'TRM1', userId: termUid, status: 'terminated' })
    expect((await t.client.post(G, { employee_uuid: termEmp, code: REVIEW_FEEDBACK })).status).toBe(400)

    expect((await t.client.post(G, { employee_uuid: staffEmp.uuid, code: REVIEW_FEEDBACK })).status).toBe(201)
    expect((await t.client.post(G, { employee_uuid: staffEmp.uuid, code: REVIEW_FEEDBACK })).status).toBe(400)

    // Missing grant -> 404
    expect((await t.client.post(`${G}00000000-0000-4000-8000-000000000000/revoke/`, {})).status).toBe(404)

    // Sensitive permission without assign_sensitive_role -> 403
    const leaderEmp = await emp(ids.leader)
    await t.client.post(G, { employee_uuid: leaderEmp.uuid, code: MANAGE_ACCESS })
    await t.client.login(ids.leader)
    expect((await t.client.post(G, { employee_uuid: staffEmp.uuid, code: 'people_domain.view_hr_detail' })).status).toBe(403)
  })

  it('protects sensitive-grant holders, excludes grants from ensure_someone_manages, and auto-revokes on terminate/handover while pause suspends temporarily', async () => {
    const staffEmp = await emp(ids.staff)
    const ceoEmp = await emp(ids.ceo)

    await t.client.login(ids.ceo)
    const gSens = await t.client.post(G, { employee_uuid: staffEmp.uuid, code: 'people_domain.view_hr_detail' })
    expect(gSens.status).toBe(201)
    expect(await t.run(async () => is_protected_person(await emp(ids.staff)))).toBe(true)

    // Personal manage_people_access does NOT allow removing/pausing the last role-based manager
    await t.client.post(G, { employee_uuid: staffEmp.uuid, code: MANAGE_ACCESS })
    const suId = await makeUser(t.db, { username: 'su1', superuser: true })
    await makeEmployee(t.db, { code: 'SU1', userId: suId })
    await t.client.login(suId)
    const pauseCeo = await t.client.post(`/api/v1/people/employees/${ceoEmp.uuid}/employment/`, { command: 'pause', expected_version: ceoEmp.version, note: 'test' })
    expect(pauseCeo.status).toBe(400)
    await t.client.login(ids.ceo)

    // Pause suspends validity; reactivate restores it
    const pRes = await t.client.post(`/api/v1/people/employees/${staffEmp.uuid}/employment/`, { command: 'pause', expected_version: staffEmp.version, note: 'test' })
    expect(pRes.status, pRes.text).toBe(200)
    expect(await t.run(() => employees_with_permission(MANAGE_ACCESS))).not.toContain(staffEmp.uuid)
    const rRes = await t.client.post(`/api/v1/people/employees/${staffEmp.uuid}/employment/`, { command: 'reactivate', expected_version: pRes.json.version, note: 'test' })
    expect(rRes.status, rRes.text).toBe(200)
    expect(await t.run(() => employees_with_permission(MANAGE_ACCESS))).toContain(staffEmp.uuid)

    // Terminate auto-revokes; reactivate does NOT restore
    const tRes = await t.client.post(`/api/v1/people/employees/${staffEmp.uuid}/employment/`, { command: 'terminate', expected_version: rRes.json.version, note: 'test' })
    expect(tRes.status, tRes.text).toBe(200)
    const rows = (await t.db.query<{ revoked_at: string | null }>('SELECT revoked_at FROM people_domain_permissiongrant WHERE employee_id = $1', [staffEmp.uuid])).rows
    expect(rows.every(r => r.revoked_at !== null)).toBe(true)
    const termAudits = (await t.db.query<{ changes: any }>(
      `SELECT changes FROM people_domain_auditevent WHERE action = 'people.access.grant_revoked' AND target_uuid = $1`, [staffEmp.uuid],
    )).rows
    expect(termAudits).toHaveLength(2)
    expect(termAudits.map(a => a.changes.code).sort()).toEqual(['people_domain.manage_people_access', 'people_domain.view_hr_detail'])
    const r2Res = await t.client.post(`/api/v1/people/employees/${staffEmp.uuid}/employment/`, { command: 'reactivate', expected_version: tRes.json.version, note: 'test' })
    expect(r2Res.status, r2Res.text).toBe(200)
    expect(await t.run(() => employees_with_permission(MANAGE_ACCESS))).not.toContain(staffEmp.uuid)

    // Handover also auto-revokes any grant on the outgoing terminated employee
    const outUid = await makeUser(t.db, { username: 'out1', groups: ['People Staff'] })
    const outEmp = await makeEmployee(t.db, { code: 'OUT1', userId: outUid, status: 'official' })
    expect((await t.client.post(G, { employee_uuid: outEmp, code: REVIEW_FEEDBACK })).status).toBe(201)
    const outTerm = await t.client.post(`/api/v1/people/employees/${outEmp}/employment/`, { command: 'terminate', expected_version: 1, note: 'test' })
    expect(outTerm.status, outTerm.text).toBe(200)
    // Re-open grant row to verify handover itself revokes it
    await t.db.query(`UPDATE people_domain_permissiongrant SET revoked_at = NULL WHERE employee_id = $1`, [outEmp])
    const ho = await t.client.post(`/api/v1/people/employees/${outEmp}/account/handover/`, {
      employee_code: 'MRE999', display_name: 'New Person', ended_on: vnDate(0), joined_on: vnDate(0), expected_version: outTerm.json.version, note: 'Bàn giao',
    })
    expect(ho.status, ho.text).toBe(201)
    const hoGrants = (await t.db.query<{ revoked_at: string | null }>('SELECT revoked_at FROM people_domain_permissiongrant WHERE employee_id = $1', [outEmp])).rows
    expect(hoGrants.every(r => r.revoked_at !== null)).toBe(true)
    const hoAudits = (await t.db.query<{ changes: any }>(
      `SELECT changes FROM people_domain_auditevent WHERE action = 'people.access.grant_revoked' AND target_uuid = $1`, [outEmp],
    )).rows
    expect(hoAudits).toHaveLength(2)
    expect(hoAudits[1].changes).toEqual({ employee_uuid: outEmp, code: REVIEW_FEEDBACK, expires_on: null })
  })

  it('allows Tech job title only for EDU team, grants handle_feedback, and erp-tech-title.sql is safe on empty or adopted role matrix', async () => {
    const eduTeam = await makeTeam(t.db, { code: 'EDU', name: 'Team EDU' })
    const otherTeam = await makeTeam(t.db, { code: 'MKT', name: 'Team MKT' })
    const uEdu = await makeUser(t.db, { username: 'edutech', groups: ['People Staff'] })
    const eEdu = await makeEmployee(t.db, { code: 'EDU01', userId: uEdu, teamId: eduTeam })
    const uOther = await makeUser(t.db, { username: 'mkt1', groups: ['People Staff'] })
    const eOther = await makeEmployee(t.db, { code: 'MKT01', userId: uOther, teamId: otherTeam })

    expect(await t.run(async () => job_title_options(await emp(uEdu)))).toContain(TECH)
    expect(await t.run(async () => job_title_options(await emp(uOther)))).not.toContain(TECH)

    await t.client.login(ids.ceo)
    expect((await t.client.patch(`/api/v1/people/employees/${eOther}/`, { job_title: TECH, expected_version: 1 })).status).toBe(400)
    const ok = await t.client.patch(`/api/v1/people/employees/${eEdu}/`, { job_title: TECH, expected_version: 1 })
    expect(ok.status, ok.text).toBe(200)
    expect(await t.run(() => employees_with_permission(HANDLE_FEEDBACK))).toContain(eEdu)

    // erp-tech-title.sql on empty people_domain_role does NOT create any role; on adopted DB runs twice safely
    const sql = (f: string) => readFileSync(SCHEMA + f, 'utf8')
    const emptyDb = await pgliteDb([sql('erp.sql'), sql('erp-reference.sql'), sql('erp-role-matrix.sql'), sql('erp-feedback.sql'), sql('erp-feedback-reopen-request.sql'), sql('erp-tech-title.sql'), sql('erp-tech-title.sql')])
    expect((await emptyDb.query('SELECT 1 FROM people_domain_role')).rows).toHaveLength(0)

    const adoptedDb = await pgliteDb([
      sql('erp.sql'), sql('erp-reference.sql'), sql('erp-role-matrix.sql'), sql('erp-second-team-career.sql'), sql('erp-feedback.sql'), sql('erp-feedback-reopen-request.sql'),
      `INSERT INTO auth_group (name) VALUES ('Role · Admin');
       INSERT INTO people_domain_role (key, label, kind, match_value, group_id, position)
       SELECT 'extra:admin', 'Admin', 'extra', NULL, id, 0 FROM auth_group WHERE name = 'Role · Admin';`,
      sql('erp-tech-title.sql'),
      sql('erp-tech-title.sql'),
    ])
    const techRole = (await adoptedDb.query<{ position: number }>(`SELECT position FROM people_domain_role WHERE key = 'title:Tech'`)).rows
    expect(techRole).toHaveLength(1)
    expect(techRole[0].position).toBe(0)
  })
})
