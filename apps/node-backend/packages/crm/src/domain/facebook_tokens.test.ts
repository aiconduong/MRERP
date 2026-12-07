// facebook_tokens.py (ADR-0124) has no Python tests in the prod image; these walk the several-token flow of
// facebook_configuration through the view: + Thêm token, Token 2 listing, removing Token 1 (promotion).
import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, permissionDenied, validationError } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { create } from './models.js'

vi.mock('./campaigns.js', async (actual) => ({
  // CampaignView.initial / Cache-Control stay real (facebook_configuration uses them like `class ...(CampaignView)`).
  campaign_initial: (await actual<typeof import('./campaigns.js')>()).campaign_initial,
  campaignAuthenticate: (await actual<typeof import('./campaigns.js')>()).campaignAuthenticate,
  allowed_team: (ctx: any, value: unknown) => {
    const v = String(value)
    if (!/^[0-9a-f-]{36}$/.test(v)) throw validationError('UUID không hợp lệ.')
    if (!ctx.teams.some((t: any) => t.uuid === v)) throw permissionDenied('Team ngoài phạm vi được cấp.')
    return v
  },
  cooldown: async () => null,
}))
vi.mock('./campaign_source.js', () => ({
  _manager: (ctx: any, team: string) => ctx.role === 'ceo' || (ctx.role === 'leader' && (!ctx.team_read_access || (ctx.write_teams ?? ctx.teams).some((t: any) => t.uuid === team))),
}))
vi.mock('./team_cost_setup.js', () => ({ ensure: async () => {} }))

const { FacebookConfigurationView } = await import('./facebook_configuration.js')
const { duplicate_of, label, slots, team_revisions } = await import('./facebook_tokens.js')

const URL_ = '/api/v1/crm/facebook/configuration/'
const envelope = { nonce: 'abc', key: 'YWJj', iv: 'YWJj', ciphertext: 'YWJj' }

