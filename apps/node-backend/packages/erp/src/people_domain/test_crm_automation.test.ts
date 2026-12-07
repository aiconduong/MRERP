// Port of people_domain/test_crm_automation.py (AutomationTests): Ed25519 request-bound JWT, purpose-limited context.
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { b64Encode, type App, type Db } from '@mrerp/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp, makeEmployee, makeLeader, makeTeam, makeUser } from '../platform/testing.js'
import { AutomationContextView, PATH } from './crm_automation.js'

const register = (app: App) => app.mount('/api/v1/integrations/crm/automation-context/', AutomationContextView)

async function seedDemo(db: Db) {
  const alpha = await makeTeam(db, { code: 'ALPHA', name: 'Alpha' })
  const beta = await makeTeam(db, { code: 'BETA', name: 'Beta' })
  const demos: [string, string, string, string, string | null][] = [
    ['ceo.demo', 'CEO01', 'ceo', 'People CEO', null],
    ['hr.demo', 'HRA01', 'staff', 'People HR', null],
    ['leader.demo', 'LDR01', 'leader', 'People Leader', alpha],
    ['staff.demo', 'STF01', 'staff', 'People Staff', alpha],
    ['other.demo', 'OTH01', 'staff', 'People Staff', beta],
  ]
  const users: Record<string, number> = {}, employees: Record<string, string> = {}
  for (const [username, code, rank, group, team] of demos) {
    users[username] = await makeUser(db, { username, groups: [group] })
    employees[username] = await makeEmployee(db, { code, userId: users[username], name: username, rank, teamId: team, status: 'official' })
  }
  await makeEmployee(db, { code: 'TRY-ALPHA-01', name: 'Probation', teamId: alpha, status: 'probation' })
  await makeLeader(db, alpha, employees['leader.demo'])
  return { alpha, beta, users, employees }
}

describe('AutomationTests', () => {
  let t: TestApp
  let s: Awaited<ReturnType<typeof seedDemo>>
  let key: KeyObject
  let dir: string
  let body: Record<string, string>
  beforeEach(async () => {
    const pair = generateKeyPairSync('ed25519')
    key = pair.privateKey
    dir = mkdtempSync(join(tmpdir(), 'crm-automation-'))
    const target = join(dir, 'public.json')
    writeFileSync(target, JSON.stringify({ public_keys: { test: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() } }))
    t = await erpTestApp([register], { config: { extra: { CRM_AUTOMATION_KEYS: target } } })
    s = await seedDemo(t.db)
    await t.db.query(`INSERT INTO people_domain_crmaccessgrant (created_at, updated_at, role, version, employee_id) VALUES (now(), now(), 'leader', 1, $1)`, [s.employees['leader.demo']])
    body = { employee_uuid: s.employees['leader.demo'], team_uuid: s.alpha }
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function send(claims: Record<string, unknown> = {}, payloadBody?: Record<string, string>) {
    const raw = Buffer.from(JSON.stringify(payloadBody ?? body))
    const now = Math.floor(Date.now() / 1000) - 1
    const payload = {
      iss: 'mrecrm-automation', aud: 'mrerp-automation-context', iat: now, exp: now + 30,
      scope: 'crm:automation-context', method: 'POST', target: PATH, body_sha256: createHash('sha256').update(raw).digest('hex'), ...claims,
    }
    const h = b64Encode(Buffer.from(JSON.stringify({ alg: 'EdDSA', kid: 'test', typ: 'JWT' })))
    const p = b64Encode(Buffer.from(JSON.stringify(payload)))
    const token = `${h}.${p}.${b64Encode(sign(null, Buffer.from(`${h}.${p}`), key))}`
    return t.client.post(PATH, raw, { 'content-type': 'application/json', authorization: 'Bearer ' + token })
  }

  it('test_valid_context_and_redaction', async () => {
    const r = await send()
    expect(r.status).toBe(200)
    expect(r.headers['cache-control']).toBe('no-store')
    expect(new Set(r.json.teams.map((x: any) => x.uuid))).toEqual(new Set([body.team_uuid]))
    for (const employee of r.json.employees) {
      // The Python test predates ADR-0087/0121; production also sends ads_code and market.
      expect(new Set(Object.keys(employee))).toEqual(new Set(['uuid', 'code', 'ads_code', 'name', 'team_uuid', 'webcake_eligible', 'job_title', 'market', 'rank']))
      expect(typeof employee.webcake_eligible).toBe('boolean')
    }
  })

  it('test_bad_signature_claims_and_missing_auth', async () => {
    const missing = await t.client.post(PATH, body)
    expect(missing.status).toBe(401)
    expect(missing.json.code).toBe('authentication_failed')
    expect(missing.json.detail).toBe('Kênh chạy nền không hợp lệ.')
    expect(missing.headers['www-authenticate']).toBe('Bearer')
    const now = Math.floor(Date.now() / 1000)
    for (const claims of [{ scope: 'ranking:read' }, { target: '/wrong/' }, { method: 'GET' }, { body_sha256: 'bad' }, { exp: now - 60 }, { exp: now + 300 }]) {
      expect((await send(claims)).status, JSON.stringify(claims)).toBe(401)
    }
  })

  it('test_revoked_locked_terminated_and_wrong_team', async () => {
    expect((await send({}, { ...body, team_uuid: s.beta })).status).toBe(403)
    await t.db.query('UPDATE auth_user SET is_active = false WHERE id = $1', [s.users['leader.demo']])
    expect((await send()).status).toBe(403)
    await t.db.query('UPDATE auth_user SET is_active = true WHERE id = $1', [s.users['leader.demo']])
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'terminated' WHERE uuid = $1`, [s.employees['leader.demo']])
    expect((await send()).status).toBe(403)
    await t.db.query(`UPDATE people_domain_employee SET employment_status = 'official' WHERE uuid = $1`, [s.employees['leader.demo']])
    await t.db.query(`UPDATE people_domain_crmaccessgrant SET role = '' WHERE employee_id = $1`, [s.employees['leader.demo']])
    expect((await send()).status).toBe(403)
  })

  it('extra body keys and a foreign signing key are refused', async () => {
    expect((await send({}, { ...body, extra: 'x' })).status).toBe(403)
    const other = generateKeyPairSync('ed25519').privateKey
    key = other
    expect((await send()).status).toBe(401)
  })
})
