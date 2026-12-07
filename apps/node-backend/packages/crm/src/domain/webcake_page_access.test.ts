// Not in the Python suite as its own file: the server page-access boundary (webcake_page_access).
// webcake_page_access imports webcake_dynamic.page_identity; these run once that port exists.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'

const ready = existsSync(new URL('./webcake_dynamic.ts', import.meta.url))
const TEAM = '00000000-0000-4000-8000-00000000000b'
const PAGE = '00000000-0000-4000-8000-0000000000bb'

describe.skipIf(!ready)('webcake_page_access', () => {
  let dir = ''
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); dir = '' })

  async function setUp(access: unknown) {
    const m = await import('./webcake_page_access.js')
    dir = mkdtempSync(join(tmpdir(), 'page-access-'))
    const file = join(dir, 'access.json')
    writeFileSync(file, typeof access === 'string' ? access : JSON.stringify(access))
    const t = await crmTestApp([], { config: { extra: { WEBCAKE_PAGE_ACCESS_FILE: file } } })
    return { m, t, file }
  }
  const delivery = (ads: string) => ({ location: `https://www.webcake.me/preview/${PAGE}/`, fields: { radio: { ads } } })

  it('validate accepts the documented shape and refuses the rest', async () => {
    const { m } = await setUp({})
    const good = { version: 1, enabled: true, team_uuid: TEAM.toUpperCase(), pages: { [PAGE]: { enabled: true, ads_code: 'QA_1' } } }
    expect(m.validate(good)).toBe(good)
    for (const bad of [[], { ...good, version: 0 }, { ...good, enabled: 1 }, { ...good, mode: 'x' },
      { ...good, pages: { [PAGE.toUpperCase()]: { enabled: true, ads_code: 'QA' } } },
      { ...good, pages: { [PAGE]: { enabled: true, ads_code: 'qa' } } }, { ...good, team_uuid: 'nope' }]) {
      expect(() => m.validate(bad)).toThrow()
    }
  })

  it('an unreadable file is page_access_unavailable (403), never open', async () => {
    const { m, t } = await setUp('broken')
    await expect(t.run(() => m.load())).rejects.toMatchObject({ status: 403, data: 'Cấu hình page chưa sẵn sàng.', code: 'page_access_unavailable' })
  })

  it('pages mode needs the enabled page and its own Ads code', async () => {
    const { m, t } = await setUp({ version: 1, enabled: true, team_uuid: TEAM, pages: { [PAGE]: { enabled: true, ads_code: 'QA' } } })
    await t.run(() => m.check_delivery(delivery(' qa ')))
    await expect(t.run(() => m.check_delivery(delivery('OTHER')))).rejects.toMatchObject({ code: 'page_ads_mismatch' })
    await expect(t.run(() => m.check_delivery({ location: `https://www.webcake.me/preview/${randomUUID()}/` }))).rejects.toMatchObject({ code: 'page_not_enabled' })
    expect(await t.run(() => m.shared_allowed({ team_uuid: TEAM }))).toBe(true)
    expect(await t.run(() => m.permits_policy({ team_uuid: TEAM, report_binding: { page_id: PAGE, employee_code: 'qa' } }))).toBe(true)
    expect(await t.run(() => m.permits_policy({ team_uuid: TEAM, report_binding: { page_id: PAGE, employee_code: 'QB' } }))).toBe(false)
  })

  it('team mode checks the Team and an Ads-shaped code only', async () => {
    const { m, t } = await setUp({ version: 1, enabled: true, mode: 'team', team_uuid: TEAM, pages: {} })
    await t.run(() => m.check_delivery({ location: `https://www.webcake.me/preview/${PAGE}/` }))
    expect(await t.run(() => m.permits_policy({ team_uuid: TEAM, report_binding: { employee_uuid: randomUUID(), employee_code: 'x1' } }))).toBe(true)
    expect(await t.run(() => m.permits_policy({ team_uuid: TEAM, report_binding: { employee_code: 'x1' } }))).toBe(false)
  })

  it('without the setting everything is permitted and nothing is shared', async () => {
    const { m, t } = await setUp({})
    t.config.extra.WEBCAKE_PAGE_ACCESS_FILE = ''
    expect(t.run(() => m.configured())).toBe(false)
    expect(await t.run(() => m.permits_policy({ team_uuid: TEAM }))).toBe(true)
    expect(await t.run(() => m.shared_allowed({ team_uuid: TEAM }))).toBe(false)
  })
})

it.skipIf(ready)('webcake_page_access waits for webcake_dynamic (page_identity)', () => {})
