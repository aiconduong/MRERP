// Port of crm_domain/test_ranking_sync.py. PublicationTests.test_months_idempotency_and_rollback lives in
// report_publication.test.ts (record_publication); the rest is here.
// override_settings(RANKING_SYNC_KEYS=...) -> CRM config `RANKING_SYNC_KEYS`; APP_ENV='production' -> config APP_ENV;
// caches['security'] -> config `securityCache`. patch('crm_domain.ranking_sync.ranking') -> mocked module.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type App, memoryCache } from '@mrerp/core'
import { type CrmTestApp, crmTestApp } from '../platform/testing.js'
import { context } from './crm_sales_testing.js'

const reader = vi.hoisted(() => ({ fake: null as null | ((params: any, ctx: any) => any), calls: [] as any[][] }))
vi.mock('./rewards_leaderboard.js', async importOriginal => {
  const real: any = await importOriginal()
  return {
    ...real,
    ranking: async (params: any, ctx: any) => {
      reader.calls.push([params, ctx])
      return reader.fake ? reader.fake(params, ctx) : real.ranking(params, ctx)
    },
  }
})

const { PATH, RankingSyncView } = await import('./ranking_sync.js')

function register(app: App) {
  app.mount('/api/v1/crm/ranking-sync/', RankingSyncView)
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')

describe('PublicationTests', () => {
  it('test_sheet_commit_emits_once_but_preview_does_not', async () => {
    const t = await crmTestApp([])
    const { preview_sheet, commit_sheet } = await import('./sheet_metrics.js')
    const ctx = context()
    const data = {
      kind: 'sheet_metrics', team_uuid: ctx.teams[0].uuid, from: '2026-10-01', to: '2026-10-01',
      orders_tsv: 'Ngày\tMã nhân sự\tDoanh số\n01/10\tNV001\t100',
      costs_tsv: 'Ngày\tMã nhân sự\tCPQC\n01/10\tNV001\t20',
    }
    await t.run(async () => {
      await t.db.query('INSERT INTO crm_domain_writelock (id) VALUES (1) ON CONFLICT DO NOTHING')
      const preview: any = await preview_sheet(data, ctx)
      expect(Number((await t.db.query('SELECT count(*)::int AS n FROM crm_domain_reportpublication')).rows[0].n)).toBe(0)
      await commit_sheet(preview.uuid, { version: preview.version, complete: true }, ctx)
      expect((await t.db.query('SELECT month FROM crm_domain_reportpublication')).rows.map(r => r.month)).toEqual(['2026-10'])
    })
  })
})

describe('ServiceReadTests', () => {
  let t: CrmTestApp
  let privateKey: any

  beforeEach(async () => {
    t = await crmTestApp([register])
    reader.fake = null
    reader.calls = []
    const pair = generateKeyPairSync('ed25519')
    privateKey = pair.privateKey
    const dir = mkdtempSync(join(tmpdir(), 'ranking-sync-'))
    const path = join(dir, 'public.json')
    writeFileSync(path, JSON.stringify({ public_keys: { fixture: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() } }))
    ;(t.config as any).RANKING_SYNC_KEYS = path
  })

  function token(raw: Buffer, changes: Record<string, unknown> = {}) {
    const n = Math.floor(Date.now() / 1000) - 2
    const claims = {
      iss: 'mrerp-ranking-sync', aud: 'mrecrm-ranking-sync', iat: n, exp: n + 30,
      scope: 'ranking:read', method: 'POST', target: PATH, body_sha256: createHash('sha256').update(raw).digest('hex'), ...changes,
    }
    const head = b64({ alg: 'EdDSA', kid: 'fixture', typ: 'JWT' }) + '.' + b64(claims)
    return head + '.' + sign(null, Buffer.from(head), privateKey).toString('base64url')
  }

  function call(payload: unknown, changes: Record<string, unknown> | null = null, raw_override: Buffer | null = null, path: string = PATH) {
    const raw = Buffer.from(JSON.stringify(payload))
    return t.request('POST', path, (raw_override ?? raw).toString(), { 'content-type': 'application/json', authorization: 'Bearer ' + token(raw, changes ?? {}) })
  }

  it('test_production_nonce_required_and_not_reusable', async () => {
    ;(t.config as any).APP_ENV = 'production'
    ;(t.config as any).securityCache = memoryCache()
    expect((await call({ action: 'changes' })).status).toBe(401)
    expect((await call({ action: 'changes' }, { jti: 'test-once' })).status).toBe(200)
    expect((await call({ action: 'changes' }, { jti: 'test-once' })).status).toBe(401)
    ;(t.config as any).securityCache = { add: async () => { throw new Error('ConnectionError') } }
    expect((await call({ action: 'changes' }, { jti: 'outage' })).status).toBe(401)
  })

  it('test_events_paginated_and_read_only', async () => {
    for (let i = 0; i < 105; i++) {
      await t.db.query('INSERT INTO crm_domain_reportpublication (key, month, created_at) VALUES ($1, $2, now())', [String(i), '2026-10'])
    }
    expect((await call({ action: 'changes' })).json.events).toEqual([])
    await t.db.query(`UPDATE crm_domain_reportpublication SET created_at = now() - interval '31 seconds'`)
    const first = await call({ action: 'changes' })
    expect(first.status).toBe(200)
    expect(first.json.events.length).toBe(100)
    const second = await call({ action: 'changes', after: first.json.cursor })
    expect(second.json.events.length).toBe(5)
    expect(new Set(Object.keys(first.json))).toEqual(new Set(['events', 'cursor']))
    expect(new Set(Object.keys(first.json.events[0]))).toEqual(new Set(['id', 'month']))
  })

  it('test_auth_fail_closed_expired_wrong_scope_body_and_path', async () => {
    const raw = '{"action":"changes"}'
    expect((await t.request('POST', PATH, raw, { 'content-type': 'application/json' })).status).toBe(401)
    for (const changes of [{ exp: 1 }, { scope: 'orders:read' }, { aud: 'other' }, { iss: 'other' }, { method: 'GET' }, { target: '/other/' }, { exp: Math.floor(Date.now() / 1000) + 120 }]) {
      expect((await call({ action: 'changes' }, changes)).status, JSON.stringify(changes)).toBe(401)
    }
    expect((await call({ action: 'changes' }, null, Buffer.from('{"action":"ranking"}'))).status).toBe(401)
    expect((await call({ action: 'changes' }, null, null, PATH + '?extra=1')).status).toBe(401)
    expect((await call({ action: 'changes' }, null, null, '/api/v1/crm/orders/')).status).not.toBe(200)
  })

  it('test_ranking_uses_only_projection_and_fixed_source', async () => {
    const ctx = context()
    reader.fake = () => ({ results: [] })
    const response = await call({ action: 'ranking', month: '2026-10', teams: ctx.teams, employees: ctx.employees })
    expect(response.status, response.text).toBe(200)
    expect(new Set(Object.keys(response.json))).toEqual(new Set(['revenue', 'profit', 'ratio']))
    expect(reader.calls.length).toBe(3)
    expect(reader.calls.every(([p, c]) => p.report_source === 'facebook_sheet' && c.role === 'rewards_reader')).toBe(true)
    expect((await call({ action: 'ranking', month: '2026-99' })).status).toBe(400)
    expect((await call({ action: 'ranking', month: '2026-10' })).status).toBe(400)
  })
})
