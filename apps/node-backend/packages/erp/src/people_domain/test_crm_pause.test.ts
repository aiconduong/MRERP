// ADR-0166: Tạm dừng CRM. Everyone but CEO and the admin login is refused by the server; background readers are not.
import { authUser, userById } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { CRMContextView, crm_context } from './crm_bridge.js'
import { register } from './urls.js'

const URL = '/api/v1/people/crm-pause/', CRM = '/api/v1/integrations/crm/context/'

describe('CRMPause', () => {
  let t: TestApp
  const ids: Record<string, number> = {}
  const as = async (name: string) => { await t.client.login(ids[name]) }

  beforeEach(async () => {
    t = await erpTestApp([register, app => app.mount(CRM, CRMContextView)], { config: { extra: { MRERP_CRM_TEAM_READ_ACCESS: 'true' } } })
    const team = await makeTeam(t.db, { code: 'ALPHA', name: 'Alpha' })
    for (const [name, rank, group] of [['ceo', 'ceo', 'People CEO'], ['hr', 'staff', 'People HR'], ['leader', 'leader', 'People Leader'], ['staff', 'staff', 'People Staff'], ['admin', 'staff', 'People Staff']] as const) {
      ids[name] = await makeUser(t.db, { username: `${name}.demo`, groups: [group] })
      const e = await makeEmployee(t.db, { code: name.toUpperCase(), userId: ids[name], name, rank, teamId: name === 'admin' ? null : team, status: 'official' })
      if (name === 'leader') await makeLeader(t.db, team, e)
    }
    await t.db.query('UPDATE auth_user SET is_superuser = true WHERE id = $1', [ids.admin])
  })
  const pause = async (paused: boolean, by = 'ceo') => { await as(by); return t.client.post(URL, { paused }) }

  it('CRM is open until someone pauses it', async () => {
    await as('staff')
    expect((await t.client.get(URL)).json).toMatchObject({ paused: false, blocked: false })
    expect((await t.client.get(CRM)).status).toBe(200)
  })

  it('a pause refuses everyone but CEO and Admin, and opening lets them back in', async () => {
    expect((await pause(true)).status).toBe(200)
    for (const name of ['hr', 'leader', 'staff']) {
      await as(name)
      expect((await t.client.get(URL)).json, name).toMatchObject({ paused: true, blocked: true })
      const r = await t.client.get(CRM)
      expect(r.status, name).toBe(403)
      expect(r.json).toMatchObject({ detail: 'CRM tạm khóa', code: 'crm_paused' })
      expect((await t.client.post(CRM, {})).status, name).toBe(403)
    }
    for (const name of ['ceo', 'admin']) {
      await as(name)
      expect((await t.client.get(URL)).json, name).toMatchObject({ paused: true, blocked: false })
      expect((await t.client.get(CRM)).status, name).toBe(200)
    }
    expect((await pause(false, 'admin')).json).toMatchObject({ paused: false })
    await as('staff')
    expect((await t.client.get(CRM)).status).toBe(200)
  })

  it('only someone who manages access may pause; a non-boolean is refused', async () => {
    for (const name of ['hr', 'leader', 'staff']) expect((await pause(true, name)).status, name).toBe(403)
    await as('ceo')
    expect((await t.client.post(URL, { paused: 'yes' })).status).toBe(400)
    expect((await t.client.get(URL)).json.paused).toBe(false)
  })

  it('every real change is audited once and names who did it', async () => {
    await pause(true); await pause(true); await pause(false)
    const rows = (await t.db.query(`SELECT action, changes FROM people_domain_auditevent WHERE action LIKE 'people.crm_access.%' ORDER BY created_at`)).rows
    expect(rows.map(r => r.action)).toEqual(['people.crm_access.paused', 'people.crm_access.resumed'])
    expect((await t.client.get(URL)).json.changed_by).toBe('ceo')
    await as('staff')
    expect((await t.client.get(URL)).json.changed_by).toBeUndefined()
  })

  it('the context background readers use is not paused', async () => {
    await pause(true)
    const c = await t.run(async () => crm_context(await authUser(t.db, (await userById(t.db, ids.leader))!)))
    expect((c.teams as unknown[]).length).toBe(1)
  })
})
