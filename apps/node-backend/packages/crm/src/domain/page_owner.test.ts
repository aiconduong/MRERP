// ADR-0148 (user 09/12/2026): page holders decide orders with no Ads code or a code nobody of the Team holds.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import * as apply from './management/commands/apply_page_owners.js'
import { holder_of, page_key, set_holder } from './page_owner.js'
import { policy_for } from './webcake_order_attribution.js'

describe('PageOwnerTests', () => {
  it('normalizes a page link and keeps a domain as a whole-domain key', () => {
    expect(page_key('https://www.HomePana.top/tinhocvp/?utm_source=fb#x')).toBe('homepana.top/tinhocvp')
    expect(page_key('www.homepana.top/')).toBe('homepana.top')
    expect(page_key('')).toBe('')
  })

  it('finds the exact page first, then the domain; audits every change', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), a = randomUUID(), b = randomUUID(), actor = randomUUID()
    await t.run(() => set_holder(team, 'homepana.top', a, actor, 'test'))
    await t.run(() => set_holder(team, 'https://www.homepana.top/tinhocvp', b, actor, 'test'))
    expect(await t.run(() => holder_of(team, 'www.homepana.top/soil-improvement'))).toBe(a)
    expect(await t.run(() => holder_of(team, 'homepana.top/tinhocvp/?x=1'))).toBe(b)
    expect(await t.run(() => holder_of(team, 'www.other.top/x'))).toBe(null)
    expect(await t.run(() => holder_of(randomUUID(), 'homepana.top/x'))).toBe(null)
    await t.run(() => set_holder(team, 'homepana.top/tinhocvp', null, actor, 'test'))
    expect(await t.run(() => holder_of(team, 'homepana.top/tinhocvp'))).toBe(a)
    const audits = (await t.db.query<any>("SELECT action FROM crm_domain_audit WHERE action LIKE 'page_owner.%' ORDER BY created_at")).rows
    expect(audits.map(r => r.action)).toEqual(['page_owner.set', 'page_owner.set', 'page_owner.removed'])
  })

  it('an order with no code or a code nobody holds counts for the page holder; a held code still wins', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), hung = randomUUID(), vinh = randomUUID(), gone = randomUUID()
    const ctx = { employees: [{ uuid: hung, team_uuid: team, name: 'Hưng', code: 'HUNGTHAID' }, { uuid: vinh, team_uuid: team, name: 'Vinh', code: 'LVINH' }],
      former_employees: [{ uuid: gone, team_uuid: team, name: 'Đã nghỉ', code: 'GONE', left_on: '2026-11-30' }] }
    await t.run(() => set_holder(team, 'homepana.top', hung, randomUUID(), 'test'))
    const c = { team_uuid: team, report_binding: { employee_uuid: null, employee_code: '', page_id: 'p1' } }
    const row = (page: string) => ({ payload: { page_name: page }, attribution_decision: null })
    const decide = (page: string, evidence: any) => t.run(() => policy_for(row(page), structuredClone(c), ctx, evidence))
    const junk = await decide('www.homepana.top/tinhocvp', { error: 'radio_identity_unverified', radio_code: 'TIN', radio: null })
    expect(junk?.report_binding).toMatchObject({ employee_uuid: hung, attribution_key: 'employee:' + hung })
    const none = await decide('www.homepana.top/x', { error: 'missing_ads_code', radio_code: '', radio: null })
    expect(none?.report_binding.employee_uuid).toBe(hung)
    // Not the holder's page: the code still counts under itself ("Chưa nhận diện · TIN").
    const elsewhere = await decide('www.other.top/x', { error: 'radio_identity_unverified', radio_code: 'TIN', radio: null })
    expect(elsewhere?.report_binding.attribution_key).toBe('code:TIN')
    // A form code a person holds is decided by the code, never by the page.
    const held = await decide('www.homepana.top/x', { error: null, radio_code: 'LVINH', radio: { uuid: vinh, code: 'LVINH', name: 'Vinh' } })
    expect(held?.report_binding.employee_uuid).toBe(vinh)
    // A holder who no longer works in the Team decides nothing.
    await t.run(() => set_holder(team, 'homemelo.top', gone, randomUUID(), 'test'))
    expect(await decide('www.homemelo.top/dietco', { error: 'missing_ads_code', radio_code: '', radio: null })).toBe(null)
  })

  it('apply_page_owners refuses a past month and a dry run writes nothing', async () => {
    const t = await crmTestApp([])
    t.rt.now = () => new Date('2026-12-09T05:00:00Z')
    const team = randomUUID()
    await expect(t.run(() => apply.handle({ team, date_from: '2026-11-30', ctx: { employees: [] } }))).rejects.toThrow('tháng đã qua')
    const out: string[] = []
    await t.run(() => apply.handle({ team, date_from: '2026-12-01', ctx: { employees: [] }, stdout: { write: (s: string) => out.push(s) } as any }))
    expect(out.at(-1)).toContain('chạy thử')
    expect((await t.db.query<any>("SELECT count(*)::int AS n FROM crm_domain_audit")).rows[0].n).toBe(0)
  })
})
