// Port of people_domain/archived_profiles.py: archived (former) employee profiles (plan approved 20/11/2026).
// HR records someone who already left and never had an ERP profile. The profile is created directly as "Nghỉ việc":
// no login account, no group, no permission. A code is kept by its person and never issued again.
import { randomUUID } from 'node:crypto'
import { type Ctx, type Errors, MSG, atomic, charField, currentDb, dateField, defineView, localDate, now, respond, validationError } from '@mrerp/core'
import { ADD_EMPLOYEE } from './capabilities.js'
import { normalize_employee_code } from './employee_codes.js'
import type { Employee, Team } from './models.js'
import { EmployeeHRSerializer } from './serializers.js'
import { audit, create_employee, isIntegrityError } from './services.js'
import { require_capability } from './views.js'

export const RETIRED = 'Mã đã dùng, không cấp lại.'

const DJANGO_UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
const pyTypeName = (v: unknown) => (typeof v === 'boolean' ? 'bool' : Array.isArray(v) ? 'list' : v === null ? 'NoneType' : typeof v === 'object' ? 'dict' : typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'float') : 'str')

export interface ArchivedEmployeeData { employee_code: string; display_name: string; team: Team; job_title?: string; left_on: string }

/** ArchivedEmployeeSerializer(data=...).is_valid(raise_exception=True).validated_data */
export const ArchivedEmployeeSerializer = {
  async validate(data: any): Promise<ArchivedEmployeeData> {
    const errors: Errors = {}
    const out: Record<string, unknown> = {}
    // employee_code = CharField(max_length=64) + validate_employee_code
    const code = charField(data, 'employee_code', errors, { maxLength: 64 })
    if (code !== undefined && code !== null && !errors.employee_code) {
      try {
        const value = normalize_employee_code(code)
        const exists = await currentDb().query('SELECT 1 FROM people_domain_employee WHERE UPPER(employee_code::text) = UPPER($1) LIMIT 1', [value])
        if (exists.rows.length) errors.employee_code = [RETIRED]
        else out.employee_code = value
      } catch (e) {
        if ((e as any)?.status === 400) errors.employee_code = (e as any).data
        else throw e
      }
    }
    // display_name = CharField(max_length=160) + validate_display_name
    const name = charField(data, 'display_name', errors, { maxLength: 160 })
    if (name !== undefined && name !== null && !errors.display_name) {
      const value = name.split(/[\s\x1c-\x1f\x85]+/u).filter(Boolean).join(' ')
      if (!value) errors.display_name = ['Nhập họ tên.']
      else out.display_name = value
    }
    // team = PrimaryKeyRelatedField(queryset=Team.objects.filter(is_active=True))
    const has = data != null && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, 'team')
    if (!has) errors.team = [MSG['PrimaryKeyRelatedField.required']]
    else {
      const v = data.team
      if (v === null || v === '') errors.team = [MSG['PrimaryKeyRelatedField.null']]
      else if (typeof v === 'boolean' || (typeof v !== 'string' && typeof v !== 'number')) {
        errors.team = [MSG['PrimaryKeyRelatedField.incorrect_type'].replace('{data_type}', pyTypeName(v))]
      } else if (typeof v === 'string' && !DJANGO_UUID_RE.test(v.trim().replace(/^\{|\}$/g, '').replace(/^urn:uuid:/i, ''))) {
        errors.team = [`“${v}” is not a valid UUID.`]
      } else {
        const team = typeof v === 'string'
          ? (await currentDb().query<Team>('SELECT * FROM people_domain_team WHERE uuid = $1::uuid AND is_active', [v.trim()])).rows[0]
          : undefined
        if (!team) errors.team = [MSG['PrimaryKeyRelatedField.does_not_exist'].replace('{pk_value}', String(v))]
        else out.team = team
      }
    }
    // job_title = CharField(max_length=120, required=False, allow_blank=True)
    const job = charField(data, 'job_title', errors, { maxLength: 120, required: false, allowBlank: true })
    if (job !== undefined && job !== null && !errors.job_title) out.job_title = job
    // left_on = DateField() + validate_left_on
    const left = dateField(data, 'left_on', errors)
    if (left !== undefined && left !== null && !errors.left_on) {
      if (left > localDate(now())) errors.left_on = ['Ngày nghỉ không được ở tương lai.']
      else out.left_on = left
    }
    if (Object.keys(errors).length) throw validationError(errors)
    return out as unknown as ArchivedEmployeeData
  },
}

/** timezone.make_aware(datetime.combine(left_on, time(12))) in Asia/Bangkok (+07:00). */
const noonBangkok = (day: string) => new Date(`${day}T12:00:00+07:00`)

export const ArchivedEmployeeView = defineView({
  async post(ctx: Ctx) {
    await require_capability(ctx.user, ADD_EMPLOYEE)
    const data = await ArchivedEmployeeSerializer.validate(ctx.data)
    const left_at = noonBangkok(data.left_on)
    let employee: Employee
    try {
      employee = await atomic(async () => {
        const created = await create_employee({
          employee_code: data.employee_code, display_name: data.display_name, team_id: data.team.uuid,
          job_title: data.job_title ?? '', employment_status: 'terminated',
        })
        await currentDb().query(
          `INSERT INTO people_domain_employmenttransition (uuid, from_status, to_status, note, effective_at, actor_id, employee_id)
           VALUES ($1, 'official', 'terminated', $2, $3, $4, $5)`,
          [randomUUID(), 'Hồ sơ đã nghỉ (lưu trữ)', left_at, (ctx.user as any).id, created.uuid])
        await audit({
          actor: ctx.user, action: 'people.employee.archived_created', target: { ...created, __class__: 'Employee' },
          changes: { employment_status: 'terminated', left_on: data.left_on, team: String(data.team.uuid), account_created: false },
        })
        return created
      })
    } catch (e) {
      if (isIntegrityError(e)) return respond(400, { employee_code: [RETIRED] })
      throw e
    }
    return respond(201, await EmployeeHRSerializer.to_representation(employee, { request: { user: ctx.user } }))
  },
})
