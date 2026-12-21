// Port of test_identity_cookies.py and test_identity_scopes.py (fetch_context against a stubbed ERP).
import { ApiError } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import type { CrmConfig } from '../platform/identity.js'
import { fetch_context, isIdentityUnavailable } from './identity.js'

type Answer = { status: number; body: any } | Error
function request(method: string, cookie: string, answer: Answer, over: Partial<CrmConfig> = {}, headers: Record<string, string> = {}) {
  const calls: { url: string; method: string; headers: Record<string, string> }[] = []
  const config: CrmConfig = {
    env: 'test', contextUrl: 'http://erp/api/v1/integrations/crm/context/', mrerpSessionCookieName: 'sessionid',
    mrerpCsrfCookieName: 'csrftoken', bridgeSigningConfigPath: '', contextEnrichers: [], extra: {},
    transport: async (url, init) => { calls.push({ url, ...init }); if (answer instanceof Error) throw answer; return structuredClone(answer) },
    ...over,
  }
  const ctx: any = { method: method.toUpperCase(), path: '/api/v1/crm/orders/', headers: { cookie, ...headers }, state: { crm: config } }
  return { ctx, calls }
}
const ok = (body: any) => ({ status: 200, body })

async function rejects(p: Promise<unknown>): Promise<ApiError> {
  try { await p } catch (e) { expect(e).toBeInstanceOf(ApiError); return e as ApiError }
  throw new Error('did not raise')
}

describe('PilotCookieTests', () => {
  it('test_bridge_forwards_only_configured_pilot_cookies', async () => {
    const { ctx, calls } = request('post', 'sessionid=debug; csrftoken=debug; mrerp_pilot_session=pilot; mrerp_pilot_csrf=csrf',
      ok({ role: 'ceo', employee_uuid: 'fake', teams: [], employees: [] }),
      { mrerpSessionCookieName: 'mrerp_pilot_session', mrerpCsrfCookieName: 'mrerp_pilot_csrf' }, { 'x-csrftoken': 'csrf' })
    expect((await fetch_context(ctx)).role).toBe('ceo')
    expect(calls[0].headers.Cookie).toBe('mrerp_pilot_session=pilot; mrerp_pilot_csrf=csrf')
    expect(calls[0].method).toBe('POST')
  })
})

describe('BridgeDenialTests', () => {
  const deny = (payload: any, method = 'get') => fetch_context(request(method, 'sessionid=expired', { status: 403, body: payload }).ctx)

  it('test_expired_session_is_distinct_from_permission', async () => {
    const e = await rejects(deny({ code: 'not_authenticated' }))
    expect(e.code).toBe('authentication_failed')
    expect(String(e.data)).toContain('Phiên đăng nhập đã hết hiệu lực')
  })

  it('test_revoked_permission_is_not_reported_as_expired_session', async () => {
    const e = await rejects(deny({ code: 'permission_denied', detail: 'private upstream data' }))
    expect(e.code).toBe('permission_denied')
    expect(String(e.data)).toContain('ERP từ chối quyền truy cập CRM')
  })

  // ADR-0166
  it('a paused CRM is named as paused, on reads and writes', async () => {
    for (const method of ['get', 'post']) {
      const e = await rejects(deny({ code: 'crm_paused', detail: 'CRM tạm khóa' }, method))
      expect(e.status).toBe(403)
      expect(e.code).toBe('crm_paused')
      expect(e.data).toBe('CRM tạm khóa')
    }
  })

  it('test_post_csrf_and_malformed_denial_fail_closed', async () => {
    let e = await rejects(deny({ code: 'permission_denied', detail: 'CSRF Failed: private' }, 'post'))
    expect(e.code).toBe('permission_denied')
    expect(String(e.data)).toContain('Chưa xác minh được thao tác')
    e = await rejects(deny(['private upstream data']))
    expect(e.code).toBe('permission_denied')
    expect(String(e.data)).toContain('ERP từ chối quyền truy cập CRM')
  })
})

describe('IdentityScopeBoundaryTests', () => {
  const context = (role = 'leader') => ({
    employee_uuid: 'person', role, scope_version: 2,
    team_read_access: true, company_scope: true, can_read_contacts: true,
    teams: [{ uuid: 'a' }, { uuid: 'b' }], write_teams: [{ uuid: 'a' }],
    employees: [{ uuid: 'one', team_uuid: 'a' }, { uuid: 'two', team_uuid: 'b' }],
  })
  const read = (method = 'get', role = 'leader') => fetch_context(request(method, 'sessionid=qa-only', ok(context(role))).ctx)

  it('test_backoffice_leader_reads_all_but_write_context_is_managed_only', async () => {
    expect((await read()).teams.length).toBe(2)
    const ctx = await read('post')
    expect(ctx.teams).toEqual([{ uuid: 'a' }])
    expect(ctx.employees).toEqual([{ uuid: 'one', team_uuid: 'a' }])
    expect(ctx.team_read_access).toBe(false)
    expect(ctx.company_scope).toBe(false)
    expect(ctx.scope_version).toBe(2)
  })

  it('test_viewer_cannot_convert_read_access_to_mutation', async () => {
    const e = await rejects(read('post', 'viewer'))
    expect(e.status).toBe(403)
  })

  it('test_erp_outage_has_no_stale_authorization_fallback', async () => {
    const e = await rejects(fetch_context(request('get', 'sessionid=qa-only', new Error('unavailable')).ctx))
    expect(isIdentityUnavailable(e)).toBe(true)
  })
})
