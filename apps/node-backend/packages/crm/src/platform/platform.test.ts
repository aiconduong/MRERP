// CRM platform behaviour (identity bridge, error format, history window) on a probe view.
import type { App } from '@mrerp/core'
import { validationError } from '@mrerp/core'
import { describe, expect, it } from 'vitest'
import { context, crmTestApp } from './testing.js'

const probe = (app: App) => {
  app.view('/api/v1/crm/orders/', { get: ctx => ({ role: ctx.auth.role, team: ctx.query.team ?? null, unit: ctx.query.unit ?? null }), post: () => { throw validationError({ name: ['Bắt buộc.'], qty: ['Sai.'] }) } })
  app.view('/api/v1/crm/public/', { get: () => ({ ok: true }) }, { auth: 'none', permissions: [] })
}

describe('CRM platform', () => {
  it('authenticates through the ERP context and splits team units', async () => {
    const t = await crmTestApp([probe])
    const r = await t.request('GET', '/api/v1/crm/orders/?team=abc:FB')
    expect(r.status).toBe(200)
    expect(r.json).toEqual({ role: 'ceo', team: 'abc', unit: 'FB' })
    expect(t.erp.calls[0].headers.Cookie).toBe('sessionid=s; csrftoken=c')
  })

  it('refuses without the ERP session cookie and when ERP says not authenticated', async () => {
    const t = await crmTestApp([probe])
    let r = await t.request('GET', '/api/v1/crm/orders/', undefined, { cookie: 'other=1' })
    expect(r).toMatchObject({ status: 403, json: { detail: 'Đăng nhập MRERP để tiếp tục.' } })
    t.erp.context = null
    r = await t.request('GET', '/api/v1/crm/orders/')
    expect(r.json.detail).toMatch(/^Phiên đăng nhập đã hết hiệu lực/)
  })

  it('rejects malformed ERP contexts as 503 and flattens validation errors', async () => {
    const t = await crmTestApp([probe])
    t.erp.context = { role: 'janitor', employee_uuid: 'x', teams: [], employees: [] }
    expect((await t.request('GET', '/api/v1/crm/orders/')).status).toBe(503)
    t.erp.context = context()
    const r = await t.request('POST', '/api/v1/crm/orders/', {})
    expect(r).toMatchObject({ status: 400, json: { detail: 'name: Bắt buộc.; qty: Sai.' } })
  })

  it('limits leaders to the current month and two previous ones', async () => {
    const t = await crmTestApp([probe])
    t.erp.context = context({ role: 'leader' })
    expect((await t.request('GET', '/api/v1/crm/orders/?from=2001-01-01')).json).toEqual({ detail: 'Chỉ xem tháng hiện tại và hai tháng trước.' })
    expect((await t.request('GET', '/api/v1/crm/orders/?from=bad')).json).toEqual({ detail: 'Ngày lọc không hợp lệ.' })
    t.erp.context = context({ role: 'ceo' })
    expect((await t.request('GET', '/api/v1/crm/orders/?from=2001-01-01')).status).toBe(200)
  })

  it('views without authentication do not call ERP', async () => {
    const t = await crmTestApp([probe])
    expect((await t.request('GET', '/api/v1/crm/public/', undefined, { cookie: '' })).json).toEqual({ ok: true })
    expect(t.erp.calls).toHaveLength(0)
  })
})
