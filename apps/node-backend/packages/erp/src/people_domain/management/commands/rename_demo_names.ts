// Port of people_domain/management/commands/rename_demo_names.py: rename only identifiable local test records; do
// not seed or reset accounts.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { atomic, currentDb, now } from '@mrerp/core'
import { pyJsonDumpsUnicode } from '../../../../../core/src/extra/crm-sales-py.js'
import { settings } from '../../../config/settings.js'
import { DEMO_ACCOUNT_NAMES, PROBATION_DEMO_NAME, SAMPLE_NAMES } from '../../demo_names.js'
import type { Employee } from '../../models.js'
import { audit } from '../../services.js'

export const help = 'Preview/apply readable Vietnamese names to known local demo/test records only.'

export class CommandError extends Error {}

export const LEGACY_NAMES: Record<string, [string, string]> = {
  CEO01: ['CEO Demo', DEMO_ACCOUNT_NAMES['ceo.demo']],
  HRA01: ['HR Demo', DEMO_ACCOUNT_NAMES['hr.demo']],
  LDR01: ['Leader Alpha', DEMO_ACCOUNT_NAMES['leader.demo']],
  STF01: ['Staff Alpha', DEMO_ACCOUNT_NAMES['staff.demo']],
  OTH01: ['Staff Beta', DEMO_ACCOUNT_NAMES['other.demo']],
  'TRY-ALPHA-01': ['Nhân sự thử việc Alpha', PROBATION_DEMO_NAME],
}

// Python re \d matches every Unicode decimal digit.
const full = (re: string, s: string) => new RegExp(`^(?:${re})$`, 'u').test(s)
const D = '\\p{Nd}'

export function is_legacy_sample(employee: Pick<Employee, 'employee_code' | 'display_name'>): boolean {
  const code = employee.employee_code, name = employee.display_name
  return (
    (full(`ACC-${D}{13}`, code) && !name)
    || (full(`E2E-${D}{13}`, code) && name === 'Nhân sự E2E')
    || (full(`P3-${D}{13}`, code) && name === `Ứng viên ${code.slice(3)}`)
    || (full(`TESTCC${D}{3}`, code) && full(`\\[MẪU\\] Nhân sự ${D}{2}`, name))
    || (['Test01', 'te4st'].includes(code) && !name)
  )
}

interface Candidate { uuid: string; full_name: string; created_at: string; updated_at: string }
type Change = { kind: 'Employee' | 'Candidate'; obj: any; field: 'display_name' | 'full_name'; old: string; new: string }

export async function handle(options: { apply?: boolean; backup?: string | null; stdout?: { write(s: string): unknown } } = {}) {
  const s = settings()
  if (!['development', 'test'].includes(s.APP_ENV) || !s.MOCK_IDENTITY_ENABLED) {
    throw new CommandError('Demo renaming requires local development/test with Mock Identity.')
  }
  const out = options.stdout ?? process.stdout
  return atomic(async () => {
    const db = currentDb()
    const employees = (await db.query<Employee>('SELECT * FROM people_domain_employee ORDER BY employee_code FOR UPDATE')).rows
    const candidates = (await db.query<Candidate>(
      'SELECT * FROM recruitment_domain_candidate WHERE anonymized_at IS NULL ORDER BY created_at, uuid FOR UPDATE')).rows
    const used = new Set<string>([...employees.map(e => e.display_name), ...candidates.map(c => c.full_name), ...Object.values(DEMO_ACCOUNT_NAMES), PROBATION_DEMO_NAME])
    const pool = SAMPLE_NAMES.filter(name => !used.has(name))
    let next = 0
    const available = (): string | null => (next < pool.length ? pool[next++] : null)
    const changes: Change[] = []
    const employee_names = new Map<string, string>()
    for (const employee of employees) {
      const legacy = LEGACY_NAMES[employee.employee_code]
      let new_name: string | null = legacy && employee.display_name === legacy[0] ? legacy[1] : null
      if (is_legacy_sample(employee)) {
        new_name = available()
        if (new_name === null) throw new CommandError('Demo name pool exhausted; no data was changed.')
      }
      if (new_name) {
        changes.push({ kind: 'Employee', obj: employee, field: 'display_name', old: employee.display_name, new: new_name })
        employee_names.set(employee.uuid, new_name)
      }
    }
    for (const candidate of candidates) {
      if (!full(`Ứng viên ${D}{13}`, candidate.full_name)) continue
      const converted = (await db.query<{ converted_employee_id: string }>(
        `SELECT converted_employee_id FROM recruitment_domain_application
         WHERE candidate_id = $1 AND converted_employee_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [candidate.uuid])).rows[0]
      const new_name = (converted ? employee_names.get(converted.converted_employee_id) : undefined) || available()
      if (new_name === null) throw new CommandError('Demo name pool exhausted; no data was changed.')
      changes.push({ kind: 'Candidate', obj: candidate, field: 'full_name', old: candidate.full_name, new: new_name })
    }
    if (options.apply && changes.length) {
      if (!options.backup) throw new CommandError('--backup is required when applying names.')
      const backup = options.backup
      mkdirSync(dirname(backup), { recursive: true })
      const label = (c: Change) => (c.kind === 'Employee' ? 'people_domain.Employee' : 'recruitment_domain.Candidate')
      // open("x"): fails when the file already exists.
      writeFileSync(backup, JSON.stringify(changes.map(c => ({ model: label(c), uuid: String(c.obj.uuid), field: c.field, old: c.old, new: c.new })), null, 2), { encoding: 'utf8', flag: 'wx' })
      for (const c of changes) {
        if (c.kind === 'Employee') {
          const saved = (await db.query<Employee>(
            'UPDATE people_domain_employee SET display_name = $1, updated_at = $2, version = version + 1 WHERE uuid = $3 RETURNING *',
            [c.new, now(), c.obj.uuid])).rows[0]
          await audit({ actor: null, action: 'demo.name.updated', target: { ...saved, __class__: 'Employee' }, changes: { [c.field]: { from: c.old, to: c.new } } })
        } else {
          const saved = (await db.query<Candidate>(
            'UPDATE recruitment_domain_candidate SET full_name = $1, updated_at = $2 WHERE uuid = $3 RETURNING *', [c.new, now(), c.obj.uuid])).rows[0]
          await audit({ actor: null, action: 'demo.name.updated', target: { ...saved, __class__: 'Candidate' }, changes: { [c.field]: { from: c.old, to: c.new } } })
        }
      }
    }
    out.write(pyJsonDumpsUnicode({ apply: !!options.apply, employee_names: employee_names.size, candidate_names: changes.length - employee_names.size }) + '\n')
  })
}