describe('several Facebook tokens per Team (ADR-0124)', () => {
  let t: CrmTestApp
  let ctx: Record<string, any>
  let team: string
  let connection: any
  let reader: (operation: string, body: any) => any
  let ops: [string, any][]

  beforeEach(async () => {
    t = await crmTestApp([(app: App) => app.mount(URL_, FacebookConfigurationView)])
    t.rt.now = () => new Date('2026-12-15T05:00:00Z')
    team = randomUUID()
    const teams = [{ uuid: team, code: 'T01', name: 'Team' }]
    ctx = { role: 'leader', employee_uuid: randomUUID(), team_uuid: team, teams, write_teams: teams, employees: [] }
    t.config.transport = async () => ({ status: 200, body: structuredClone(ctx) })
    ops = []
    t.rt.fetch = (async (url: any, init: any) => {
      const operation = String(url).split('/configuration/')[1]
      const body = JSON.parse(init.body)
      ops.push([operation, body])
      return new Response(JSON.stringify(reader(operation, body)), { status: 200 })
    }) as typeof fetch
    connection = await t.run(() => create('CampaignConnection', { team_uuid: team, source_id: 'team-0123456789ab', source_revision: 'a'.repeat(64) }))
    await t.run(() => create('CampaignAccount', { connection_id: connection.uuid, account_id: 'act_1', name: 'One', currency: 'USD', timezone: 'Asia/Manila' }))
  })

  const post = (body: Record<string, unknown>) => t.request('POST', URL_, { team, ...body })
  const accounts = async () => (await t.db.query('SELECT account_id, available, token_id FROM crm_domain_campaignaccount ORDER BY account_id')).rows

  it('adds Token 2, lists it, then promotes it when Token 1 is removed', async () => {
    reader = (operation, body) => {
      if (operation === 'challenge') return { nonce: 'n', public_key: 'k', revision: '0'.repeat(64) }
      if (operation === 'rotate') return { configured: true, revision: 'b'.repeat(64), source: body.source, accounts: [
        { id: 'act_1', name: 'One', currency: 'USD', timezone_name: 'Asia/Manila' }, { id: 'act_2', name: 'Two', currency: 'USD', timezone_name: 'Asia/Manila' }] }
      if (operation === 'status' && !body.source) return { configured: true, revision: 'c'.repeat(64) }
      if (operation === 'status') return { configured: true, revision: 'b'.repeat(64), source: body.source, previous: { configured: false } }
      return { configured: false, revision: '0'.repeat(64) }
    }
    const challenge = await post({ action: 'challenge', mode: 'add' })
    expect(challenge.status).toBe(200)
    const source = challenge.json.source
    expect(source).toMatch(/^team-[a-f0-9]{12}$/)
    expect(challenge.json.actor).toBe(ctx.employee_uuid)

    const added = await post({ action: 'rotate', envelope, source })
    expect(added.status).toBe(200)
    expect(added.json).toEqual({ configured: true, revision: 'b'.repeat(64), source: 'own', token: expect.any(String), accounts: { added: 1, removed: 0, kept: 0 } })
    const token = added.json.token
    expect(await accounts()).toEqual([{ account_id: 'act_1', available: true, token_id: null }, { account_id: 'act_2', available: true, token_id: token }])
    expect(ops.find(([op]) => op === 'rotate')![1]).toEqual({ actor: ctx.employee_uuid, envelope, accounts: [], source })

    const screen = await t.request('GET', `${URL_}?team=${team}`)
    expect(screen.json.tokens).toEqual([{ id: token, label: 'Token 2', fingerprint: 'bbbbbbbb', previous: null, can_restore: false, can_configure: true, can_remove: true }])
    expect(screen.json.can_add).toBe(true)

    // Same token twice is refused and its new reader file removed.
    const twice = await post({ action: 'rotate', envelope, source: 'team-abcdefabcdef' })
    expect(twice.json).toEqual({ detail: 'Token này đã có ở Token 2.' })
    expect(ops.at(-1)).toEqual(['remove', { actor: ctx.employee_uuid, source: 'team-abcdefabcdef' }])

    const removed = await post({ action: 'remove' })
    expect(removed.json).toEqual({ configured: true, removed: true, promoted: true, source: 'own', accounts: { moved: 1, retired: 0 } })
    const after = (await t.db.query('SELECT * FROM crm_domain_campaignconnection WHERE uuid = $1', [connection.uuid])).rows[0]
    expect([after.source_id, after.source_revision, after.listed]).toEqual([source, 'b'.repeat(64), ['act_1', 'act_2']])
    expect(await accounts()).toEqual([{ account_id: 'act_1', available: true, token_id: null }, { account_id: 'act_2', available: true, token_id: null }])
    expect(Number((await t.db.query('SELECT count(*)::int AS n FROM crm_domain_campaigntoken')).rows[0].n)).toBe(0)
    const actions = (await t.db.query('SELECT action FROM crm_domain_audit ORDER BY created_at, action')).rows.map((r: any) => r.action)
    expect(actions).toContain('facebook_token_added')
    expect(actions).toContain('facebook_token_promoted')
  })

  it('slot helpers number tokens and find duplicates', async () => {
    const tok = await t.run(() => create('CampaignToken', { connection_id: connection.uuid, source_id: 'team-aaaaaaaaaaaa', source_revision: 'a'.repeat(64) }))
    await t.run(async () => {
      expect((await slots(connection)).map(s => s.id)).toEqual([null, tok.uuid])
      expect(await label(connection, tok)).toBe('Token 2')
      expect(await label(connection, null)).toBe('Token 1')
      expect((await duplicate_of(connection, 'a'.repeat(64), null))!.id).toBe(tok.uuid)
      expect((await duplicate_of(connection, 'a'.repeat(64)))!.id).toBe(null)
      expect(await team_revisions(connection)).toEqual(['a'.repeat(64)])
    })
  })
})
