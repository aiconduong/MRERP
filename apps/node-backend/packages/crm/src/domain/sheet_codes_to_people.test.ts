// ADR-0128/0148 (user 09/12/2026): a Sheet row under a code nobody held then counts for whoever holds the code now.
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { crmTestApp } from '../platform/testing.js'
import { sheet_codes_to_people } from './cpqc.js'

describe('SheetCodesToPeople', () => {
  it('moves a stand-in Sheet row to the code holder, merging days the holder already has', async () => {
    const t = await crmTestApp([])
    const team = randomUUID(), hung = randomUUID(), standIn = randomUUID(), other = randomUUID()
    await t.db.query('INSERT INTO crm_domain_adscodealias (uuid, team_uuid, code, employee_uuid, created_by, created_at) VALUES ($1, $2, $3, $4, $5, now())',
      [randomUUID(), team, 'HUNGTHAID', hung, randomUUID()])
    const p = (uuid: string, name: string, code: string) => ({ key: `${team}/${uuid}`, team_uuid: team, employee_uuid: uuid, name, employee_code: code })
    const sheet = { groups: {
      employee_uuid: [p(hung, 'Hưng', 'MRE015'), p(standIn, 'Chưa nhận diện · HUNGTHAID', 'HUNGTHAID'), p(other, 'Chưa nhận diện · ABC', 'ABC')],
      employee_date: [
        { ...p(hung, 'Hưng', 'MRE015'), date: '2026-12-01', count: 1, value: '10' },
        { ...p(standIn, 'x', 'HUNGTHAID'), date: '2026-12-01', count: 5, value: '50.5' },
        { ...p(standIn, 'x', 'HUNGTHAID'), date: '2026-12-02', count: 2, value: '20' },
        { ...p(other, 'y', 'ABC'), date: '2026-12-01', count: 3, value: '30' },
      ] } }
    const ctx = { employees: [{ uuid: hung, team_uuid: team, name: 'Hưng', code: 'MRE015' }] }
    await t.run(() => sheet_codes_to_people(sheet, ctx, team))
    expect(sheet.groups.employee_uuid.map((r: any) => r.employee_uuid)).toEqual([hung, other])
    const rows = sheet.groups.employee_date.map((r: any) => [r.employee_uuid === hung ? 'hung' : 'other', r.date, r.count, String(r.value)])
    expect(rows).toEqual([['hung', '2026-12-01', 6, '60.5'], ['hung', '2026-12-02', 2, '20'], ['other', '2026-12-01', 3, '30']])
  })
})
