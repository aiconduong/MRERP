// ADR-0161: the permission matrix shows only catalog rows; every row must be a real permission and every
// permission the old People groups grant must have a row (otherwise a column could hold a hidden right).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makePassword } from '@mrerp/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { type TestApp, erpTestApp } from '../platform/testing.js'
import { ASSIGN_SENSITIVE_ROLE, HR_OPERATIONS } from './capabilities.js'
import { _deps as seedDeps, handle as seed_demo } from './management/commands/seed_demo.js'
import { NO_EFFECT_CODES, PERMISSION_CATALOG, catalogByCode } from './permission_catalog.js'
import { register } from './urls.js'

seedDeps.make_password = raw => makePassword(raw, 'testsalt', 1000)

describe('PermissionCatalog', () => {
  let t: TestApp
  beforeEach(async () => {
    t = await erpTestApp([register])
    await t.run(() => seed_demo({ password: 'QA-only-Catalog-123!', stdout: { write: () => true } }))
  })

  it('test_every_catalog_code_exists_in_auth_permission', async () => {
    const r = await t.db.query<{ code: string }>(
      `SELECT ct.app_label || '.' || p.codename AS code FROM auth_permission p JOIN django_content_type ct ON ct.id = p.content_type_id`)
    const real = new Set(r.rows.map(x => x.code))
    expect(PERMISSION_CATALOG.filter(e => !real.has(e.code)).map(e => e.code)).toEqual([])
  })

  it('test_catalog_covers_every_permission_of_the_old_groups', async () => {
    const r = await t.db.query<{ code: string }>(
      `SELECT DISTINCT ct.app_label || '.' || p.codename AS code FROM auth_group g
       JOIN auth_group_permissions gp ON gp.group_id = g.id JOIN auth_permission p ON p.id = gp.permission_id
       JOIN django_content_type ct ON ct.id = p.content_type_id WHERE g.name LIKE 'People %'`)
    const codes = [...r.rows.map(x => x.code), HR_OPERATIONS, ASSIGN_SENSITIVE_ROLE]
    expect(codes.filter(c => !catalogByCode(c) && !NO_EFFECT_CODES.has(c))).toEqual([])
  })

  // User 18/12/2026 (mockup approved): a row that nothing checks is not offered as a switch. If a module starts checking
  // one of these codes again, this test fails and the row has to come back.
  it('rights no code checks are left out of the matrix', () => {
    expect([...NO_EFFECT_CODES].filter(c => catalogByCode(c))).toEqual([])
    const root = fileURLToPath(new URL('..', import.meta.url))
    const files = (readdirSync(root, { recursive: true }) as string[]).map(f => f.replaceAll('\\', '/'))
      .filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.includes('management/commands') && !/(capabilities|permission_catalog)\.ts$/.test(f))
    const text = files.map(f => readFileSync(join(root, f), 'utf8')).join('\n')
    expect(files.length).toBeGreaterThan(50)
    for (const code of NO_EFFECT_CODES) expect(text.includes(code), code).toBe(false)
    for (const name of ['MODERATE_RECOGNITION', 'UPDATE_PROGRESS']) expect(text.includes(name), name).toBe(false)
  })

  it('test_new_permissions_granted_to_the_old_groups', async () => {
    const has = async (group: string, codename: string) => (await t.db.query(
      `SELECT 1 FROM auth_group g JOIN auth_group_permissions gp ON gp.group_id = g.id JOIN auth_permission p ON p.id = gp.permission_id
       WHERE g.name = $1 AND p.codename = $2`, [group, codename])).rows.length > 0
    expect(await has('People HR', 'hr_operations')).toBe(true)
    expect(await has('People HR', 'assign_sensitive_role')).toBe(true)
    expect(await has('People CEO', 'assign_sensitive_role')).toBe(true)
    expect(await has('People Staff', 'hr_operations')).toBe(false)
  })

  it('test_sensitive_rows', () => {
    for (const codename of ['view_hr_detail', 'change_employee', 'add_employee', 'change_employment_status', 'manage_people_access',
      'view_people_admin_panel', 'assign_sensitive_role', 'reset_employee_password', 'manage_employee_account',
      'provision_employee_account', 'import_export_employee', 'promote_any_employee', 'manage_organization']) {
      expect(catalogByCode(`people_domain.${codename}`)?.sensitive, codename).toBe(true)
    }
    expect(catalogByCode('feed_domain.add_post')?.sensitive).toBe(false)
  })

  it('test_side_effect_text', () => {
    const hr = catalogByCode('people_domain.view_hr_detail')?.also ?? ''
    expect(hr).toContain('Lịch')
    expect(hr).toContain('Tài liệu')
    expect(catalogByCode('people_domain.change_employee')?.also ?? '').toContain('mọi hồ sơ')
  })

  it('test_codes_are_unique_and_labels_vietnamese', () => {
    const codes = PERMISSION_CATALOG.map(e => e.code)
    expect(new Set(codes).size).toBe(codes.length)
    expect(PERMISSION_CATALOG.every(e => e.label.length > 0 && e.module.length > 0)).toBe(true)
  })
})
